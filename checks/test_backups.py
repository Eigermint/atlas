"""Profile-local Atlas backups, including restart, manual restore and write boundaries."""
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import quote

from checks import test_jobs
from checks.test_exchange import Client, ROOT, eventually
from macOS import backups


def config(enabled, **changes):
    return dict(action='configure', enabled=enabled,
                **{'interval':15, 'limit':10, 'beforeAI':True, **changes})


class LocalBackups(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.client = Client(self.root/'home')
        self.addCleanup(self.client.close)
        self.api = self.client.api
        self.board = self.client.board()
        self.folder = self.client.path/'Backups'

    def copies(self):
        return self.api('backups')

    def advance_interval(self):
        self.client.close()
        db = sqlite3.connect(self.client.path/'library.sqlite3')
        try:
            with db:
                db.execute("""UPDATE team_local SET body=CAST(json_set(CAST(body AS TEXT),'$.checked',0) AS BLOB)
                              WHERE k='project-backups'""")
        finally:
            db.close()
        self.client.open()
        return eventually(self.copies, lambda s:s.get('checked',0)>0)

    def test_enable_disable_restart_and_restore_without_replacement(self):
        initial = self.copies()
        self.assertFalse(initial['enabled'])
        self.assertEqual(initial['count'], 0)
        self.assertFalse(self.folder.exists())
        self.client.call('profile', name='Автор версии')
        project = dict(board_id=self.board, path='/index.html?item='+self.board)
        self.api('project', dict(project, action='save', title='Initial version'))
        self.client.call('profile', name='not-archive-data')
        first = self.api('backups', config(True, interval=5, limit=5))
        self.assertEqual(first['count'], 1)
        self.assertEqual(first['copies'][0]['kind'], 'auto')
        path, = self.folder.glob('*.atlas.json')
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.folder.stat().st_mode & 0o777, 0o700)
        self.assertNotIn('not-archive-data', path.read_text())
        archive = json.loads(path.read_text())
        self.assertEqual(archive.pop('kind'), 'board')
        self.assertEqual(archive, self.api('project', dict(project, action='export')))
        unchanged = self.advance_interval()
        self.assertTrue(unchanged['enabled'])
        self.assertEqual(unchanged['interval'], 5)
        self.assertEqual(unchanged['limit'], 5)
        self.assertEqual(first['copies'], unchanged['copies'])
        key = quote(json.dumps([self.board, 'one']))
        self.api('notes?id='+key, {'rev':0, 'value':dict(writer='test',seq=1,text='Keep this note')})
        changed = self.advance_interval()
        self.assertEqual(changed['count'], 2)
        off = self.api('backups', config(False, beforeAI=False))
        self.assertEqual(off['copies'], changed['copies'])
        with self.assertRaises(HTTPError):
            self.api('backups',config(True, revision=changed['revision']))
        self.assertFalse(self.copies()['enabled'])
        self.api('library-meta?id='+self.board, dict(title='Original after change'))
        self.client.close()
        self.client.open()
        self.assertFalse(self.copies()['enabled'])
        self.assertNotIn('before', [r['kind'] for r in self.copies()['copies']])
        manual = self.api('backups', dict(action='run'))
        self.assertEqual(manual['count'], 3)
        self.assertEqual(manual['copies'][0]['kind'], 'manual')
        restored = self.api('backups', dict(action='restore',id=changed['copies'][0]['id']))
        self.assertNotEqual(restored['id'],self.board)
        copy = self.api('project', dict(action='export', board_id=restored['id'], path=restored['path']))
        self.assertEqual(copy['project']['notes']['one'], 'Keep this note')
        self.assertEqual(copy['versions'][0]['title'], 'Initial version')
        self.assertEqual(copy['versions'][0]['author'], 'Автор версии')
        self.assertEqual(self.api('project', dict(project, action='current'))['title'], 'Original after change')

    def test_latest_removed_even_when_older_file_remains(self):
        self.api('backups', config(True))
        self.api('library-meta?id='+self.board, dict(title='Новая редакция'))
        newer = self.advance_interval()
        self.assertEqual(newer['count'], 2)
        stamp = newer['copies'][0]['id'].split('-')[0]
        path, = self.folder.glob(stamp+'-*.atlas.json')
        path.unlink()
        repeated = self.advance_interval()
        self.assertEqual(repeated['count'],2)
        self.assertEqual(repeated['copies'][0]['title'],'Новая редакция')
        self.assertNotEqual(repeated['copies'][0]['id'],newer['copies'][0]['id'])
        self.assertEqual(repeated['copies'],self.advance_interval()['copies'])

    def test_messages_are_private_and_resolved_threads_survive(self):
        self.api('backups', config(True))
        anchor = self.client.call('anchor', board=self.board, anchor={'id':'one', 'selector':'p'})
        anchor['point'] = dict(x=.25,y=.5)
        root = self.client.call('message',board=self.board,text='Текст на экране',anchor=anchor)
        self.client.call('message',board=self.board,text='Реплика',thread=root['id'])
        self.client.call('thread',board=self.board,id=root['id'],resolution='closed')
        saved = self.advance_interval()
        self.assertEqual(saved['count'],2)
        regular = self.api('project',dict(action='export',board_id=self.board,path='/index.html?item='+self.board))
        self.assertNotIn('threads',regular)
        self.assertNotIn('kind',regular)
        restored=self.api('backups',dict(action='restore',id=saved['copies'][0]['id']))
        thread=self.client.call('thread',board=restored['id'],id=root['id'])
        self.assertTrue(thread['closed'])
        self.assertEqual(thread['root']['anchor']['point'],anchor['point'])
        self.assertEqual(thread['replies'][0]['text'],'Реплика')
        state=self.client.call('state',board=restored['id'])
        self.assertFalse(state['jobs'])
        self.assertFalse(state['room'])

    def test_over_quota_is_visible_and_retries_after_space_is_available(self):
        first=self.api('backups',config(True))
        digest=first['copies'][0]['id'].split('-')[1]
        path,=self.folder.glob('*.atlas.json')
        body=path.read_bytes()
        for i in range(1,backups.MAX_FILES):
            dummy=self.folder/f'{1700000000000000000+i}-{i:024x}-manual-{digest}-Fixture.atlas.json'
            dummy.write_bytes(body)
        item=self.api('items?id='+self.board)['value']
        other=dict(item,id='new',title='Новый',package=dict(item['package'],name='Новый',key='new'))
        self.api('items?id=new',dict(rev=0,value=other))
        failed=self.advance_interval()
        self.assertIn('лимит',failed['error'])
        self.assertEqual(len(list(self.folder.iterdir())),backups.MAX_FILES)
        self.assertTrue(path.is_file())
        dummy.unlink()
        success=self.advance_interval()
        self.assertFalse(success['error'])
        self.assertEqual(success['count'],backups.MAX_FILES)
        self.assertEqual(success['copies'][0]['title'],'Новый')

    def test_artifact_stays_an_artifact_after_restore(self):
        item = self.api('items?id='+self.board)['value']
        pkg = dict(item['package'], key='raw', name='Один экран', screens=item['package']['screens'][:1])
        self.api('items?id=raw',dict(rev=0,value=dict(item,id='raw',kind='artifact',count=1,
                                                       title='Один экран',package=pkg)))
        saved = self.api('backups',dict(action='run'))
        copy = next(c for c in saved['copies'] if c['title']=='Один экран')
        restored = self.api('backups',dict(action='restore',id=copy['id']))
        current = self.api('items?id='+restored['id'])['value']
        self.assertEqual(current['kind'],'artifact')
        self.assertEqual(len(current['package']['screens']),1)
        self.assertNotEqual(restored['id'],'raw')
        self.assertFalse(self.client.call('state',board=restored['id'])['room'])

    def test_retention_and_bad_options(self):
        opts = config(False, limit=5)
        self.api('backups',opts)
        for override in [dict(interval=3),dict(interval=30.0),dict(limit=1),dict(enabled='false'),
                         dict(beforeAI=0),dict(folder='/tmp'),dict(action='restore',id='../x')]:
            with self.assertRaises(HTTPError):
                self.api('backups', {**opts,**override})
        self.assertFalse(self.folder.exists())
        for i in range(7):
            self.api('library-meta?id='+self.board,{'title':f'Проба {i}'})
            result = self.api('backups',{'action':'run'})
            self.assertEqual(result['created'],1)
        self.assertEqual([c['title'] for c in result['copies']], [f'Проба {i}' for i in range(6,1,-1)])
        self.assertEqual(result['bytes'],sum(p.stat().st_size for p in self.folder.iterdir()))
        self.assertEqual(len(list(self.folder.iterdir())),5)

    def test_skip_trash_examples_and_secrets(self):
        self.api('library-meta?id='+self.board, {'trashed':True})
        row = self.api('items?id='+self.board)['value']
        self.api('items?id=example',{'rev':0,'value':dict(row,id='example',package=dict(row['package'],demo=True))})
        files = {**row['package']['files'], '.env':'PRIVATE_TEST_MARKER'}
        self.api('items?id=private',{'rev':0,'value':dict(row,id='private',package=dict(row['package'],files=files))})
        answer = self.api('backups',config(True))
        self.assertEqual(answer['copies'],[])
        self.assertIn('секрет',answer['error'])
        self.assertFalse(self.folder.exists())
        self.api('library-meta?id=private', {'trashed':True})
        self.api('library-meta?id='+self.board, {'trashed':False})
        manual = self.api('backups',{'action':'run'})
        self.assertEqual(manual['count'],1)
        self.assertFalse(manual['error'])

    def test_links_and_corruption(self):
        outside = self.root/'outside'
        outside.mkdir()
        self.folder.symlink_to(outside, target_is_directory=True)
        self.assertTrue(self.api('backups',{'action':'run'})['error'])
        self.assertEqual(list(outside.iterdir()),[])
        self.folder.unlink()
        item, = self.api('backups',dict(action='run'))['copies']
        src, = self.folder.iterdir()
        dest=outside/'untouched'
        src.rename(dest)
        src.symlink_to(dest)
        self.assertEqual(self.copies()['count'],0)
        with self.assertRaises(HTTPError):
            self.api('backups',dict(action='restore',id=item['id']))
        src.unlink()
        src.write_text('{}')
        with self.assertRaises(HTTPError):
            self.api('backups',dict(action='restore',id=item['id']))
        self.assertEqual(len(self.api('items')),1)
        self.assertEqual(json.loads(dest.read_bytes())['format'],'atlas-project')


