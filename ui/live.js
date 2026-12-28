'use strict';

window.createAtlasLive=function(ui,{options,tool,editable,drawVotes,refreshBallots}){
  const {button,raw,current}=ui,{icon}=window.atlasScope,t=window.atlasLanguage.t;
  const layer=el('div','live-layer'),connector=svg('svg'),path=svg('path');
  connector.setAttribute('aria-hidden','true');connector.append(path);
  layer.append(connector);stage.append(layer);
  for(const name of ['pointerdown','click','wheel','gesturestart','gesturechange']){
    layer.addEventListener(name,e=>e.stopPropagation());
  }
  let state,card,canvas=false,paintID;
  const thread=()=>card?.id||'';
  const api=(action,body={})=>ui.call(action,{board:current(),...body});
  const activity=window.createCanvasActivity(ui,{layer,options,tool,open,thread,previewChange,followChange:()=>card&&jobs(card)});
  const resize=new ResizeObserver(layout);
  const moves=new MutationObserver(layout);
  const action=(title,fn)=>button(title,fn,'live-action');
  function layout(){
    if(!card||paintID||!canvas||document.hidden)return;
    paintID=requestAnimationFrame(()=>{
      paintID=0;
      if(!card)return;
      const a=card.anchor,s=records.get(a.id);
      path.removeAttribute('d');
      if(!a.point||s?.page!==activePage||!s?.area?.isConnected||card.screens.length||activity.hasPreview()||card.historical)return;
      const r=stage.getBoundingClientRect(),box=s.area.getBoundingClientRect();
      const p=card.panel.getBoundingClientRect();
      const x=box.left+a.point.x*box.width,y=box.top+a.point.y*box.height;
      if(x<r.left||x>r.right||y<r.top||y>r.bottom||x>=p.left&&y>=p.top&&y<=p.bottom)return;
      const right=x<p.left,endX=right?p.left:Math.min(p.right-24,Math.max(p.left+24,x));
      const endY=right?Math.max(p.top+36,Math.min(p.bottom-24,y)):(y<p.top?p.top:p.bottom);
      const mid=(endX+x)/2-r.left;
      path.setAttribute('d',['M',x-r.left,y-r.top,'C',mid,y-r.top,mid,endY-r.top,endX-r.left,endY-r.top].join(' '));
      if(cameraFlight)layout();
    });
  }
  function previewChange(active){
    layer.classList.toggle('has-preview',activity.hasPreview());
    if(active&&card&&!card.moved)makeRoom();
    if(!activity.hasPreview()){
      if(card&&!card.screens.length&&restoreCamera(card))makeRoom();
      const release=()=>{if(!activity.hasPreview())window.atlasCanvas.previewTarget('');};
      if(cameraFlight)cameraFlight.finished.then(release,release);
      else release();
    }
    layout();
  }
  function canvasWidth(){
    const total=stage.clientWidth;
    if(!card||!canvas||playerId||total<720)return total;
    const reserve=card.panel.offsetWidth+44+(activity.hasPreview()?layer.querySelector('.live-preview').offsetWidth+20:0);
    return total-reserve>=230?total-reserve:total;
  }
  function makeRoom(pair){
    if(!card||!canvas||playerId||stage.clientWidth<720)return;
    const items=(pair||[card.anchor.id]).map(id=>records.get(id)).filter(s=>s&&s.page===activePage);
    if(!items.length)return;
    const space=canvasWidth();
    if(space===stage.clientWidth)return;
    const left=Math.min(...items.map(s=>s.x)),right=Math.max(...items.map(s=>s.x+s.w));
    const top=Math.min(...items.map(s=>s.y)),bottom=Math.max(...items.map(s=>s.y+s.h));
    if(!pair&&!activity.hasPreview()&&left*camera.k+camera.x>=16&&right*camera.k+camera.x<space&&top*camera.k+camera.y>=6&&bottom*camera.k+camera.y<stage.clientHeight-64)return;
    const draft=activity.hasPreview()?layer.querySelector('.live-render'):null;
    const match=draft&&items.length===1?Math.min(draft.clientWidth/items[0].w,draft.clientHeight/(items[0].h-HEAD)):1.6;
    const k=Math.max(.00005,Math.min(1.6,match,(space-30)/(right-left),(stage.clientHeight-98)/(bottom-top)));
    if(draft)window.atlasCanvas.previewTarget(items[0].id);
    if(!card.framed)card.view={...camera};
    camera={k,x:(space-(right-left)*k)/2-left*k,y:(stage.clientHeight-58-(bottom-top)*k)/2-top*k};
    card.framed={...camera,page:activePage};
    paint(true);layout();
  }
  function restoreCamera(c){
    const view=c.framed;
    if(!view||c.moved||view.page!==activePage||view.k!==camera.k||view.x!==camera.x||view.y!==camera.y)return false;
    camera=c.view;c.framed=null;paint(canvas);return true;
  }
  function takeControl(){
    if(!card)return;
    card.moved=true;window.atlasCanvas.previewTarget('');
  }
  for(const event of ['pointerdown','wheel','gesturestart']){
    stage.addEventListener(event,e=>{if(!layer.contains(e.target))takeControl();},{passive:true});
  }
  addEventListener('atlas-selection',()=>{
    if(card&&activeId&&activeId!==card.anchor.id&&activity.hasPreview())takeControl();
  });
  function close(focus=false){
    if(!card)return;
    const old=card;
    old.picker?.destroy();
    clearPair();old.panel.remove();old.marker?.remove();
    moves.disconnect();resize.disconnect();path.removeAttribute('d');
    layer.classList.remove('has-thread');
    card=null;
    restoreCamera(old);
    activity.reset();activity.sync();
    if(focus)(old.origin?.isConnected?old.origin:byId('discussionPin')).focus({preventScroll:true});
  }
  function mode(value){
    canvas=value;
    if(!canvas){opening++;close();}
    activity.mode(value);
  }
  function composer(c){
    const form=el('form','live-composer'),body=el('div','live-compose');
    const input=el('textarea'),controls=el('div','live-actions'),bottom=el('div','live-actions');
    const error=el('small','live-error');
    error.setAttribute('role','alert');error.hidden=true;
    input.rows=2;input.maxLength=16000;
    input.setAttribute('aria-label','Комментарий к метке');
    input.placeholder='Ответить или позвать @помощника…';
    const mention=button('@',()=>c.picker.open(),'live-mention');
    mention.setAttribute('aria-label','Упомянуть участника');
    const ask=action('Спросить ИИ',()=>askNow());
    ask.prepend(icon('sparkles'));
    const placement=el('select','live-placement');
    placement.setAttribute('aria-label','Действие помощника');
    for(const [key,name] of [['beside','Вариант рядом'],['inplace','Изменить на месте'],['reply','Только ответ']]){
      if(key!=='inplace'||current()!=='board:atlas-desktop-workspace'){
        const option=new Option(name,key);
        option.disabled=key==='inplace'&&!state.inplace;
        placement.add(option);
      }
    }
    const send=el('button','live-submit');send.type='submit';
    const advice=el('small','live-info','Сохраним версию для отката перед правкой.');
    advice.hidden=true;
    placement.onchange=()=>{advice.hidden=placement.value!=='inplace';};
    controls.append(mention,ask,el('small','live-key','↵'));
    body.append(input,controls);bottom.append(placement,send);
    form.append(body,advice,error,bottom);c.panel.append(form);
    c.picker=ui.bindMentions(input);c.form=form;c.input=input;c.placement=placement;
    const draftKey=()=>'atlas-pin-draft:'+JSON.stringify([current(),c.id||c.note?.id||[c.anchor.id,c.anchor.selector,c.anchor.version]]);
    let key=draftKey();
    c.bind=id=>{
      if(!id||c.id===id)return;
      c.id=id;
      try{sessionStorage.removeItem(key);}catch{}
      key=draftKey();refresh();
    };
    try{input.value=sessionStorage.getItem(key)||'';}catch{}
    function refresh(){
      input.style.height='auto';
      input.style.height=Math.min(122,Math.max(46,input.scrollHeight))+'px';
      const pick=c.picker.read();
      send.textContent=pick.targets.length>1?'Запустить двоих':pick.targets.length||pick.ambiguous?'Проверить запрос':c.id||c.note?'Ответить':'Оставить метку';
      send.disabled=!input.value.trim();
      error.hidden=true;
      try{
        if(input.value)sessionStorage.setItem(key,input.value);
        else sessionStorage.removeItem(key);
      }catch{error.textContent='Черновик доступен до закрытия окна.';error.hidden=false;}
    }
    input.oninput=refresh;
    input.onkeydown=e=>{
      if(!e.defaultPrevented&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
        e.preventDefault();form.requestSubmit();
      }
    };
    async function submitted(result,original){
      if(card!==c){
        try{if(sessionStorage.getItem(key)===original)sessionStorage.removeItem(key);}catch{}
        return;
      }
      if(original===input.value)input.value='';
      c.bind(result.thread||c.id||result.id);
      refresh();
      c.marker?.remove();c.marker=null;
      await read(c);
      if(card===c){activity.sync();input.focus({preventScroll:true});}
    }
    function askNow(model){
      const pick=c.picker.read(),original=input.value;
      const targets=model?[model]:pick.targets;
      const text=pick.text||(!original.trim()?(c.note?.text||c.first?.text||''):'');
      return ui.ask({...pick,targets,model:targets.length===1?targets[0]:undefined,text,
        anchor:c.anchor,thread:c.id,placement:placement.value,root:!c.id&&!c.note,
        note:!c.id?c.note?.id:undefined,onSent:result=>submitted(result,original)});
    }
    c.ask=askNow;
    form.onsubmit=async e=>{
      e.preventDefault();
      const original=input.value;
      if(c.sending||!original.trim()||!editable())return;
      const pick=c.picker.read();
      if(pick.targets.length||pick.ambiguous)return askNow();
      c.sending=true;send.disabled=true;
      try{
        const result=await api('message',{text:original,thread:c.id,anchor:c.anchor,note:!c.id?c.note?.id:undefined});
        await submitted(result,original);
        await ui.updateBoard();
      }catch(err){error.textContent=err.message;error.hidden=false;}
      finally{c.sending=false;send.disabled=!input.value.trim();}
    };
    refresh();
  }
  function message(item){
    if(item.resolution)return el('small','live-status',item.resolution==='closed'?'Обсуждение завершено':'Обсуждение возобновлено');
    const bot=['answer','proposal','summary','agree','consensus'].includes(item.kind);
    const mine=item.actor===state.actor;
    const name=bot?(item.label||t('Атлас')):mine?t('Вы'):item.name==='Этот Mac'?t('Коллега'):item.name;
    const row=el('article','live-message'),body=el('div'),line=el('div','live-byline');
    row.dataset.event=item.id;
    const kind=bot?activity.color(item.model):mine?'me':'peer';
    line.append(raw(name,'strong',kind),window.atlasLanguage.date(item.at,'clock'));body.append(line);
    if(item.kind==='ask'&&!item.isRoot){
      const task=action('Открыть задачу',()=>ui.openRequest(current(),item.id));
      line.append(task);
    }
    if(item.kind==='consensus')body.append(el('strong','live-success','Обе модели согласны'));
    if(item.kind==='proposal'){
      body.append(el('p','',item.conflicted?'Совпали изменения. Сравните сохранённые версии.':
        item.placement==='inplace'?'Экран обновлён':'Вариант готов'));
      if(item.anchor?.ids?.length===2&&card.replies.some(r=>r.id!==item.id&&r.kind==='proposal'&&r.request===item.request)){
        line.append(action('Сравнить',()=>outcome(card,item)));
      }
    }
    else if(item.text){
      const p=raw('','p');
      let offset=0;
      if(!bot&&item.text.includes('@'))card.picker.read(item.text,(start,end,row)=>{
        const kind=row.peer?'peer':row.pair?'both':activity.color(row.id);
        p.append(item.text.slice(offset,start),raw(item.text.slice(start,end),'span','live-tag '+kind));
        offset=end;
      });
      p.append(item.text.slice(offset));body.append(p);
    }
    row.append(activity.badge(mine&&!bot?state.profile.name:name,kind),body);
    return row;
  }
  function clearPair(){
    for(const node of world.querySelectorAll('[data-live-pair]')){
      delete node.dataset.livePair;node.classList.remove('live-approved');
      node.querySelector('.live-letter')?.remove();
    }
  }
  function showPair(c,table){
    let approved='';
    for(const [i,s] of c.screens.entries()){
      const node=records.get(s.id)?.card,r=table.get(s.id);
      if(!node||!r)continue;
      const letter=i?'B':'A';
      const accepted=r.accepted&&(!s.version||s.version===r.version);
      if(accepted)approved=letter;
      node.dataset.livePair=letter;
      node.classList.toggle('live-approved',!!accepted);
      const old=node.querySelector('.live-letter');
      const badge=old||el('span','live-letter');
      badge.textContent=letter+(accepted?' · '+t('Основной'):'');
      if(!old)node.querySelector('.variant-label').after(badge);
    }
    if(!approved){c.expanded='';return;}
    if(c.expanded===approved)return;
    const label=state.rules.accept==='both'?'Принято вдвоём ·':'Утверждено ·';
    const result=el('strong','live-success',t(label)+' '+approved);
    result.prepend(icon('check-check'));
    const controls=[result];
    if(editable()&&!(state.rules.accept==='owner'&&state.room?.role==='editor')){
      controls.push(action('Изменить голос',()=>{
        c.expanded=approved;
        drawVotes(c.vote,c.screens,table);
        c.vote.querySelector('.ws-choice:not(:disabled)')?.focus();
      }));
    }
    c.vote.replaceChildren(...controls);
  }
  function outcome(c,proposal){
    if(proposal?.id===c.proposal?.id)return;
    clearPair();c.expanded='';c.proposal=proposal;
    c.choice.replaceChildren();c.vote.replaceChildren();c.screens=[];c.undo=null;
    c.choice.hidden=c.vote.hidden=true;
    if(!proposal)return;
    const a=proposal.anchor,ids=a.ids;
    if(proposal.placement==='inplace'){
      c.choice.append(ui.inplaceActions(proposal));
      c.undo=c.choice.querySelector('.live-restore');
    }else{
      const view=action('Сравнить варианты',()=>{
        if(!window.atlasCanvas.compare(...ids))tell('Один из вариантов больше недоступен.');
      });
      view.prepend(icon('git-compare-arrows'));c.choice.append(view);
      c.screens=ids.map(id=>({id,title:records.get(id)?.title||id,version:id===a.id?a.version:c.first.anchor.version}));
      if(!c.moved)makeRoom(ids);
    }
    c.choice.hidden=false;
    refreshBallots(true);
  }
  function render(c){
    const list=c.feed,old=list.scrollHeight-Math.max(0,list.scrollTop),follow=old-list.clientHeight<48;
    const nodes=[];
    if(c.more)nodes.push(action('Показать предыдущие',()=>read(c,true)));
    if(c.first)nodes.push(message(c.first));
    for(const reply of c.replies){
      if(!reply.isRoot&&!reply.reviewOf)nodes.push(message(reply));
    }
    list.replaceChildren(...nodes);list.hidden=!nodes.length;
    c.toggle.hidden=!c.id||!editable();
    c.toggle.setAttribute('aria-label',c.closed?'Возобновить обсуждение':'Завершить обсуждение');
    c.toggle.title=c.toggle.getAttribute('aria-label');
    c.toggle.setAttribute('aria-pressed',String(!!c.closed));
    c.jump.hidden=!c.id;
    c.panel.classList.toggle('closed',!!c.closed);
    c.number.textContent=c.closed?'✓':c.note?String(c.index):String(1+(c.id?state.pins.findIndex(p=>p.id===c.id):state.pins.length)||'•');
    c.form.hidden=!editable()||c.closed;
    c.reopen.hidden=!editable()||!c.closed;
    const proposal=c.replies.findLast(r=>r.kind==='proposal'&&r.anchor?.id&&(r.placement==='inplace'||r.anchor.ids?.length===2));
    outcome(c,proposal);
    jobs(c);layout();
    list.scrollTop=follow?list.scrollHeight:list.scrollHeight-old;
  }
  function jobs(c){
    const running=c.id?state.jobs.filter(j=>j.thread===c.id&&!j.finished):[];
    const key=JSON.stringify([running,activity.following()]);
    if(key===c.jobsKey)return;
    c.jobsKey=key;activity.list(c.jobs,running);
    c.toggle.disabled=!!running.length;
    c.panel.classList.toggle('working',!!running.length);
  }
  async function read(c,earlier=false,loaded=null){
    const seq=++c.seq;
    const result=loaded||await api('thread',{id:c.id,before:earlier?c.replies[0]?.seq:undefined});
    if(c!==card||seq!==c.seq)return;
    c.first=result.root;
    c.closed=result.closed;
    if(earlier)c.replies.unshift(...result.replies);
    else if(c.replies.length&&c.replies[0].seq<result.replies[0]?.seq){
      const first=result.replies[0].seq;
      c.replies=c.replies.filter(r=>r.seq<first).concat(result.replies);
    }else c.replies=result.replies;
    c.more=result.more&&(earlier||c.replies.length===result.replies.length);
    c.last=state.feed.at(-1)?.seq||0;
    render(c);
    const seen=c.replies.at(-1)?.seq||c.first.seq;
    if(!document.hidden&&seen>c.seen){
      c.seen=seen;api('read',{thread:c.id,seq:seen}).catch(report);
    }
  }
  async function toggle(c){
    await api('thread',{id:c.id,resolution:c.closed?'open':'closed'});
    if(c!==card)return;
    await read(c);
    if(c.closed)c.reopen.focus();else c.input.focus();
    await ui.updateBoard();
  }
  let opening=0;
  async function open({id='',anchor,note,number,model}){
    if(!canvas||!state||!window.atlasScope.available(state.room||state))return;
    if(id&&id===thread()){
      if(model)card.ask(model);else card.input.focus({preventScroll:true});
      return;
    }
    const turn=++opening,board=current();
    if(note)id=state.noteThreads?.[note.id]||'';
    const result=id?await api('thread',{id}):null;
    if(result)anchor=result.root.anchor;
    else if(note){
      anchor=await api('anchor',{anchor:{id:note.screen_id,label:note.label,selector:note.selector},expected_sha256:note.sha256});
      anchor.point={x:note.x,y:note.y};
    }
    if(!canvas||turn!==opening||board!==current()||!anchor?.id)return;
    close();
    if(ui.drawer())ui.showPanel('');
    const panel=el('section','live-thread');
    panel.setAttribute('aria-label','Обсуждение на холсте');
    const c=card={id,note,index:number,anchor,panel,seq:0,seen:0,origin:document.activeElement,replies:[],screens:[]};
    const head=el('div','live-head'),line=el('div','live-actions');
    c.number=el('span','live-number');
    c.toggle=tool('check','Завершить обсуждение',()=>toggle(c));
    c.jump=tool('messages-square','Открыть в диалогах',()=>ui.navigate(current(),'chat',c.id,null,c.id));
    const dismiss=tool('x','Закрыть обсуждение',()=>close(true));
    line.append(c.number,el('strong','','Обсуждение'),c.jump,c.toggle,dismiss);
    const target=action('',()=>{
      c.moved=false;focusCard(c.anchor.id);makeRoom();
    });
    target.classList.add('live-target');
    const caption=anchor.label||anchor.title||anchor.id;
    target.title=caption;target.append(icon('map-pin'),raw(caption));
    c.old=el('small','live-past','Обсуждение прошлой версии');c.old.hidden=true;
    head.append(line,target,c.old);
    if(note)head.append(action('Исходное замечание',()=>window.atlasReview.openList()));
    c.feed=el('div','live-feed');c.feed.setAttribute('role','log');
    c.jobs=el('div','live-jobs');c.jobs.hidden=true;
    c.choice=el('div','live-actions live-choice');c.choice.hidden=true;
    c.vote=el('div','ws-vote');c.vote.hidden=true;
    c.reopen=action('Возобновить обсуждение',()=>toggle(c));
    layer.classList.add('has-thread');
    panel.append(head,c.feed,c.jobs,c.choice,c.vote,c.reopen);layer.append(panel);
    if(!id&&!note){
      const area=records.get(anchor.id)?.area;
      if(area&&anchor.point){
        c.marker=el('span','ws-point live-pending',String(state.pins.length+1));
        c.marker.style.left=anchor.point.x*100+'%';c.marker.style.top=anchor.point.y*100+'%';area.append(c.marker);
      }
    }
    composer(c);
    if(result)await read(c,false,result);
    else{
      if(note)c.first={...note,kind:'message',name:t('Комментарий'),at:Date.parse(note.created_at),anchor};
      render(c);
    }
    if(c!==card)return;
    activity.sync();refreshBallots(true);
    moves.observe(world,{attributes:true,attributeFilter:['style']});
    resize.observe(stage);resize.observe(panel);
    makeRoom(c.screens.length?c.screens.map(s=>s.id):null);
    if(model)c.ask(model);
    else (c.form.hidden?dismiss:c.input).focus({preventScroll:true});
    layout();
    if(!motionPreference.matches)panel.animate([{opacity:.25,translate:'0 5px'},{opacity:1,translate:'0 0'}],{duration:165,easing:'ease-out'});
  }
  function update(next){
    const changed=state?.board!==next.board;
    state=next;
    if(changed||!window.atlasScope.available(state.room||state))close();
    activity.update(state);
    const c=card;
    if(!c||!canvas)return;
    jobs(c);
    const inplace=c.placement.querySelector('[value=inplace]');
    if(inplace)inplace.disabled=!state.inplace;
    if(!c.id&&c.note)c.bind(state.noteThreads?.[c.note.id]);
    const latest=state.feed.at(-1)?.seq||0;
    if(c.id&&c.last!==latest){
      const last=c.last||0;c.last=latest;
      if(!c.first||last<state.feed[0]?.seq||state.feed.some(e=>e.seq>last&&(e.id===c.id||e.thread===c.id)))read(c).catch(report);
    }
    if(!editable()){c.form.hidden=c.reopen.hidden=c.toggle.hidden=true;}
    layout();
  }
  function ballots(table){
    activity.ballots(table);
    const c=card;
    if(!c)return;
    c.historical=table.get(c.anchor.id)?.version!==c.anchor.version;
    c.old.hidden=!c.historical;
    layout();
    if(c.screens.length){drawVotes(c.vote,c.screens,table);showPair(c,table);}
    if(c.undo){
      const a=c.proposal.anchor;
      c.undo.disabled=!editable()||table.get(a.id)?.version!==a.version;
    }
  }
  document.addEventListener('keydown',e=>{
    if(!card||e.key!=='Escape'||e.defaultPrevented||document.querySelector('dialog[open],.at-suggestions'))return;
    e.preventDefault();close(true);
  },true);
  addEventListener('atlas-language',()=>{
    if(!card)return;
    card.jobsKey='';render(card);refreshBallots(true);
  });
  addEventListener('pagehide',()=>{opening++;close();});
  document.addEventListener('visibilitychange',layout);
  return {open,mode,update,ballots,canvasWidth,screenIds:()=>[...activity.screenIds(),...(card?[card.anchor.id,...card.screens.map(s=>s.id)]:[])]};
};
