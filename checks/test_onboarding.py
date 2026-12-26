"""Fresh and returning local profiles, real HTTP calls only to a fake loopback provider."""
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.error import HTTPError

from checks.test_exchange import Client


class MockModel(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        prompt = json.loads(self.rfile.read(int(self.headers['Content-Length'])))['messages'][0]['content']
        self.server.prompts.append(prompt)
        data = json.dumps({'choices':[{'message':{'content':self.server.answer}}]}).encode()
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class Onboarding(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.client = Client(Path(tmp.name))
        self.addCleanup(self.client.close)
        self.service = ThreadingHTTPServer(('127.0.0.1',0),MockModel)
        self.addCleanup(self.service.server_close)
        self.addCleanup(self.service.shutdown)
        threading.Thread(target=self.service.serve_forever,daemon=True).start()
        self.service.prompts = []
        self.service.answer = '```json\n{"goal":"team","route":"relay","helper":"later"}\n```'
        self.config = dict(name='Local',kind='openai',model='planner',
                           url=f'http://127.0.0.1:{self.service.server_port}/v1')
        self.one = self.client.call('model_save',config=self.config)['id']
        self.params = dict(model=self.one,text='We are in different time zones',language='en')

    def test_device_only_resume(self):
        api = self.client.api
        self.assertEqual(api('intro'),{'value':None,'rev':0})
        progress = dict(version=1,goal='solo',helper='local',done=False,page='learn',
                        lesson={'note':'Private sample','scene':'mark','choice':-1,'team':False})
        self.assertEqual(api('intro',dict(rev=0,value=progress)),{'rev':1})
        self.client.close()
        self.client.open()
        self.assertEqual(api('intro'),{'value':progress,'rev':1})
        with self.assertRaises(HTTPError) as error:
            api('intro',dict(rev=0,value={'done':True}))
        self.assertEqual(error.exception.code,409)
        for obj in ({'done':1},{'key':'token'},{'goal':'other'},{'helper':'unknown'},{'lesson':{'note':'x'*401}},
                    {'result':{'choice':True}},{'lesson':{'secret':'demo'}}):
            with self.assertRaises(HTTPError):
                api('intro',dict(rev=1,value=obj))
        self.assertEqual(api('intro')['value'],progress)
        self.assertNotIn('Private sample',json.dumps(self.client.call('dashboard')))

    def test_single_call_and_no_board_or_configuration(self):
        self.client.board('Private test project')
        proposal = self.client.call('setup_plan',**self.params)
        self.assertFalse(proposal['external'])
        self.assertEqual(proposal['destination'],self.config['url'])
        self.assertEqual(self.service.prompts,[])
        def confirm():
            try:
                return self.client.call('setup_plan',**self.params,confirm=proposal['confirm'])
            except HTTPError:
                return None
        with ThreadPoolExecutor(max_workers=2) as pool:
            result = list(pool.map(lambda _:confirm(),range(2)))
        self.assertCountEqual(result,[None,{'plan':{'goal':'team','route':'relay','helper':'later'}}])
        self.assertEqual(len(self.service.prompts),1)
        self.assertIn(self.params['text'],self.service.prompts[0])
        self.assertNotIn('Private test project',self.service.prompts[0])
        self.assertNotIn(self.config['url'],self.service.prompts[0])
        self.assertEqual(self.client.api('intro')['rev'],0)

    def test_no_consent_reuse(self):
        ask = lambda **changes:self.client.call('setup_plan',**{**self.params,**changes})
        for params in (dict(text='atlas://invite#example'),dict(text='Bearer very-private'),
                       dict(text='hello'*241),dict(board='private'),dict(confirm='')):
            with self.assertRaises(HTTPError):
                ask(**params)
        token = ask()['confirm']
        with self.assertRaises(HTTPError):
            ask(confirm=token,text='Different message')
        with self.assertRaises(HTTPError):
            ask(confirm=token)
        token = ask()['confirm']
        self.client.call('model_save',config={**self.config,'id':self.one,'model':'changed'})
        with self.assertRaises(HTTPError):
            ask(confirm=token)
        self.assertEqual(self.service.prompts,[])

    def test_rejects_bad_model_output(self):
        for result in ('{}','{"goal":"team","code":"secret-data"}','{"goal":"join","route":false}',
                       '{"goal":"solo","theme":"custom"}','server secret-data'):
            self.service.answer = result
            token = self.client.call('setup_plan',**self.params)['confirm']
            with self.assertRaises(HTTPError) as error:
                self.client.call('setup_plan',**self.params,confirm=token)
            self.assertNotIn('secret-data',str(error.exception))
        self.assertEqual(self.client.api('intro'),{'value':None,'rev':0})