class Retention(unittest.TestCase):
    def test_first_protect_each_latest_then_keep_history_by_age(self):
        a,b,c = ('a'*24,'b'*24,'c'*24)
        first=dict(group=a,size=12,name='a3')
        second=dict(group=a,size=14,name='a2')
        third=dict(group=b,size=15,name='b1')
        fourth=dict(group=a,size=22,name='a1')
        rows=[first,second,third,fourth]
        with patch.object(backups,'MAX_BYTES',40):
            self.assertEqual(backups.obsolete(rows,10),['a2','a1'])
            with self.assertRaisesRegex(ValueError,'лимит'):
                backups.obsolete([dict(group=c,size=20,name='c1'),*rows],10)
        with patch.object(backups,'MAX_FILES',2):
            self.assertEqual(backups.obsolete(rows,10),['a2','a1'])
            with self.assertRaisesRegex(ValueError,'лимит'):
                backups.obsolete([dict(group=c,size=1,name='c1'),*rows],10)
        self.assertEqual(backups.obsolete(rows,2),['a1'])

    def test_no_transport_required_by_local_mcp(self):
        snippet = ('import sqlite3,sys; from pathlib import Path; '
                   'sys.path.insert(0,str(Path.cwd())); from macOS import backups; db=sqlite3.connect(":memory:"); '
                   'backups.before_ai(db,Path("."),"one"); '
                   'assert not {"nacl","websockets","team_store"}.intersection(sys.modules)')
        subprocess.run([sys.executable,'-BS','-c',snippet],cwd=ROOT,check=True)


