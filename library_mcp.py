"""Local Atlas library operations for the stdio server."""
import json
import os
import re
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

import bridge
from macOS import projects, reviews, variants

TEXT = {'type': 'string'}
SIZE = {'type': 'integer', 'minimum': 100, 'maximum': 8192}
FIELDS = {k: TEXT for k in ('id', 'title', 'flow', 'section', 'html', 'workspace_file')}
FIELDS.update(width=SIZE, height=SIZE)
SCREENS = {'type': 'array', 'minItems': 1, 'items': {
    'type': 'object', 'properties': FIELDS, 'required': ['id'],
    'additionalProperties': False, 'oneOf': [{'required': ['html']}, {'required': ['workspace_file']}]
}}
WRITES = ('library_create', 'library_append', 'library_rename', 'library_variant')


def specs(spec):
    edit = {'board_id': TEXT, 'revision': TEXT}
    return [
        spec('library_list', 'Find local saved Atlas boards by title, including unlinked boards. Returns IDs, paths and revisions.', {'query': TEXT}),
        spec('library_read', 'Inspect a library board by explicit ID, including comments, selection and screen hashes. Pass screen_id for just that screen with HTML.', {'board_id': TEXT, 'screen_id': TEXT}, ['board_id']),
        spec('library_create', 'Create one local board from standalone HTML screens. Supply html or a relative .html workspace_file per screen. Combine path with get_browser_url origin.', {'title': TEXT, 'screens': SCREENS}, ['title', 'screens']),
        spec('library_append', 'Append new standalone screens to an explicit library board in order. Never replaces existing IDs. Get revision via library_read.', {**edit, 'screens': SCREENS}, [*edit, 'screens']),
        spec('library_rename', 'Change the library display title. Requires revision from library_read.', {**edit, 'title': TEXT}, [*edit, 'title']),
        spec('library_variant', 'Create a copy next to the source by ID or edit only an existing variant. Read fresh revision and expected_sha256 via library_read.', {**edit, 'screen_id': TEXT, 'expected_sha256': TEXT, 'action': {'type': 'string', 'enum': ['create', 'edit']}, 'html': TEXT}, [*edit, 'screen_id', 'action', 'expected_sha256'])
    ]


def info(db, bid):
    if bid.startswith("shared-"):return None
    row = db.execute("""SELECT i.rev,coalesce(m.rev,0),m.body,
        json_extract(cast(i.body as text),'$.title'),json_extract(cast(i.body as text),'$.count')
        FROM records i LEFT JOIN records m ON m.space='library-meta' AND i.k=m.k
        WHERE i.space='items' AND i.k=?""", (bid,)).fetchone()
    if not row:
        return None
    rev, meta_rev, body, title, count = row
    meta = json.loads(body) if body else {}
    if meta.get('trashed') or meta.get('purged'):
        return None
    return {'board_id': bid, 'title': meta.get('title') or title, 'count': count,
            'revision': f'{rev}.{meta_rev}', 'path': '/index.html?item=' + quote(bid, safe='')}


def prepare(root, screens):
    if not isinstance(screens, list) or not screens:
        raise ValueError('Нужен список экранов.')
    result = []
    for s in screens:
        if not isinstance(s, dict) or set(s) - FIELDS.keys() or ('html' in s) == ('workspace_file' in s):
            raise ValueError('Для каждого экрана нужен один источник HTML.')
        for key, value in s.items():
            if key in ('width', 'height'):
                if type(value) is not int or not 100 <= value <= 8192:
                    raise ValueError('Размер экрана вне диапазона 100–8192.')
            elif not isinstance(value, str):
                raise ValueError('Ожидается текстовое поле ' + key)
        sid = s.get('id', '')
        if not re.fullmatch(r'[\w-][\w.-]{0,159}', sid) or sid in ('__proto__', 'constructor', 'prototype'):
            raise ValueError('Некорректный ID экрана.')
        if 'workspace_file' in s:
            path = bridge.safe(root, s['workspace_file'])
            if path.suffix.lower() not in ('.html', '.htm') or not path.is_file():
                raise ValueError('Нужен файл HTML внутри рабочей папки.')
            html = path.read_text(encoding='utf-8-sig')
        else:
            html = s['html']
        if not html.strip():
            raise ValueError('Пустой экран ' + sid)
        screen = {k: v for k, v in s.items() if k not in ('html', 'workspace_file')}
        screen.update(file=sid + '.html', title=s.get('title') or bridge.Snapshot(html).title or sid)
        result.append((screen, html))
    return result


