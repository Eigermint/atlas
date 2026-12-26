"""Local Atlas review context, shared by the desktop host and the stdio bridge."""
import json
import re
import sqlite3
from datetime import datetime, timezone
from uuid import uuid4

def initialize(db):
    db.execute('CREATE TABLE IF NOT EXISTS review_selection (slot INTEGER PRIMARY KEY, board TEXT, body TEXT)')
    db.execute('CREATE TABLE IF NOT EXISTS review_comments (id INTEGER PRIMARY KEY, board TEXT, body TEXT)')
    db.execute('CREATE INDEX IF NOT EXISTS review_by_board ON review_comments(board,id)')

def forget(db, board):
    db.execute('DELETE FROM review_comments WHERE board=?', (board,))
    db.execute('DELETE FROM review_selection WHERE board=?', (board,))

def context(db, board=None):
    row = db.execute('SELECT body FROM review_selection WHERE slot=1').fetchone()
    selected = json.loads(row[0]) if row else None
    if selected:
        meta = db.execute("SELECT body FROM records WHERE space='library-meta' AND k=?", (selected['id'],)).fetchone()
        if meta:
            selected['title'] = json.loads(meta[0]).get('title', selected['title'])
    board = board or (selected and selected['id'])
    notes = db.execute('SELECT body FROM review_comments WHERE board=? ORDER BY id', (board,))
    return {'selected':selected, 'board_id':board, 'comments':[{'status':'open','revision':0,**json.loads(r[0])} for r in notes]}

def text(obj, key, limit, required=True):
    value = obj.get(key, '')
    if not isinstance(value, str) or len(value)>limit or (required and not value.strip()):
        raise ValueError('Некорректное поле '+key)
    return value.strip()

def transition(db, board, note_id, expected_revision, target):
    marker=db.execute("SELECT body FROM records WHERE space='library-meta' AND k=?", (board,)).fetchone()
    if marker and any(json.loads(marker[0]).get(key) for key in ('trashed','purged')):
        raise ValueError('Холст находится в корзине.')
    for row_id,body in db.execute('SELECT id,body FROM review_comments WHERE board=?',(board,)):
        note=json.loads(body)
        if note['id']!=note_id:continue
        status=note.get('status','open')
        revision=note.get('revision',0)
        if str(revision)!=str(expected_revision) or (status,target) not in (('open','review'),('done','review'),('review','done'),('review','open')):
            raise ValueError('Статус изменился. Обновите список комментариев.')
        note.update(status=target,revision=revision+1)
        db.execute('UPDATE review_comments SET body=? WHERE id=?',(json.dumps(note),row_id))
        return note
    raise ValueError('Комментарий не найден на этом холсте.')

def save(db, obj):
    action = obj.get('action')
    board = text(obj,'id',4096)
    if action=='unbind':
        db.execute('DELETE FROM review_selection WHERE slot=1 AND board=?',(board,))
        return context(db,board)
    marker = db.execute("SELECT body FROM records WHERE space='library-meta' AND k=?", (board,)).fetchone()
    if marker and any(json.loads(marker[0]).get(k) for k in ('purged','trashed')):
        raise ValueError('Холст удалён или находится в корзине.')
    info = {'id':board,'title':text(obj,'title',512),'path':text(obj,'path',4096),'screen_id':text(obj,'screen_id',512,False)}
    if not info['path'].startswith('/') or info['path'].startswith('//') or '\\' in info['path']:
        raise ValueError('Некорректный адрес холста.')
    if action=='select_screen':
        db.execute('UPDATE review_selection SET body=? WHERE slot=1 AND board=?',(json.dumps(info),board))
        return {}
    if action not in ('bind','comment'):
        raise ValueError('Неизвестное действие.')
    if action=='comment':
        note = {k:text(obj,k,limit) for k,limit in [('screen_id',512),('screen_title',1024),('file',4096),('selector',8192),('label',512),('sha256',64),('text',4000)]}
        if not re.fullmatch('[a-f0-9]{64}',note['sha256']):
            raise ValueError('Некорректная версия экрана.')
        for axis in ('x','y'):
            value=obj.get(axis)
            if type(value) not in (int,float) or not 0<=value<=1:
                raise ValueError('Некорректная точка.')
            note[axis]=value
        note.update(live=obj.get('live') is True,id=str(uuid4()),board_id=board,created_at=datetime.now(timezone.utc).isoformat())
        db.execute('INSERT INTO review_comments(board,body) VALUES(?,?)',(board,json.dumps(note)))
    if action=='bind':
        db.execute('INSERT OR REPLACE INTO review_selection VALUES(1,?,?)',(board,json.dumps(info)))
    return context(db,board)

