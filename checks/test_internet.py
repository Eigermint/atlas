"""Two app services and a real iroh transport on loopback. No n0 traffic."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from checks.test_exchange import Client, eventually


@unittest.skipUnless(os.environ.get('ATLAS_INTERNET_BINARY'), 'Set ATLAS_INTERNET_BINARY to the test helper')
class InternetTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.a=Client(self.root/'first')
        self.addCleanup(self.a.close)
        self.board=self.a.board()

    @staticmethod
    def settings(client):
        return client.call('settings')['internet']

    def test_explicit_consent_offline_and_resume(self):
        a=self.a
        self.assertTrue(self.settings(a)['available'])
        self.assertFalse(self.settings(a)['enabled'])
        with self.assertRaises(HTTPError):a.call('internet_start',host=True)
        self.assertFalse(self.settings(a)['running'])
        url=a.call('internet_start',host=True,consent=True)['url']
        info=self.settings(a)
        self.assertTrue(info['running'])
        self.assertRegex(url,r'^iroh://[0-9a-f]{64}:[0-9]+$')
        self.assertNotIn('secret',json.dumps(info))
        offer=a.call('share',board=self.board,server=url,role='editor')
        board,link=offer['board'],offer['link']
        with patch.dict(os.environ,ATLAS_INTERNET_TEST_PORT=str(info['test_port'])):
            b=Client(self.root/'second')
            self.addCleanup(b.close)
            self.assertEqual(b.call('peek',link=link)['url'],url)
            with self.assertRaises(HTTPError):b.call('join',link=link)
            self.assertFalse(self.settings(b)['enabled'])
            join=b.call('join',link=link,consent=True)
            self.assertFalse(self.settings(b)['hosting'])
            first=lambda:a.call('state',board=board)
            second=lambda:b.call('state',board=board)
            pending=eventually(first,lambda s:s['room']['pending'])['room']['pending']
            a.call('accept',board=board,device=pending,words=join['words'])
            online=lambda s:s['room']['connection']=='online'
            eventually(second,online)
            a.call('message',board=board,text='trial')
            eventually(second,lambda s:any(e.get('text')=='trial' for e in s['feed']))
            b.call('internet_stop')
            self.assertFalse(self.settings(b)['enabled'])
            b.call('message',board=board,text='pending while offline')
            self.assertGreater(second()['room']['queued'],0)
            b.close()
            b.open()
            self.assertFalse(self.settings(b)['enabled'])
            b.call('internet_start',host=False,consent=True)
            eventually(second,online)
            expected=lambda s:sum(e.get('text')=='pending while offline' for e in s['feed'])
            eventually(first,lambda s:expected(s)==1)
            self.assertEqual(expected(first()),1)
            b.close()
            a.close()
            a.open()
            eventually(lambda:self.settings(a),lambda s:s['running'])
            self.assertEqual(self.settings(a)['url'],url)
            os.environ['ATLAS_INTERNET_TEST_PORT']=str(self.settings(a)['test_port'])
            b.open()
            eventually(second,online)
            b.call('message',board=board,text='restarted')
            eventually(first,lambda s:any(e.get('text')=='restarted' for e in s['feed']))
            self.assertEqual(expected(first()),1)
            a.call('revoke',board=board)
            eventually(second,lambda s:s['room']['state']=='revoked')
            a.call('internet_stop')
            self.assertFalse(self.settings(a)['running'])


if __name__=='__main__':unittest.main()
