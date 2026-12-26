"""Per-screen changes and replay. The camera, secrets and active prototype are never shared."""
import copy
import json
import math
from pathlib import PurePosixPath

import projects
import variants
from team_store import (PREFIX, board_url, digest, get_version, layout_key, local, may_edit,
                        now, packed, public_snapshot, remember_version, require, room,
                        save_local, save_package, screen_anchor, store_event, text, uid)

FIELDS = ('name','pages','themes','kits','css')
MISSING = digest(None)


def path_for(board, path=''):
    if board.startswith('disk:'):
        return '/'+board[5:]
    if board=='board:atlas-desktop-workspace':
        return '/index.html?workspace=1'
    if path and not board.startswith(PREFIX) and not board.startswith('board:'):
        return path
    return board_url(board)


def snapshot(db, root, board, path=''):
    return projects.current(db, root, board, path_for(board,path))


def screen_states(pkg):
    return {key:{'screen':{**s,'id':key},'html':pkg['files'][s['file']]}
            for key,s in projects.screen_index(pkg).items()}


def delta(old,new,keys=None):
    changes={}
    for k in (keys if keys is not None else old.keys()|new.keys()):
        if old.get(k)!=new.get(k):
            changes[k]=[digest(old.get(k)),new.get(k)]
    return changes


def patch(old,new):
    a=screen_states(old)
    b=screen_states(new)
    files={i['screen']['file'] for i in [*a.values(),*b.values()]}
    resources={k for k in (old['files'].keys()|new['files'].keys())-files if not k.lower().endswith(('.htm','.html'))}
    assets=delta(old['files'],new['files'],resources) if resources else {}
    return {'screens':delta(a,b),'assets':assets,'fields':delta(old,new,FIELDS),
            'order':list(b) if list(a)!=list(b) else []}


def after_package(store,db,board,before,after):
    if not board.startswith(PREFIX):
        return
    may_edit(db,board)
    require(before is not None and after.get('key')==board,'Неизвестный общий проект.')
    projects.checked_snapshot(dict(package=after,title=after.get('name'),layout={},notes={},comments=[]))
    updates=patch(before,after)
    if any(updates.values()):store.queue(db,board,{'kind':'patch','changes':updates})


def split_conflict(items,files,key,left,right):
    winner,other=sorted((left,right),key=digest)
    name=key+'-conflict-'+digest(other)[:12]
    base=PurePosixPath(other['screen']['file'])
    new_path=str(base.with_name(base.stem+'-'+digest(other)[:12]+base.suffix))
    require(new_path not in files or files[new_path]==other['html'],'Конфликт имён ресурсов.')
    items[key]=winner
    items[name]={'html':other['html'],'screen':{**other['screen'],'id':name,'file':new_path,
        'variantOf':key,'title':str(other['screen'].get('title') or key)+' · Параллельная версия'}}
    return name


def merge_map(dest,changes,conflicts,section):
    for key,(old,value) in changes.items():
        prev=dest.get(key)
        if digest(prev)!=old and prev!=value:
            conflicts.append({'section':section,'key':key,'ours':prev,'theirs':value})
            # Keep both candidates in the version history. Both devices display the same provisional choice.
            if digest(prev)<digest(value):continue
        if value is None:dest.pop(key,None)
        else:dest[key]=value


def conflict(db,board,who,details):
    store_event(db,board,dict(kind='conflict',actor=who,name='Атлас',id=uid(),at=now(),
                              text='Совпали изменения. Сравните сохранённые версии.',details=details))


def apply_patch(db,root,board,actor,changes):
    prior=snapshot(db,root,board)
    pkg=copy.deepcopy(prior['package'])
    current=screen_states(pkg)
    files=pkg['files']
    conflicts=[]
    require(set(changes)=={'fields','screens','assets','order'} and
            set(changes['fields'])<=set(FIELDS),'Некорректная правка проекта.')
    require(isinstance(changes['order'],list) and all(isinstance(s,str) for s in changes['order']),
            'Неверный порядок экранов.')
    merge_map(pkg,changes['fields'],conflicts,'fields')
    merge_map(files,changes['assets'],conflicts,'assets')
    for key,(base,incoming) in changes['screens'].items():
        text(key,512)
        current_item=current.get(key)
        if incoming is not None:
            require(incoming['screen'].get('id')==key and isinstance(incoming['html'],str),'Неверный экран.')
        if incoming==current_item:
            continue
        if digest(current_item)!=base:
            if current_item and incoming:
                other=split_conflict(current,files,key,current_item,incoming)
                conflicts.append(dict(section='screens',key=key,other=other))
            else:
                conflicts.append(dict(section='removed',key=key))
                if incoming:current[key]=incoming
            continue
        if incoming is None:current.pop(key,None)
        else:current[key]=incoming
    ids=changes['order'] or list(current)
    ordered=list(dict.fromkeys([s for s in ids if s in current]+sorted(set(current)-set(ids))))
    pkg['screens']=[current[i]['screen'] for i in ordered]
    taken={}
    for i in ordered:
        s=current[i]
        file=s['screen']['file']
        if file in taken and taken[file]!=s['html']:
            raise ValueError('Несколько редакций претендуют на один файл.')
        files[file]=taken[file]=s['html']
    if conflicts:
        vid=projects.save_version(db,board,'До объединения изменений','conflict',prior)
        conflict(db,board,actor,{'items':conflicts,'version':vid})
    save_package(db,board,pkg)


