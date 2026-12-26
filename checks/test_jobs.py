"""Exercise permissions, the two-vote protocol, changes and local tool boundaries."""
import hashlib
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from urllib.error import HTTPError

from checks.test_exchange import Client, eventually, ROOT


class Model(BaseHTTPRequestHandler):
    def log_message(self,*args):pass

    def do_POST(self):
        req=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        task=req['messages'][0]['content']
        self.server.calls.append(req)
        reply='Вариант '+req['model']
        if 'ATLAS_PROPOSE_HTML' in task:reply='<h1>Отдельный результат</h1>'
        if 'ATLAS_DRAFT' in task:reply='Показать оба адреса.'
        if 'ATLAS_REVIEW' in task:
            reply='APPROVE' if not (self.server.disagree and req['model']=='second') else 'Нет точных данных.'
        if 'ATLAS_CODE' in task:reply=json.dumps({'files':{'panel.js':'export const setting = 2;'}})
        body=json.dumps({'choices':[{'message':{'content':reply}}]}).encode()
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class Jobs(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.client=Client(self.root/'home')
        self.addCleanup(self.client.close)
        self.board=self.client.board()
        self.api=self.client.call
        self.service=ThreadingHTTPServer(('127.0.0.1',0),Model)
        self.service.calls=[]
        self.service.disagree=False
        threading.Thread(target=self.service.serve_forever,daemon=True).start()
        self.addCleanup(self.service.server_close)
        self.addCleanup(self.service.shutdown)
        self.models=[]
        for name in ('first','second'):
            model=self.api('model_save',config=dict(name=name,kind='openai',model=name,
                 url='http://127.0.0.1:'+str(self.service.server_port)+'/v1'))['id']
            self.models.append(model)
            self.permit(model)

    def permit(self,model,**extra):
        policy={'reply':'allow','external':'ask','variant':'allow','read':'allow','write':'allow'}
        self.api('permission',board=self.board,model=model,policy={**policy,**extra})

    def state(self):
        return self.api('state',board=self.board)

    def ask(self,task='reply',both=False):
        return self.api('ask',board=self.board,text='Проверить форму',task=task,anchor={'id':'one'},
                        mode='consensus' if both else 'single',models=self.models if both else self.models[:1])

    def wait(self,condition):
        return eventually(self.state,condition)

    def test_requires_two_independent_confirmations(self):
        self.ask(both=True)
        s=self.wait(lambda s:any(e['kind']=='consensus' for e in s['feed']))
        votes=[e for e in s['feed'] if e['kind']=='agree']
        self.assertEqual(len(votes),2)
        self.assertEqual(len(set(v['model'] for v in votes)),2)
        self.assertEqual(len(set(v['revision'] for v in votes)),1)
        self.assertEqual(len(self.service.calls),5)
        self.assertEqual(len([v for v in s['feed'] if v['kind']=='answer']),2)

    def test_disagree(self):
        self.service.disagree=True
        self.ask(both=True)
        s=self.wait(lambda s:len(s['jobs'])==5 and all(j['finished'] for j in s['jobs']))
        self.assertFalse(any(e['kind']=='consensus' for e in s['feed']))
        self.assertTrue(any(e['kind']=='agree' and e['approved'] is False for e in s['feed']))

    def test_limits_and_permission(self):
        self.permit(self.models[0],reply='ask',daily_runs=1)
        self.ask()
        j=self.wait(lambda s:s['jobs'][0]['state']=='permission')['jobs'][0]
        self.assertEqual(self.service.calls,[])
        self.api('approve',board=self.board,id=j['id'])
        self.wait(lambda s:s['jobs'][0]['state']=='completed')
        self.ask()
        j=self.wait(lambda s:s['jobs'][0]['state']=='permission')['jobs'][0]
        self.api('approve',board=self.board,id=j['id'])
        self.wait(lambda s:s['jobs'][0]['state']=='failed')
        self.assertEqual(len(self.service.calls),1)

    def test_variant_and_separate_code_copy(self):
        self.ask('variant')
        s=self.wait(lambda s:any(e['kind']=='proposal' for e in s['feed']))
        state=self.client.api('items?id='+self.board)['value']['package']
        self.assertEqual(len(state['screens']),3)
        self.assertIn('Только для друзей',state['files']['one.html'])
        repo=self.root/'source';repo.mkdir()
        (repo/'panel.js').write_text('export const setting = 1;')
        self.api('repo_save',board=self.board,root=str(repo),paths=['panel.js'])
        with self.assertRaises(HTTPError):self.ask('code')
        a=self.api('anchor',board=self.board,anchor={'id':'one'})
        for step in ('accept','develop'):
            self.api('decision',decision=step,board=self.board,anchor=a,version=a['version'])
        self.ask('code')
        job=self.wait(lambda s:any(j['task']=='code' and j['finished'] for j in s['jobs']))['jobs'][0]
        self.assertEqual(job['state'],'completed')
        out=self.api('result',board=self.board,id=job['id'])['output']
        self.assertIn('+export const setting = 2;',out['diff'])
        self.assertEqual((repo/'panel.js').read_text(),'export const setting = 1;')

    def test_cli_is_scoped_and_expires_on_completion(self):
        self.api('repo_save',board=self.board,root='',paths=[],cli=True)
        ticket=self.api('tool_issue',board=self.board,anchor={'id':'one'},channel='cli',text='Уточнить',propose=True)
        def run(*args,body='',success=True):
            cmd=[sys.executable,'-I',ROOT/'team_tools.py',*args]
            r=subprocess.run(cmd,input=body,text=True,capture_output=True,env={**os.environ,
                    'ATLAS_STATE_DIR':str(self.client.path),'ATLAS_TASK_TOKEN':ticket['token']})
            self.assertEqual(r.returncode==0,success,r.stderr)
            return r.stdout
        ctx=json.loads(run('context'))
        self.assertEqual([s['id'] for s in ctx['screens']],['one'])
        run('claim')
        run('progress',body='Изучаю макет')
        for sid,ok in [('two',False),('one',True),('one',False)]:
            run('propose','--screen-id',sid,'--expected-sha256',ctx['screens'][0]['sha256'],
                body='<h1>Исправлено</h1>',success=ok)
        run('complete',body='Готово')
        run('context',success=False)
        self.assertEqual(len(self.client.api('items')[0]['package']['screens']),3)


if __name__=='__main__':unittest.main()
