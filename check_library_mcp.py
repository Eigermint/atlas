"""Exercise the actual stdio protocol against a temporary library only."""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path
from macOS import projects, reviews, variants


def verify(tmp):
    folder = tmp / 'workspace'
    folder.mkdir()
    (folder / 'ok.html').write_text('<title>Вкладка</title>')
    (folder / 'bad.html').symlink_to(tmp / 'private.html')
    (tmp / 'private.html').write_text('private')
    db = sqlite3.connect(tmp / 'library.sqlite3')
    db.execute('CREATE TABLE records(space TEXT,k TEXT,rev INTEGER,body BLOB,PRIMARY KEY(space,k))')
    projects.initialize(db)
    reviews.initialize(db)
    db.commit()
    with subprocess.Popen([sys.executable, '-B', str(Path(__file__).with_name('mcp.py')), str(folder)],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                          env={**os.environ, 'ATLAS_STATE_DIR': str(tmp)}) as p:
        def call(name, fail=False, **args):
            req = {'id': 8, 'method': 'tools/call', 'params': {'name': name, 'arguments': args}}
            p.stdin.write(json.dumps(req) + '\n')
            p.stdin.flush()
            r = json.loads(p.stdout.readline())['result']
            assert bool(r.get('isError')) == fail, (name, r)
            if not fail:
                return json.loads(r['content'][0]['text'])
        try:
            assert not call('library_list')
            a = call('library_create', title='Макет', screens=[{'id': 'one', 'html': '<b>1</b>'}])
            bid = a['board_id']
            def mutate(name, rev=a['revision'], **args):
                return call('library_' + name, board_id=bid, revision=rev, **args)
            second = {'id': 'two', 'workspace_file': 'ok.html', 'width': 390}
            for invalid in [second, {'id': 'one', 'html': 'replace'}, {'id': 'e', 'html': ' '},
                            {'id': 'e', 'workspace_file': '../private.html'}, {'id': 'e', 'workspace_file': 'bad.html'},
                            {'id': 'e', 'html': 'e', 'height': False}]:
                mutate('append', screens=[second, invalid], fail=True)
            assert not projects.versions(db, bid)
            assert call('library_read', board_id=bid)['count'] == 1
            b = mutate('append', screens=[second])
            mutate('rename', title='Устарело', fail=True)
            c = mutate('rename', b['revision'], title='Мобильный')
            assert c['title'] == 'Мобильный'
            assert [x['board_id'] for x in call('library_list', query='МОБИЛЬНЫЙ')] == [bid]
            read = call('library_read', board_id=bid, screen_id='two')
            assert read['screen']['width'] == 390 and read['screen']['title'] == 'Вкладка'
            mutate('variant', c['revision'], action='create', expected_sha256='wrong', screen_id='two', fail=True)
            mutate('variant', c['revision'], action='edit', expected_sha256=read['sha256'], screen_id='two', html='bad', fail=True)
            v = mutate('variant', c['revision'], action='create', expected_sha256=read['sha256'], screen_id='two')
            mutate('variant', v['revision'], action='edit', expected_sha256=v['sha256'], screen_id=v['id'], html='ok')
            assert call('library_read', board_id=bid, screen_id=v['id'])['html'] == 'ok'
            assert call('library_read', board_id=bid, screen_id='two')['html'] == read['html']
            assert len(projects.versions(db, bid)) == 4
            assert len(projects.version(db, bid, b['backup_id'])['package']['screens']) == 1
            assert call('get_review_context')['board_id'] is None
            variants.write(db, 'library-meta', bid, {'id': bid, 'trashed': True})
            db.commit()
            assert not call('library_list')
            call('library_read', board_id=bid, fail=True)
        finally:
            p.stdin.close()
            db.close()


with tempfile.TemporaryDirectory() as tmp:
    verify(Path(tmp))
    print('Atlas MCP · OK')
