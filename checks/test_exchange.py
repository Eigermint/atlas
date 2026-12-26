"""Two isolated profiles, real relay, no network outside loopback."""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HEADER = {'Content-Type':'application/json','X-Atlas-Client':'1'}


def eventually(read, predicate, timeout=15):
    until = time.monotonic() + timeout
    while True:
        value = read()
        if predicate(value):
            return value
        if time.monotonic() > until:
            raise AssertionError('Не дождались состояния: ' + str(value)[:350])
        time.sleep(0.08)


class Client:
    def __init__(self, path):
        self.path = path
        self.open()

    def open(self):
        env = dict(os.environ, ATLAS_TESTING='1', ATLAS_STATE_DIR=str(self.path))
        self.proc = subprocess.Popen([sys.executable,'-B',ROOT/'macOS/host.py','--root',ROOT,'--state',self.path,'--port','0'],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,env=env)
        self.origin = self.proc.stdout.readline().strip()
        assert self.origin.startswith('http://127.0.0.1:')

    def close(self):
        if self.proc.poll() is None:
            self.proc.stdin.close()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.terminate()
                self.proc.wait()
        self.proc.stdout.close()

    def api(self, route, data=None):
        req = urllib.request.Request(self.origin+'/api/'+route,
            None if data is None else json.dumps(data).encode(),headers=HEADER)
        try:
            with urllib.request.urlopen(req,timeout=12) as res:
                return json.load(res)
        except urllib.error.HTTPError as error:
            with error:
                error.msg=json.load(error).get('error',error.msg)
            raise

    def call(self, action, **args):
        return self.api('team',dict(action=action,**args))

    def board(self, name='Мастер'):
        bid = 'project-1'
        files = {'one.html':'<title>Карточка</title><p>Только для друзей</p>',
                 'two.html':'<title>Обзор</title><p>Обзор</p>'}
        screens = [{'id':k[:-5], 'title':k,'file':k} for k in files]
        value = dict(id=bid,title=name,count=2,time=1,kind='board',
                     package=dict(key=bid,name=name,schema=1,files=files,screens=screens))
        self.api('items?id='+bid, dict(rev=0,value=value))
        return bid


