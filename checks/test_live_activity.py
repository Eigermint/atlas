"""Actual local HTTP, app and job workers; all model data is synthetic."""
from contextlib import closing
import hashlib
from http.server import ThreadingHTTPServer
import json
import os
import sqlite3
import sys
import threading
import unittest
from urllib.error import HTTPError
from unittest.mock import patch

from checks import test_exchange, test_jobs, test_queue
from checks.test_exchange import eventually


class Model(test_jobs.Model):
    def do_POST(self):
        if not hasattr(self.server,'chunks'):
            return super().do_POST()
        req=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.calls.append(req)
        self.send_response(200)
        self.send_header('Content-Type','text/event-stream')
        self.end_headers()

        def send(**delta):
            chunk={'choices':[dict(index=0,delta=delta,finish_reason=None)]}
            self.wfile.write(('data: '+json.dumps(chunk)+'\n\n').encode())
            self.wfile.flush()
        try:
            send(reasoning_content='private detail')
            send(content=self.server.chunks[0])
            self.server.waiting.set()
            if hasattr(self.server,'observe_close'):
                self.connection.settimeout(5)
                try:
                    if not self.connection.recv(1):self.server.observe_close.set()
                except ConnectionResetError:
                    self.server.observe_close.set()
                return
            self.server.release.wait(30)
            send(content=self.server.chunks[1])
            self.wfile.write(b'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
        except OSError:
            return


class Live(unittest.TestCase):
    permit=test_jobs.Jobs.permit
    state=test_jobs.Jobs.state
    wait=test_jobs.Jobs.wait

    def setUp(self):
        with patch.object(test_jobs,'Model',Model):
            test_jobs.Jobs.setUp(self)
        self.anchor=self.api('anchor',board=self.board,anchor={'id':'one','selector':'p'})
        self.anchor['point']=dict(x=.3,y=.4)
        self.opts=dict(task='variant',anchor=self.anchor,text='Исправить название',models=self.models[:1],board=self.board)
        self.path='/index.html?item='+self.board

    def item(self):
        return self.client.api('items?id='+self.board)['value']['package']

    def start_stream(self):
        self.service.chunks=['<p>New label','</p>']
        self.service.waiting=threading.Event()
        self.service.release=threading.Event()
        self.addCleanup(self.service.release.set)
        preview=self.api('preview',placement='inplace',root=True,**self.opts)
        result=self.api('ask',placement='inplace',root=True,confirmed=True,version=preview['version'],**self.opts)
        self.assertTrue(self.service.waiting.wait(5))
        s=self.state()
        active=next(a for a in s['activity'] if a['request']==result['id'])
        self.assertTrue(active['local'])
        self.assertNotIn('context',active)
        self.assertEqual(active['anchor']['point'],self.anchor['point'])
        self.assertEqual(result['thread'],s['pins'][0]['id'])
        self.assertEqual([e['id'] for e in s['feed'] if e['kind']=='message' and e.get('generated')],[result['thread']])
        self.assertEqual(preview['context']['messages'],[])
        self.assertTrue(self.service.calls[0]['stream'])
        self.live=dict(board=self.board,job=active['job'])
        partial=eventually(lambda:self.api('live',after=0,**self.live),lambda data:data.get('html'))
        self.assertEqual(partial['html'],self.service.chunks[0])
        self.assertNotIn('html',self.api('live',after=partial['revision'],**self.live))
        self.assertNotIn('New label',json.dumps(s))
        self.assertNotIn('New label',self.item()['files']['one.html'])
        return result

    def decision(self,request):
        row,=self.api('task_decisions',requests=[dict(board=self.board,request=request)])
        return row['status']

    def vote(self,anchor,value='accept'):
        self.api('decision',decision=value,board=self.board,anchor=anchor,version=anchor['version'],text='')

    def test_partial_to_inplace_and_rollback(self):
        before=self.item()
        result=self.start_stream()
        with self.assertRaises(HTTPError):
            preview=self.api('preview',placement='inplace',**self.opts)
            self.api('ask',placement='inplace',confirmed=True,version=preview['version'],**self.opts)
        self.service.release.set()
        state=self.wait(lambda s:any(e['kind']=='proposal' for e in s['feed']))
        proposal=next(e for e in state['feed'] if e['kind']=='proposal')
        self.assertEqual(proposal['thread'],result['thread'])
        self.assertEqual(proposal['placement'],'inplace')
        self.assertEqual(len(self.item()['screens']),2)
        self.assertEqual(self.item()['files']['one.html'],'<p>New label</p>')
        self.assertEqual(self.api('live',**self.live),{'revision':0,'chars':0})
        self.assertEqual(state['activity'],[])
        history=self.client.api('project',dict(action='list',board_id=self.board,path=self.path))
        self.assertIn(proposal['checkpoint'],[v['id'] for v in history])
        self.assertEqual(next(v['author'] for v in history if v['id']==proposal['checkpoint']),'first')
        previous=self.api('previous',board=self.board,version=proposal['before'])
        self.assertEqual(previous['package'],before)
        after=self.api('task_detail',board=self.board,id=result['id'],previews=True)
        self.assertEqual(after['package']['files']['one.html'],'<p>New label</p>')
        self.assertEqual(after['voting'][0]['version'],proposal['anchor']['version'])
        self.vote(proposal['anchor'])
        self.assertEqual(self.decision(result['id']),'accepted')
        self.api('restore_inplace',id=proposal['id'],board=self.board)
        self.assertEqual(self.item()['files'],before['files'])
        self.assertEqual(self.decision(result['id']),'open')
        with self.assertRaises(HTTPError):
            self.api('restore_inplace',id=proposal['id'],board=self.board)
        self.assertEqual(len(self.service.calls),1)

    def test_no_write_without_exact_preview(self):
        ordinary=self.api('preview',**self.opts)
        for other in [{},{'confirmed':True,'version':ordinary['version']}]:
            with self.assertRaises(HTTPError):
                self.api('ask',placement='inplace',**other,**self.opts)
        self.assertEqual(self.service.calls,[])

    def test_cancelled_and_stale_previews_vanish(self):
        self.service.observe_close=threading.Event()
        self.start_stream()
        self.api('cancel',id=self.live['job'],board=self.board)
        self.assertEqual(self.api('live',**self.live),{'revision':0,'chars':0})
        self.assertEqual(self.state()['activity'],[])
        self.assertTrue(self.service.observe_close.wait(3),'HTTP/1.0 stream stayed open after cancellation')
        self.service.release.set()
        self.assertNotIn('New label',self.item()['files']['one.html'])

    def test_source_change_invalidates_preview_and_blocks_completion(self):
        self.start_stream()
        row=self.client.api('items?id='+self.board)
        row['value']['package']['files']['one.html']='<p>By hand</p>'
        self.client.api('items?id='+self.board,dict(rev=row['rev'],value=row['value']))
        self.assertEqual(self.api('live',**self.live),{'revision':0,'chars':0})
        self.assertEqual(self.state()['activity'],[])
        self.service.release.set()
        self.wait(lambda s:s['jobs'][0]['state']=='failed')
        self.assertEqual(self.item()['files']['one.html'],'<p>By hand</p>')

    def test_removed_screen_sharing_the_file_prevents_generation_and_commit(self):
        def removed(value):
            row=self.client.api('items?id='+self.board)
            row['value']['package']['removedScreens']=([dict(index=1,screen=dict(id='old',file='one.html'))]
                                                       if value else [])
            self.client.api('items?id='+self.board,dict(rev=row['rev'],value=row['value']))
        removed(True)
        with self.assertRaisesRegex(HTTPError,'несколькими экранами'):
            self.api('preview',placement='inplace',**self.opts)
        self.assertEqual(self.service.calls,[])
        removed(False)
        original=self.item()['files']['one.html']
        self.start_stream()
        removed(True)
        self.assertEqual(self.api('live',**self.live),dict(revision=0,chars=0))
        self.service.release.set()
        state=self.wait(lambda s:s['jobs'][0]['finished'])
        self.assertEqual(state['jobs'][0]['state'],'failed')
        self.assertEqual(self.item()['files']['one.html'],original)
        self.assertFalse(any(e['kind']=='proposal' for e in state['feed']))

    def test_reviewer_does_not_create_a_second_variant(self):
        opts={**self.opts,'models':self.models,'mode':'both','reviewer':True,'root':True}
        preview=self.api('preview',**opts)
        with self.assertRaises(HTTPError):
            self.api('ask',version=preview['version'],**opts)
        self.assertEqual(self.service.calls,[])
        result=self.api('ask',version=preview['version'],confirmed=True,**opts)
        state=self.wait(lambda s:len(s['jobs'])==2 and all(j['finished'] for j in s['jobs']))
        replies=[e for e in state['feed'] if e['kind'] in ('answer','proposal')]
        self.assertEqual(sorted(e['kind'] for e in replies),['answer','proposal'])
        self.assertEqual({e['thread'] for e in replies},{result['thread']})
        self.assertEqual(len(self.item()['screens']),3)
        self.assertEqual(len(self.service.calls),2)
        self.assertEqual(sum(call['stream'] for call in self.service.calls),1)
        proposal=next(e['anchor'] for e in replies if e['kind']=='proposal')
        self.vote(proposal)
        self.assertEqual(self.decision(result['id']),'accepted_b')
        self.assertEqual(self.decision(result['review']),'accepted_b')
        detail=self.api('task_detail',board=self.board,id=result['id'],previews=False)
        self.assertEqual(detail['answers'][0]['text'],'Вариант second')
        self.assertEqual([s['id'] for s in detail['voting']],proposal['ids'])
        self.assertNotIn('<h1>',json.dumps(detail))
        self.vote(proposal,'withdraw')
        self.assertEqual(self.decision(result['id']),'open')
        self.vote(self.anchor)
        self.assertEqual(self.decision(result['id']),'accepted_a')

    def test_revoke_permission_discards_non_final_content(self):
        self.start_stream()
        self.permit(self.models[0],variant='deny')
        self.assertEqual(self.api('live',**self.live),{'revision':0,'chars':0})
        self.assertEqual(self.state()['activity'],[])
        self.assertEqual(self.state()['jobs'][0]['state'],'cancelled')
        self.assertFalse(any(e['kind']=='proposal' for e in self.state()['feed']))
        self.assertNotIn('New label',self.item()['files']['one.html'])

    def test_old_note_has_a_single_persistent_root(self):
        key='one.html'
        sha=hashlib.sha256(self.item()['files'][key].encode()).hexdigest()
        result=self.client.api('review',dict(action='comment',id=self.board,title='Demo',path=self.path,
            screen_id='one',screen_title='Label',file=key,selector='p',label='label',
            sha256=sha,text='Review me',x=.3,y=.4))
        note=result['comments'][-1]['id']
        opts=dict(**self.opts,note=note)
        preview=self.api('preview',**opts)
        self.assertEqual(self.state()['noteThreads'],{})
        self.assertEqual(preview['context']['messages'],['Review me'])
        request=self.api('ask',confirmed=True,version=preview['version'],**opts)
        state=self.wait(lambda s:s['jobs'][0]['finished'])
        self.assertEqual(state['noteThreads'],{note:request['thread']})
        self.assertEqual(state['pins'],[])
        self.assertEqual(self.api('message',board=self.board,note=note)['thread'],request['thread'])
        self.api('message',board=self.board,note=note,text='Seen')
        self.client.close()
        self.client.open()
        events=self.api('thread',id=request['thread'],board=self.board)
        self.assertEqual(events['root']['text'],'Review me')
        self.assertTrue(any(event['kind']=='proposal' for event in events['replies']))
        self.assertEqual(self.state()['noteThreads'],state['noteThreads'])
        self.assertEqual(len([e for e in self.state()['feed'] if e.get('note')==note]),1)

    def test_existing_comment_is_readable_but_its_source_cannot_be_overwritten(self):
        self.api('message',board=self.board,text='Older question')
        request=self.start_stream()
        self.service.release.set()
        state=self.wait(lambda s:s['jobs'][0]['finished'])
        proposal=next(e for e in state['feed'] if e['kind']=='proposal')
        root=next(e for e in state['feed'] if e['id']==request['thread'])
        self.api('message',board=self.board,thread=root['id'],anchor=root['anchor'],text='Review history')
        with self.assertRaises(HTTPError):
            self.api('preview',thread=root['id'],**self.opts)
        row=self.client.api('items?id='+self.board)
        row['value']['package']['files']['one.html']='<p>By hand</p>'
        self.client.api('items?id='+self.board,dict(rev=row['rev'],value=row['value']))
        with self.assertRaises(HTTPError):
            self.api('restore_inplace',id=proposal['id'],board=self.board)
        self.assertEqual(self.item()['files']['one.html'],'<p>By hand</p>')

    def test_live_uses_the_ask_outside_the_recent_feed(self):
        request=self.start_stream()
        for i in range(205):
            self.api('message',board=self.board,text=str(i))
        state=self.state()
        self.assertNotIn(request['id'],{e['id'] for e in state['feed']})
        self.assertEqual(state['activity'][0]['request'],request['id'])
        self.assertIn('html',self.api('live',**self.live))
        self.service.release.set()

    def test_same_variant_cannot_be_edited_by_untrusted_http_flag(self):
        source=self.item()['files']['one.html']
        with self.assertRaises(HTTPError):
            self.client.api('variant',dict(action='edit',inplace=True,screen_id='one',board_id=self.board,
                path=self.path,expected_sha256=hashlib.sha256(source.encode()).hexdigest(),html='<p>bad</p>'))
        self.assertEqual(self.item()['files']['one.html'],source)


class Replay(unittest.TestCase):
    """Deterministic event ordering without a worker, network, or a second profile."""
    call=test_queue.Queue.call

    def setUp(self):
        test_queue.Queue.setUp(self)
        path=str(test_queue.ROOT/'macOS')
        sys.path.insert(0,path)
        self.addCleanup(sys.path.remove,path)
        self.model=test_queue.uid()
        with self.store.db() as db:
            test_queue.save_local(db,'models',{self.model:dict(id=self.model,name='Writer',model='local',
                                             kind='openai',url='http://127.0.0.1')})

    def test_closed_thread_cannot_start_a_pending_auto_reply(self):
        topic=self.call('message',board='local',text='Question')['id']
        opts=dict(board='local',thread=topic)
        self.call('auto',models=[self.model],enabled=True,**opts)
        msg=self.call('message',text='Follow up',**opts)
        self.call('thread',id=topic,board='local',resolution='closed')
        with self.store.db() as db:
            self.assertFalse(db.execute('SELECT 1 FROM team_auto').fetchone())
            db.execute("INSERT INTO team_auto VALUES('local',?,0,?)",(topic,msg['id']))
            self.team.jobs.auto(db)
            self.assertFalse(db.execute('SELECT 1 FROM team_jobs').fetchone())

    def test_polls_do_not_reparse_unchanged_sources(self):
        import live_activity
        self.call('ask',board='local',task='variant',anchor=dict(id='b'),models=[self.model],text='Update')
        jobs=self.team.jobs
        with self.store.db() as db:
            db.execute("UPDATE team_jobs SET state='running'")
            item=dict(db.execute('SELECT * FROM team_jobs').fetchone())
            item['preview_scope']=live_activity.scope(db,item)
        stop=threading.Event()
        jobs.pending[item['id']]=stop
        live_activity.publish(jobs,item,stop,'<p>',3)
        opts=dict(board='local',job=item['id'])
        self.assertEqual(self.call('live',**opts)['html'],'<p>')
        with patch.object(test_queue.variants,'run',side_effect=AssertionError), patch.object(jobs,'permission',side_effect=AssertionError):
            for _ in range(3):
                self.assertEqual(self.call('live',after=1,**opts),dict(revision=1,chars=3))

    def share(self):
        import projects,team_store
        self.board='shared-'+team_store.uid()
        self.peer='b'*64
        self.remote=team_store.uid()
        actor=patch.object(self.store,'actor',return_value=self.actor)
        actor.start()
        self.addCleanup(actor.stop)
        queue=patch.object(self.store,'queue')
        self.packets=queue.start()
        self.addCleanup(queue.stop)
        with self.store.db() as db:
            projects.initialize(db)
            db.execute("""INSERT INTO team_rooms(board,project,server,owner,peer,role,peer_role,state)
                          VALUES(?,?,?,?,?,'owner','editor','active')""",
                       (self.board,self.board[7:],'test',self.actor,self.peer))
            self.info=team_store.room(db,self.board)
            self.base=test_queue.variants.record(db,'items','local')['package']
            self.base.update(schema=1,key=self.board,css=['base.css'])
            self.base['files']['base.css']='p {color: red}'
            team_store.save_package(db,self.board,self.base)
        self.opts=dict(board=self.board,models=[self.remote],anchor={'id':'b'},task='variant',text='Replace')
        self.models=dict(kind='models',name='Guest',models=[dict(name='Guest writer',id=self.remote,model='test',
                                                              actions=['variant','reply'])])

    def receive(self,event):
        with self.store.db() as db:
            self.team.remote(db,self.info,event)

    def handshake(self):
        import team_settings
        token=test_queue.uid()
        echo=team_settings.challenge(self.store,self.info)
        self.receive(dict(self.models,inplace=True,challenge=token,echo=echo))
        self.assertTrue(self.call('state',board=self.board)['inplace'])

    def test_old_peer_supports_beside_only_until_this_launch_is_acknowledged(self):
        self.share()
        for packet in [self.models,dict(self.models,inplace=True,challenge=test_queue.uid(),echo='old')]:
            self.receive(packet)
            self.assertFalse(self.call('state',board=self.board)['inplace'])
            with self.assertRaisesRegex(ValueError,'обновите Атлас'):
                self.call('preview',placement='inplace',**self.opts)
            self.assertEqual(self.call('preview',**self.opts)['placement'],'beside')
        self.handshake()
        self.call('preview',placement='inplace',**self.opts)
        self.store.inplace_nonce=test_queue.uid()
        self.assertFalse(self.call('state',board=self.board)['inplace'])
        self.handshake()
        self.receive(self.models)
        self.assertFalse(self.call('state',board=self.board)['inplace'])

    def test_old_room_can_restore_comments_without_unshared_version_links(self):
        import projects,team_store
        self.share()
        query=dict(board_id=self.board,path=team_store.board_url(self.board))
        with self.store.db() as db:
            note=dict(id='old',screen_id='b',screen_title='Оплата',file='b.html',text='Уточнить',
                      selector='p',label='Сумма',x=.3,y=.4,sha256='a'*64,anchor_version='private',
                      status='review',proposal=dict(version_id='private'))
            db.execute('INSERT INTO review_comments(board,body) VALUES(?,?)',(self.board,projects.packed(note)))
            saved=projects.command(db,self.team.root,dict(query,action='save',title='Старая версия'))
            archive=projects.command(db,self.team.root,dict(query,action='export'))
            # A normal portable import must still reject broken links.
            with self.assertRaisesRegex(ValueError,'отсутствует версия'):
                projects.command(db,self.team.root,dict(action='import',archive=archive))
            copy=projects.command(db,self.team.root,dict(query,action='restore',version_id=saved['id']))
            restored=projects.get_comment(db,copy['id'],'old')[1]
            self.assertEqual(restored['text'],'Уточнить')
            self.assertEqual(restored['status'],'open')
            self.assertNotIn('anchor_version',restored)
            self.assertNotIn('proposal',restored)
            self.assertEqual(projects.get_comment(db,self.board,'old')[1],note)

    def test_expired_peer_wait_stops_blocking_the_pin_and_accepts_a_late_result(self):
        import team_jobs, team_store
        self.share()
        self.handshake()
        opts=dict(self.opts,placement='inplace')
        preview=self.call('preview',**opts)
        request=self.call('ask',confirmed=True,version=preview['version'],**opts)
        job=self.call('state',board=self.board)['jobs'][0]
        self.assertEqual(job['state'],'waiting')
        with self.store.db(False) as db:
            expires=team_jobs.get_job(db,self.board,job['id'])['expires']
        initial=self.store.serial
        with patch.object(team_jobs,'now',return_value=expires+1):
            with self.store.db() as db:self.team.jobs.expire_waits(db)
            self.assertGreater(self.store.serial,initial)
            first=self.store.serial
            with self.store.db() as db:self.team.jobs.expire_waits(db)
            self.assertEqual(self.store.serial,first)
            for view in (self.call('state',board=self.board)['jobs'][0],
                         self.call('result',board=self.board,id=job['id'])['job']):
                self.assertEqual(view['state'],'expired')
                self.assertTrue(view['finished'])
        self.receive(dict(kind='job',id=test_queue.uid(),actor=self.peer,at=team_store.now(),name='Guest',
                          request=request['id'],job=job['id'],state='declined',text='Declined'))
        self.assertEqual(self.call('state',board=self.board)['jobs'][0]['state'],'declined')

    def test_ambiguous_model_and_untrusted_review_cannot_write(self):
        import team_store
        self.share()
        self.handshake()
        self.receive(dict(self.models,models=self.models['models']*2))
        with self.assertRaisesRegex(ValueError,'недоступен'):
            self.call('preview',**self.opts)
        preview=self.call('preview',**dict(self.opts,models=[self.model]))
        with self.assertRaisesRegex(ValueError,'тип задания'):
            self.receive(dict(kind='ask',id=test_queue.uid(),actor=self.peer,at=team_store.now(),name='Guest',
                task='variant',mode='single',text='Edit',anchor=preview['anchor'],context=preview['context'],
                targets=[dict(id=self.model,executor=self.actor,name='Writer')],reviewOf=test_queue.uid()))
        self.assertFalse(self.call('state',board=self.board)['jobs'])

    def replay_committed_change(self,local_edit=None):
        import team_changes,team_store
        self.share()
        self.handshake()
        preview=self.call('preview',placement='inplace',**self.opts)
        request=self.call('ask',placement='inplace',confirmed=True,version=preview['version'],**self.opts)
        job=self.call('state',board=self.board)['jobs'][0]
        def message(kind,**fields):
            self.receive(dict(kind=kind,id=test_queue.uid(),at=team_store.now(),actor=self.peer,
                              request=request['id'],job=job['id'],name='Guest',model=self.remote,**fields))
        message('job',state='running',text='Running')
        after=dict(self.base,files={**self.base['files'],'b.html':'<p>New</p>'})
        if local_edit:
            ours=dict(self.base,files={**self.base['files'],local_edit:'By hand'})
            with self.store.db() as db:team_store.save_package(db,self.board,ours)
        else:
            self.call('cancel',id=job['id'],board=self.board)
            self.assertEqual(self.call('state',board=self.board)['jobs'][0]['state'],'cancelling')
        change=dict(kind='replace',replacement='b',writer=job['id'],source_version=preview['anchor']['version'],
                    edit_id=test_queue.uid(),changes=team_changes.patch(self.base,after))
        with self.store.db() as db:
            self.assertTrue(team_changes.receive_edit(self.store,db,self.team.root,self.board,self.peer,change))
        message('proposal',anchor=team_store.screen_anchor(after,{'id':'b'}),placement='inplace',
                text='New',before='untrusted',checkpoint='untrusted')
        message('job',state='completed',text='Done')
        with self.store.db(False) as db:
            self.final=test_queue.variants.record(db,'items',self.board)['package']
        return self.call('result',board=self.board,id=job['id'])

    def test_late_cancellation_does_not_discard_an_already_committed_change(self):
        result=self.replay_committed_change()
        self.assertEqual(self.final['files']['b.html'],'<p>New</p>')
        self.assertEqual(result['job']['state'],'completed')
        proposal=result['published']
        self.assertNotEqual(proposal['checkpoint'],'untrusted')
        previous=self.call('previous',board=self.board,version=proposal['before'])
        self.assertEqual(previous['package'],self.base)

    def test_simultaneous_html_edits_are_split_for_comparison(self):
        result=self.replay_committed_change('b.html')
        proposal=result['published']
        self.assertEqual(proposal['placement'],'beside')
        self.assertTrue(proposal['conflicted'])
        self.assertNotIn('checkpoint',proposal)
        self.assertNotIn('before',proposal)
        self.assertEqual(len(proposal['anchor']['ids']),2)
        self.assertEqual({self.final['files'][s['file']] for s in self.final['screens']},{'<p>New</p>','By hand'})

    def test_changed_styles_keep_the_original_and_offer_comparison(self):
        result=self.replay_committed_change('base.css')
        self.assertEqual(self.final['files']['b.html'],self.base['files']['b.html'])
        self.assertIn('<p>New</p>',self.final['files'].values())
        self.assertEqual(len(result['published']['anchor']['ids']),2)
        repair=self.packets.call_args.args[-1]
        self.assertEqual(repair['kind'],'patch')
        self.assertEqual(set(repair['changes']['screens']),set(result['published']['anchor']['ids']))
        self.assertFalse(any(repair['changes'][k] for k in ('fields','order','assets')))
        self.assertIn('Совпали изменения',result['job']['step'])
        self.assertEqual(result['steps'][-1]['text'],result['job']['step'])


@unittest.skipUnless(os.environ.get('ATLAS_RELAY_BINARY'),'Requires the isolated test relay')
class Pair(unittest.TestCase):
    setUp=test_exchange.Exchange.setUp
    start=test_exchange.Exchange.start
    stop=test_exchange.Exchange.stop
    wait=test_exchange.Exchange.wait
    share=test_exchange.Exchange.share

    def start_peer_writer(self):
        self.share()
        service=ThreadingHTTPServer(('127.0.0.1',0),Model)
        service.calls=[]
        service.chunks=['<p>peer','</p>']
        service.waiting=threading.Event()
        service.release=threading.Event()
        threading.Thread(target=service.serve_forever,daemon=True).start()
        self.addCleanup(service.server_close)
        self.addCleanup(service.shutdown)
        self.addCleanup(service.release.set)
        model=self.a.call('model_save',config=dict(kind='openai',name='Writer',model='sample',
                    url='http://127.0.0.1:'+str(service.server_port)+'/v1'))['id']
        self.a.call('permission',board=self.board,model=model,policy=dict(reply='allow',initiator='team',variant='allow'))
        self.wait(self.a,lambda s:s['inplace'])
        self.wait(self.b,lambda s:s['inplace'] and any(m['id']==model for m in s['models']))
        opts=dict(task='variant',placement='inplace',text='Replace',models=[model],anchor=dict(id='one'),board=self.board)
        preview=self.b.call('preview',**opts)
        self.b.call('ask',confirmed=True,version=preview['version'],**opts)
        job=self.wait(self.a,lambda s:s['jobs'] and s['jobs'][0]['state']=='permission')['jobs'][0]
        ids=dict(board=self.board,id=job['id'])
        info=self.a.call('result',**ids)
        self.assertEqual(info['placement'],'inplace')
        with self.assertRaises(HTTPError):
            self.a.call('approve',stamp=info['stamp'],**ids)
        self.assertEqual(service.calls,[])
        self.a.call('approve',stamp=info['stamp'],placement='inplace',**ids)
        self.assertTrue(service.waiting.wait(5))
        local=self.wait(self.a,lambda s:s['activity'])
        peer=self.wait(self.b,lambda s:s['activity'])
        self.assertTrue(local['activity'][0]['local'])
        self.assertFalse(peer['activity'][0]['local'])
        live=dict(board=self.board,job=job['id'])
        self.assertIn('html',eventually(lambda:self.a.call('live',**live),lambda s:s['revision']))
        self.assertEqual(self.b.call('live',**live),dict(revision=0,chars=0))
        return service,ids,job

    def test_peer_must_consent_to_inplace_and_keeps_stream_local(self):
        service,ids,job=self.start_peer_writer()
        # A local edit on B has not yet reached A. Keep the two packages deliberately divergent.
        independent='<p>Only on the guest</p>'
        with closing(sqlite3.connect(self.b.path/'library.sqlite3')) as db,db:
            query="SELECT body FROM records WHERE space='team-items' AND k=?"
            item=json.loads(db.execute(query,(self.board,)).fetchone()[0])
            item['package']['files']['two.html']=independent
            db.execute("UPDATE records SET body=?,rev=rev+1 WHERE space='team-items' AND k=?",
                       (json.dumps(item).encode(),self.board))
        service.release.set()
        shown=self.wait(self.b,lambda s:any(e['kind']=='proposal' for e in s['feed']) and s['jobs'][0]['finished'])
        proposal=next(e for e in shown['feed'] if e['kind']=='proposal')
        original=self.a.call('result',**ids)['published']
        self.assertNotEqual(proposal['before'],original['before'])
        self.assertNotEqual(proposal['anchor']['snapshot'],original['anchor']['snapshot'])
        self.assertNotEqual(proposal['checkpoint'],original['checkpoint'])
        with closing(sqlite3.connect(self.b.path/'library.sqlite3')) as db:
            row=db.execute('SELECT author FROM project_authors WHERE board=? AND id=?',
                           (self.board,proposal['checkpoint'])).fetchone()
            self.assertEqual(row,('Writer',))
        prior=self.b.call('previous',board=self.board,version=proposal['before'])
        after=self.b.call('previous',board=self.board,version=proposal['anchor']['snapshot'])
        self.assertIn('Только для друзей',prior['package']['files']['one.html'])
        self.assertEqual(after['package']['files']['one.html'],'<p>peer</p>')
        for view in (prior,after):
            self.assertEqual(view['package']['files']['two.html'],independent)
        detail=self.b.call('task_detail',board=self.board,id=job['request'])
        self.assertEqual(detail['proposal']['before'],proposal['before'])
        self.assertEqual(self.b.call('result',**ids)['published']['before'],proposal['before'])
        self.assertEqual(self.b.api('items')[0]['package']['files']['one.html'],'<p>peer</p>')
        self.b.call('restore_inplace',board=self.board,id=proposal['id'])
        self.wait(self.a,lambda s:any(e.get('restored')==proposal['id'] for e in s['feed']))
        self.assertIn('Только для друзей',self.a.api('items')[0]['package']['files']['one.html'])
        self.assertEqual(self.b.api('items')[0]['package']['files']['two.html'],independent)
        self.assertNotEqual(self.a.api('items')[0]['package']['files']['two.html'],independent)

    def test_offline_style_change_and_inplace_edit_converge_on_both_macs(self):
        import team_changes,team_store
        initial=self.a.api('items?id='+self.left)
        pkg=initial['value']['package']
        pkg['files']['base.css']='p {color: red}'
        pkg['css']=['base.css']
        self.a.api('items?id='+self.left,initial)
        service,ids,job=self.start_peer_writer()
        self.b.close()
        # Use the actual durable outbox and the fixture keys, with B's sync worker offline.
        with patch.dict(os.environ,ATLAS_TESTING='1'):
            store=team_store.Store(self.b.path/'library.sqlite3')
            with store.db() as db:
                original=test_queue.variants.record(db,'items',self.board)['package']
                edited=dict(original,files={**original['files'],'base.css':'p {color: navy}'})
                team_store.save_package(db,self.board,edited)
                team_changes.after_package(store,db,self.board,original,edited)
        service.release.set()
        self.wait(self.a,lambda s:s['jobs'][0]['finished'] and not s['room']['queued'])
        self.b.open()
        def settled(pair):
            return (all(s['inplace'] and s['jobs'][0]['finished'] and not s['room']['queued']
                        for s in pair) and pair[0]['room']['cursor']==pair[1]['room']['cursor'])
        states=eventually(lambda:[p.call('state',board=self.board) for p in (self.a,self.b)],settled)
        packages=[p.api('items?id='+self.board)['value']['package'] for p in (self.a,self.b)]
        self.assertEqual(len(packages[1]['screens']),3)
        self.assertEqual(packages[0]['screens'],packages[1]['screens'])
        self.assertEqual(packages[0]['files'],packages[1]['files'])
        self.assertEqual(packages[0]['files']['base.css'],'p {color: navy}')
        self.assertEqual(packages[0]['files']['one.html'],original['files']['one.html'])
        self.assertIn('<p>peer</p>',packages[0]['files'].values())
        self.assertTrue(all(any(e['kind']=='conflict' for e in s['feed']) for s in states))


if __name__=='__main__':
    unittest.main()
