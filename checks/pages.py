"""Check page edits on a disposable workspace and the portable viewer."""
import json
import sqlite3
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'macOS'))
import bridge
import catalog
import variants

with tempfile.TemporaryDirectory() as tmp, sqlite3.connect(':memory:') as db:
    db.execute('CREATE TABLE records(space TEXT,k TEXT,body BLOB)')
    root = Path(tmp).resolve()
    work = root / 'workspace'
    (work / 'incoming').mkdir(parents=True)
    manifest = work / 'screens.json'
    bridge.dump(manifest, {'name': 'Проверка', 'screens': [{'id': 'first', 'file': 'first.html'}]})
    (work / 'first.html').write_text('<title>Старт</title>', encoding='utf-8')
    (work / 'incoming/next.html').write_text('<title>Дальше</title>', encoding='utf-8')
    bridge.dump(work / 'canvas-view.json', {'camera': {'x': 7, 'y': 11, 'k': 1}, 'selected': 'first'})

    def update(action, old, target, **extra):
        body = {'action': action, 'from': old, 'page': target, **extra}
        return variants.run(db, root, 'board:atlas-desktop-workspace', '/index.html?workspace=1', body)

    update('add-page', 'Страница 1', 'Мобильные')
    assert bridge.read(manifest)['pages'] == ['Страница 1', 'Мобильные']
    screen = {'screen_id': 'next', 'file': 'incoming/next.html'}
    update('move-screen', 'Страница 1', 'Мобильные', **screen)
    update('rename-page', 'Мобильные', 'Телефон')
    for action, old, target in [('add-page', 'Телефон', 'Телефон'), ('rename-page', 'Телефон', ' '),
                                ('move-screen', 'Страница 1', 'Телефон'), ('move-screen', 'Телефон', 'Нет')]:
        previous = manifest.read_bytes()
        try:
            update(action, old, target, **screen)
        except ValueError:
            assert manifest.read_bytes() == previous
        else:
            raise AssertionError((action, old, target))
    data = bridge.read(manifest)
    rows = bridge.screens(work, data)
    assert len(rows) == 2 and rows[1]['page'] == 'Телефон'
    assert (work / screen['file']).read_text() == '<title>Дальше</title>'
    output = root / 'show.html'
    bridge.pack(bridge.bundle(work, data, rows), output)
    package = json.loads(catalog.SEED.search(output.read_text())[1])
    assert package['pages'] == ['Страница 1', 'Телефон']
    assert package['screens'][1]['page'] == 'Телефон'
    assert package['view'] == {}
    print('PASS Страницы в рабочей папке, перенос входящего экрана, конфликт и автономный показ')