class Exchange(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        home = Path(self.temp.name)
        self.a, self.b = Client(home/'left'), Client(home/'right')
        self.addCleanup(self.a.close)
        self.addCleanup(self.b.close)
        self.left = self.a.board()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            address = '127.0.0.1:'+str(sock.getsockname()[1])
        self.url = 'http://'+address
        directory = home/'server'
        directory.mkdir(mode=0o700)
        self.env = dict(os.environ,ATLAS_LISTEN=address,ATLAS_PUBLIC_URL=self.url,ATLAS_DATA_DIR=str(directory))
        self.binary = os.environ['ATLAS_RELAY_BINARY']
        self.addCleanup(self.stop)
        self.start()
        self.a.call('profile',name='Никита')
        self.b.call('profile',name='Максим')
        pair = json.loads(subprocess.check_output([self.binary,'pair'],env=self.env))
        self.a.call('pair',url=self.url,code=pair['code'])

    def start(self):
        self.relay = subprocess.Popen([self.binary,'serve'],env=self.env)
        eventually(lambda:subprocess.run([self.binary,'healthcheck'],env=self.env,capture_output=True).returncode,
                   lambda rc:rc==0)

    def stop(self):
        if self.relay.poll() is None:
            self.relay.terminate()
            self.relay.wait(timeout=6)

    def wait(self, who, cond):
        return eventually(lambda:who.call('state',board=self.board),cond)

    def share(self, role='editor'):
        result=self.a.call('share', board=self.left,path='/index.html?item='+self.left,server=self.url,role=role)
        self.board = result['board']
        pending=self.b.call('join',link=result['link'])
        self.assertNotEqual(self.board,self.left)
        self.assertEqual(self.board,pending['board'])
        self.assertEqual(self.b.api('items'),[])
        room=self.wait(self.a,lambda s:bool(s['room'].get('pending')))['room']
        self.assertEqual(room['words'],pending['words'])
        with self.assertRaises(urllib.error.HTTPError):
            self.a.call('accept',board=self.board,device=room['pending'],words='подмена')
        self.a.call('accept',board=self.board,device=room['pending'],words=room['words'])
        self.wait(self.b,lambda s:s['room']['state']=='active')
        self.assertEqual(len(self.b.api('items')),1)
        self.assertIn('Только для друзей',self.b.api('items')[0]['package']['files']['one.html'])
        return result

    def test_delivery_offline_and_revocation(self):
        invitation=self.share()
        self.a.call('message',board=self.board,text='Это приватный вопрос',anchor={'id':'one','label':'Карточка'})
        self.wait(self.b,lambda s:any(e.get('text')=='Это приватный вопрос' for e in s['feed']))
        self.stop()
        self.b.call('message',board=self.board,text='Ответ без сети')
        self.assertGreater(self.b.call('state',board=self.board)['room']['queued'],0)
        self.b.close()
        self.start()
        self.a.close()
        self.b.open()
        self.wait(self.b,lambda s:s['room']['queued']==0)
        self.b.close()
        self.a.open()
        items=self.wait(self.a,lambda s:any(e.get('text')=='Ответ без сети' for e in s['feed']))['feed']
        self.assertEqual(sum(e.get('text')=='Ответ без сети' for e in items),1)
        self.assertNotIn('приватный вопрос'.encode(),(Path(self.env['ATLAS_DATA_DIR'])/'atlas.db').read_bytes())
        self.b.open()
        self.a.call('revoke',board=self.board)
        self.wait(self.b,lambda s:s['room']['state']=='revoked')
        with self.assertRaises(urllib.error.HTTPError):
            self.b.call('message',board=self.board,text='После отзыва')
        with self.assertRaises(urllib.error.HTTPError):
            self.b.call('join',link=invitation['link'])

    def test_viewer_cannot_edit_or_use_old_bridge(self):
        self.share('viewer')
        with self.assertRaises(urllib.error.HTTPError):
            self.b.call('message',board=self.board,text='Подмена')
        source=self.b.api('items?id='+self.board)
        with self.assertRaises(urllib.error.HTTPError):
            self.b.api('items?id='+self.board,source)
        with self.assertRaises(urllib.error.HTTPError):
            self.b.api('review',{'action':'bind','id':self.board,'path':'/index.html?item='+self.board,'title':'Подмена'})

    def test_concurrent_edits(self):
        self.share()
        self.stop()
        for who,suffix,extra in [(self.a,'A',''),(self.b,'B','p')]:
            data=who.api('items?id='+self.board)
            data['value']['package']['files']['one.html']+=suffix
            if extra:data['value']['package']['files']['two.html']+=extra
            who.api('items?id='+self.board,data)
        self.start()
        def merged(who):
            p=who.api('items?id='+self.board)['value']['package']
            return sorted(p['files'].values())
        for client in (self.a,self.b):
            values=eventually(lambda:merged(client),lambda rows:len(rows)>=3 and any(s.endswith('p') for s in rows))
            for suffix in ('A','B'):
                self.assertTrue(any(v.endswith(suffix) for v in values))
        self.assertEqual(merged(self.a),merged(self.b))



    def test_two_owners_choose_consensus_and_limit_access(self):
        from checks.test_jobs import Model
        from http.server import ThreadingHTTPServer
        import threading
        self.share()
        names=[]
        fixtures=[]
        for i,client in enumerate((self.a,self.b)):
            service=ThreadingHTTPServer(('127.0.0.1',0),Model)
            service.calls=[]
            service.disagree=False
            fixtures.append(service)
            threading.Thread(target=service.serve_forever,daemon=True).start()
            self.addCleanup(service.server_close)
            self.addCleanup(service.shutdown)
            name=('first','second')[i]
            mid=client.call('model_save',config=dict(name=name,kind='openai',model=name,
                  url='http://127.0.0.1:'+str(service.server_port)+'/v1'))['id']
            names.append(mid)
            client.call('permission',board=self.board,model=mid,policy={'reply':'allow'})
        with self.assertRaises(urllib.error.HTTPError):
            self.a.call('ask',board=self.board,models=names,text='Проверить',mode='both')
        self.b.call('permission',board=self.board,model=names[1],policy={'reply':'allow','initiator':'team'})
        self.wait(self.a,lambda s:len(s['models'])==2)
        self.a.call('ask',board=self.board,models=names,text='Проверить',mode='consensus',anchor={'id':'one'})
        for client in (self.a,self.b):
            state=self.wait(client,lambda s:any(e['kind']=='consensus' for e in s['feed']))
            self.assertEqual(len([e for e in state['feed'] if e['kind']=='agree']),2)
        self.assertEqual([len(s.calls) for s in fixtures],[3,2])

    def test_two_votes_and_return_reset_permissions(self):
        self.share()
        a=self.a.call('anchor',board=self.board,anchor={'id':'one'})
        def decide(client,kind):
            return client.call('decision',decision=kind,board=self.board,anchor=a,version=a['version'],text='Доработать')
        self.assertTrue(decide(self.a,'accept')['approved'])
        self.assertTrue(decide(self.a,'develop')['approved'])
        self.a.call('rules',board=self.board,accept='both',develop='both')
        self.wait(self.b,lambda s:s['rules']['accept']=='both')
        with self.assertRaises(urllib.error.HTTPError):decide(self.a,'develop')
        self.assertFalse(decide(self.a,'accept')['approved'])
        self.wait(self.b,lambda s:len([e for e in s['feed'] if e['kind']=='vote'])>=3)
        self.assertTrue(decide(self.b,'accept')['approved'])
        self.wait(self.a,lambda s:len([e for e in s['feed'] if e['kind']=='vote'])>=4)
        self.assertFalse(decide(self.a,'develop')['approved'])
        decide(self.a,'return')
        with self.assertRaises(urllib.error.HTTPError):decide(self.a,'develop')

    def test_local_view_and_notebook_boundaries(self):
        result=self.a.call('share',board=self.left,path='/index.html?item='+self.left,server=self.url,
                           role='editor',include_notes=True)
        self.board=result['board']
        pending=self.b.call('join',link=result['link'])
        info=self.wait(self.a,lambda s:bool(s['room']['pending']))['room']
        self.a.call('accept',board=self.board,device=info['pending'],words=pending['words'])
        self.wait(self.b,lambda s:s['room']['state']=='active')
        import sqlite3
        from contextlib import closing
        from urllib.parse import quote
        with closing(sqlite3.connect(self.a.path/'library.sqlite3')) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM records WHERE space='items' AND k=?",(self.board,)).fetchone()[0],0)
        note='notes?id='+quote(json.dumps([self.board,'one']))
        value='  Первая строка\n  '
        self.a.api(note,dict(rev=0,value=dict(writer='owner',seq=1,text=value)))
        eventually(lambda:self.b.api(note),lambda s:s['value'] and s['value']['text']==value)
        layout='layouts?id='+quote('atlas-library-view:/index.html:'+self.board+':view:'+self.board)
        self.a.api(layout,{'positions':{'one':{'x':53,'y':98}},'camera':{'k':0.8,'x':50,'y':60}})
        peer=eventually(lambda:self.b.api(layout)['value'],lambda v:v.get('positions',{}).get('one',{}).get('x')==53)
        self.assertNotIn('camera',peer)


if __name__=='__main__':
    unittest.main()