def layout_changed(store,db,board,before,after):
    for field in ('positions','primary'):
        changed=delta(before.get(field,{}),after.get(field,{}))
        if not changed:continue
        may_edit(db,board)
        if field=='primary':
            require(local(db,'rules:'+board,{}).get('accept','any')=='any',
                    'Для этого проекта нужно согласование. Используйте «Обсудить».')
        store.queue(db,board,dict(kind='layout',field=field,values=changed))


def record_change(store,db,space,key,before,after):
    if space=='items' and key.startswith(PREFIX):
        before_pkg=before and before.get('package')
        after_package(store,db,key,before_pkg,after['package'])
    if space=='layouts' and key.startswith('atlas-library-view:/index.html:'+PREFIX):
        board=key.split(':view:')[-1]
        if key==layout_key(board):
            layout_changed(store,db,board,before or {},after)
    if space=='notes':
        board,sid=json.loads(key)
        if board.startswith(PREFIX):
            info=may_edit(db,board)
            if info['share_notes']:
                store.queue(db,board,dict(kind='note',screen=sid,base=digest((before or {}).get('text')),text=after['text']))
    if space=='library-meta' and key.startswith(PREFIX) and (before or {}).get('title')!=after.get('title'):
        store.queue(db,key,dict(kind='rename',title=text(after.get('title'),160)))


def apply_layout(db,board,actor,event):
    field=event['field']
    require(field in ('positions','primary'),'Неверное поле раскладки.')
    if field=='primary':
        if local(db,'rules:'+board,{}).get('accept','any')!='any':
            conflict(db,board,actor,dict(items=[dict(section='primary',key=key,theirs=value)
                                                 for key,value in event['values'].items()]))
            return
    updates=event['values']
    for sid,(_,v) in updates.items():
        text(sid,512)
        if v is None:continue
        if field=='positions':
            require(isinstance(v,dict) and set(v)=={'x','y'} and
                    all(type(i) in (float,int) and math.isfinite(i) for i in v.values()),'Неверные координаты.')
        else:text(v,512)
    key=layout_key(board)
    layout=variants.record(db,'layouts',key) or {}
    conflicts=[]
    merge_map(layout.setdefault(field,{}),updates,conflicts,field)
    variants.write(db,'layouts',key,layout)
    if conflicts:conflict(db,board,actor,{'items':conflicts})


def receive_edit(db,root,board,actor,e):
    kind=e['kind']
    if kind=='patch':
        apply_patch(db,root,board,actor,e['changes'])
    elif kind=='layout':
        apply_layout(db,board,actor,e)
    elif kind=='note':
        info=room(db,board)
        require(info['share_notes'],'Обмен заметками выключен.')
        sid=text(e['screen'],512)
        k=packed([board,sid]).decode()
        old=variants.record(db,'notes',k) or {}
        body=e['text']
        require(isinstance(body,str) and len(body)<=2000000,'Некорректная заметка.')
        if digest(old.get('text'))!=e['base'] and old.get('text')!=body:
            conflict(db,board,actor,dict(items=[dict(section='notes',key=sid,ours=old.get('text'),theirs=body)]))
        else:
            variants.write(db,'notes',k,dict(text=body,writer=actor,seq=old.get('seq',0)+1))
    elif kind=='rename':
        meta=variants.record(db,'library-meta',board) or {'id':board}
        variants.write(db,'library-meta',board,{**meta,'title':text(e['title'],160)})
    elif kind=='version':
        snap=e['snapshot']
        projects.checked_snapshot(snap)
        projects.save_version(db,board,text(e['title'],160),'named',snap)
    elif kind=='comment':
        snap=snapshot(db,root,board)
        note=e['note']
        projects.checked_snapshot({**snap,'comments':[note]})
        if not any(n.get('id')==note['id'] for n in snap['comments']):
            note=dict(note,board_id=board,status='open',revision=0)
            for name in ['proposal','decisions','anchor_version']:note.pop(name,None)
            note['anchor_version']=projects.save_version(db,board,'К замечанию','anchor',snap)
            db.execute('INSERT INTO review_comments(board,body) VALUES(?,?)',(board,packed(note)))
    else:return False
    return True


def action_anchor(db,root,board,data):
    if not data:return {}
    snap=snapshot(db,root,board)
    anchor=screen_anchor(snap['package'],data)
    anchor['snapshot']=remember_version(db,board,snap)
    return anchor


def select_primary(db,root,board,anchor):
    snap=snapshot(db,root,board)
    rows=projects.screen_index(snap['package'])
    sid=anchor['id']
    require(sid in rows and projects.visual_key(snap['package'],rows[sid])==anchor['version'],
            'Версия изменилась. Сначала сравните с актуальным вариантом.')
    parent=projects.family(rows,sid)
    key=variants.run(db,root,board,path_for(board),{'action':'package'})[1]
    layout=snap['layout']
    layout.setdefault('primary',{})[parent]=sid
    variants.write(db,'layouts',key,layout)
    projects.save_version(db,board,'Принято · '+str(rows[sid].get('title',sid))[:128],
                          'accepted',{**snap,'layout':layout})