def append(snap, batch):
    pkg = snap['package']
    ids = set(projects.screen_index(pkg))
    ids.update(r['screen']['id'] for r in pkg.get('removedScreens', []))
    for screen, html in batch:
        if screen['id'] in ids or screen['file'] in pkg['files']:
            raise ValueError('Экран уже существует: ' + screen['id'])
        ids.add(screen['id'])
        pkg['screens'].append(screen)
        pkg['files'][screen['file']] = html
    projects.checked_snapshot(snap)


def inspect(db, root, board, args):
    bid, path = board['board_id'], board['path']
    if 'screen_id' in args:
        return {**board, **variants.run(db, root, bid, path, {'action': 'read', 'screen_id': args['screen_id']})}
    snap = projects.current(db, root, bid, path)
    pkg = snap['package']
    board['screens'] = [{**s, 'id': sid, 'sha256': variants.digest(pkg['files'][s['file']])}
                        for sid, s in projects.screen_index(pkg).items()]
    board.update(selected=snap['layout'].get('selected'), comments=snap['comments'], notes=snap['notes'])
    if board['comments']:
        projects.annotate(db, root, board, path)
    return board


def execute(db, root, name, args, batch):
    if name == 'library_list':
        query = args.get('query', '').casefold()
        rows = (info(db, k) for k, in db.execute("SELECT k FROM records WHERE space='items' ORDER BY k"))
        return [r for r in rows if r and query in r['title'].casefold()]
    if name == 'library_create':
        title = reviews.text(args, 'title', 160)
        snap = {'title': title, 'package': {'schema': 1, 'screens': [], 'files': {}},
                'layout': {}, 'comments': [], 'notes': {}}
        append(snap, batch)
        return info(db, projects.restore(db, root, snap, [], title)['id'])
    bid = args['board_id']
    board = info(db, bid)
    if not board:
        raise ValueError('Нет такого активного холста в библиотеке.')
    if name == 'library_read':
        return inspect(db, root, board, args)
    if args['revision'] != board['revision']:
        raise ValueError('Холст изменился. Обновите данные через library_read.')
    snap = projects.current(db, root, bid, board['path'])
    snap['title'] = board['title']
    from macOS import backups
    backups.before_ai(db, root, bid)
    backup = projects.save_version(db, bid, 'Перед изменением · ' + board['title'][:130], 'backup', snap, author='MCP')
    extra = {}
    if name == 'library_rename':
        meta = variants.record(db, 'library-meta', bid) or {'id': bid}
        meta['title'] = reviews.text(args, 'title', 160)
        variants.write(db, 'library-meta', bid, meta)
    elif name == 'library_append':
        append(snap, batch)
        item = variants.record(db, 'items', bid)
        item.update(package=snap['package'], kind='board', count=len(snap['package']['screens']), time=int(time.time()*1000))
        variants.write(db, 'items', bid, item)
    elif name == 'library_variant':
        if args['action'] not in ('edit', 'create') or (args['action'] == 'edit' and 'html' not in args):
            raise ValueError('Укажите create или edit с новым HTML.')
        extra = variants.run(db, root, bid, board['path'], args)
    return {**info(db, bid), **extra, 'backup_id': backup}


def call(workspace, name, args):
    state = Path(os.environ.get('ATLAS_STATE_DIR', Path.home() / 'Library/Application Support/AtlasCanvas'))
    database = state / 'library.sqlite3'
    batch = prepare(workspace, args['screens']) if 'screens' in args else None
    writing = name in WRITES
    if not database.is_file():
        if name == 'library_list':
            return []
        raise ValueError('Сначала откройте Атлас для создания библиотеки.')
    try:
        uri = database.resolve().as_uri() + ('?mode=rw' if writing else '?mode=ro')
        with closing(sqlite3.connect(uri, uri=True)) as db, db:
            db.execute('BEGIN IMMEDIATE' if writing else 'BEGIN')
            return execute(db, workspace.parent, name, args, batch)
    except sqlite3.Error as err:
        raise ValueError('Ошибка локальной библиотеки Атласа: ' + str(err)) from err
