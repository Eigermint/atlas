"""One pinned discussion, independent of the recent activity window."""
import json

import variants
from team_store import PREFIX, board_id, by_event, require, room, text, thread_closed

PAGE = 40


def root(db, board, identifier):
    event = by_event(db, board, identifier)
    require(event['kind'] == 'message' and not event.get('thread'), 'Неверное обсуждение.')
    return event


def validate(db, board, event):
    require(event.get('resolution') in ('open', 'closed'), 'Неизвестный статус обсуждения.')
    identifier = text(event.get('thread'), 64)
    root(db, board, identifier)
    if event['resolution'] == 'closed':
        db.execute('DELETE FROM team_auto WHERE board=? AND thread=?', (board, identifier))


def command(team, args):
    board = board_id(args)
    identifier = text(args.get('id'), 64)
    change = 'resolution' in args
    with team.store.db(change) as db:
        mark = variants.record(db, 'library-meta', board) or {}
        info = room(db, board)
        require(not mark.get('trashed') and not mark.get('purged') and
                (not board.startswith(PREFIX) or info and info['state'] in ('inviting', 'invited', 'active')),
                'Проект больше недоступен.')
        first = root(db, board, identifier)
        closed = thread_closed(db, board, identifier)
        if change:
            status = args['resolution']
            require(status in ('open', 'closed'), 'Неизвестный статус обсуждения.')
            if closed != (status == 'closed'):
                closed = not closed
                validate(db, board, dict(thread=identifier, resolution=status))
                team.store.event(db, board, 'message', thread=identifier, anchor={}, resolution=status,
                                 text='Обсуждение завершено' if closed else 'Обсуждение возобновлено')
                team.store.notify()
            return dict(closed=closed)
        before = args.get('before', 2**63 - 1)
        require(type(before) is int and 0 < before < 2**63, 'Неверная граница истории.')
        rows = db.execute("""SELECT seq,CASE WHEN kind='ask' THEN json_remove(CAST(body AS TEXT),'$.context')
                                              ELSE body END FROM team_feed
                             WHERE board=? AND json_extract(CAST(body AS TEXT),'$.thread')=? AND seq<?
                             AND kind IN ('message','clarification','ask','answer','consensus','proposal','summary','agree')
                             ORDER BY seq DESC LIMIT ?""", (board, identifier, before, PAGE + 1))
        replies = [dict(json.loads(body), seq=seq) for seq, body in rows]
        first['seq'] = db.execute('SELECT seq FROM team_feed WHERE board=? AND id=?', (board, identifier)).fetchone()[0]
        return dict(root=first, replies=replies[:PAGE][::-1], more=len(replies) > PAGE, closed=closed)