class BeforeChange(unittest.TestCase):
    setUp = test_jobs.Jobs.setUp
    permit = test_jobs.Jobs.permit
    ask = test_jobs.Jobs.ask
    state = test_jobs.Jobs.state
    wait = test_jobs.Jobs.wait

    def test_variant_snapshots_are_opt_in(self):
        self.client.api('backups',config(True))
        self.ask('variant')
        self.wait(lambda s:any(e['kind']=='proposal' for e in s['feed']))
        copies=self.client.api('backups')['copies']
        self.assertEqual([c['kind'] for c in copies],['before','auto'])
        previous=self.client.api('backups',dict(action='restore',id=copies[0]['id']))
        self.assertEqual(len(self.client.api('items?id='+previous['id'])['value']['package']['screens']),2)
        restored=self.api('state',board=previous['id'])
        self.assertFalse(restored['jobs'])
        self.assertFalse(any(event['kind'] in ('ask','answer','proposal','job') for event in restored['feed']))
        self.assertEqual(len(self.client.api('items?id='+self.board)['value']['package']['screens']),3)
        self.client.api('backups',config(True,beforeAI=False))
        self.ask('variant')
        self.wait(lambda s:sum(e['kind']=='proposal' for e in s['feed'])==2)
        self.assertEqual(self.client.api('backups')['count'],2)
        self.client.api('backups',config(False))
        self.ask('variant')
        self.wait(lambda s:sum(e['kind']=='proposal' for e in s['feed'])==3)
        self.assertEqual(self.client.api('backups')['count'],2)


if __name__ == '__main__':
    unittest.main()
