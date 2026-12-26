'use strict';
window.createAtlasWorkspace=function(ui){
  const {button,raw,current}=ui;
  const paths={
  "messages-square": "<path d=\"M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z\" /><path d=\"M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1\" />",
  "panel-top": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" /><path d=\"M3 9h18\" />",
  "rows-2": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" /><path d=\"M3 12h18\" />",
  "moon": "<path d=\"M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z\" />",
  "sun": "<circle cx=\"12\" cy=\"12\" r=\"4\" /><path d=\"M12 2v2\" /><path d=\"M12 20v2\" /><path d=\"m4.93 4.93 1.41 1.41\" /><path d=\"m17.66 17.66 1.41 1.41\" /><path d=\"M2 12h2\" /><path d=\"M20 12h2\" /><path d=\"m6.34 17.66-1.41 1.41\" /><path d=\"m19.07 4.93-1.41 1.41\" />",
  "search": "<circle cx=\"11\" cy=\"11\" r=\"8\" /><path d=\"m21 21-4.3-4.3\" />",
  "chevron-down": "<path d=\"m6 9 6 6 6-6\" />",
  "map-pin": "<path d=\"M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0\" /><circle cx=\"12\" cy=\"10\" r=\"3\" />",
  "sparkles": "<path d=\"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z\" /><path d=\"M20 3v4\" /><path d=\"M22 5h-4\" /><path d=\"M4 17v2\" /><path d=\"M5 18H3\" />",
  "maximize-2": "<polyline points=\"15 3 21 3 21 9\" /><polyline points=\"9 21 3 21 3 15\" /><line x1=\"21\" x2=\"14\" y1=\"3\" y2=\"10\" /><line x1=\"3\" x2=\"10\" y1=\"21\" y2=\"14\" />",
  "history": "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\" /><path d=\"M3 3v5h5\" /><path d=\"M12 7v5l4 2\" />",
  "panel-right": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" /><path d=\"M15 3v18\" />",
  "check": "<path d=\"M20 6 9 17l-5-5\" />",
  "x": "<path d=\"M18 6 6 18\" /><path d=\"m6 6 12 12\" />",
  "users": "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\" /><circle cx=\"9\" cy=\"7\" r=\"4\" /><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\" /><path d=\"M16 3.13a4 4 0 0 1 0 7.75\" />",
  "folder-open": "<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\" />",
  "check-check": "<path d=\"M18 6 7 17l-5-5\" /><path d=\"m22 10-7.5 7.5L13 16\" />",
  "message-square": "<path d=\"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z\" />",
  "git-compare-arrows": "<circle cx=\"5\" cy=\"6\" r=\"3\" /><path d=\"M12 6h5a2 2 0 0 1 2 2v7\" /><path d=\"m15 9-3-3 3-3\" /><circle cx=\"19\" cy=\"18\" r=\"3\" /><path d=\"M12 18H7a2 2 0 0 1-2-2V9\" /><path d=\"m9 15 3 3-3 3\" />",
  "plus": "<path d=\"M5 12h14\" /><path d=\"M12 5v14\" />"
};
  function icon(name){
    const node=document.createElementNS(svgNS,'svg');
    node.setAttribute('viewBox','0 0 24 24');node.setAttribute('aria-hidden','true');
    node.classList.add('ws-icon');
    node.innerHTML=paths[name];
    return node;
  }
  function tool(name,label,fn){
    const b=button('',fn,'ws-tool');
    b.title=label;b.setAttribute('aria-label',label);b.append(icon(name));return b;
  }
  const panel=byId('teamPanel'),side=byId('side'),header=document.querySelector('body>header');
  const bar=el('div'),home=byId('libraryHome'),nav=el('nav','ws-nav'),options=el('div','ws-options');
  const rail=el('section','ws-side'),versions=el('section','ws-side'),jobs=el('section');
  bar.id='atlasBar';rail.id='discussionRail';versions.id='discussionVersions';jobs.id='atlasTasks';
  rail.hidden=versions.hidden=jobs.hidden=true;
  panel.before(rail);panel.after(versions,jobs);
  const tasks=window.createAtlasTasks(jobs,{...ui,icon,ballots});
  panel.querySelector('.at-composer .at-actions .at-line').prepend(icon('sparkles'));
  let page='',canvasDrawer='',state,box;
  const modes={chat:'Диалоги',canvas:'Холст',jobs:'Задачи'};
  const modeIcons={chat:'messages-square',canvas:'panel-top',jobs:'rows-2'};
  nav.setAttribute('aria-label','Разделы проекта');
  Object.entries(modes).forEach(([key,label],i)=>{
    const b=button('',()=>mode(key));
    b.id='mode-'+key;b.setAttribute('aria-keyshortcuts',String(i+1));
    b.append(icon(modeIcons[key]),el('span','',label));nav.append(b);
  });
  const num=el('small','ws-number');num.hidden=true;num.setAttribute('aria-hidden','true');
  byIdInNav('jobs').append(num);
  function byIdInNav(name){return nav.querySelector('#mode-'+name);}
  home.setAttribute('aria-label','Библиотека');
  home.replaceChildren(el('i','ws-brand'),el('span','','Атлас'),icon('chevron-down'));
  const theme=el('label','ws-tool ws-theme'),picker=header.querySelector('select[data-atlas-appearance]');
  picker.parentNode.remove();
  window.atlasAppearance.bind(picker);
  theme.title='Тема интерфейса';theme.append(icon('moon'),icon('sun'),picker);
  const profile=byId('teamSettings');
  profile.className='ws-profile';profile.replaceChildren(raw('','span','ws-avatar'),raw(''),icon('chevron-down'));
  const invite=byId('teamInvite');
  invite.replaceChildren(icon('users'),el('span','','Пригласить'));invite.setAttribute('aria-label','Пригласить');
  options.append(byId('teamServer'),theme,invite,profile);
  bar.append(home,nav,options);header.before(bar);
  const tools=stage.querySelector('.controls');
  const pin=tool('map-pin','Оставить метку',()=>window.atlasReview.discussPoint());
  pin.id='discussionPin';pin.setAttribute('aria-pressed','false');
  const ask=button('',()=>ui.ask(),'ws-ask');
  ask.append(icon('sparkles'),el('span','','Спросить ИИ'));ask.setAttribute('aria-label','Спросить ИИ о выделении');
  tools.prepend(pin,el('i','divider'));tools.append(ask);

  function mode(name){
    if(!name)return page;
    if(!Object.hasOwn(modes,name))name='canvas';
    if(page===name)return;
    const canvas=name==='canvas',chat=name==='chat';
    if(page==='canvas'||!page){
      canvasDrawer=ui.drawer();
      if(!canvas){
        stage.style.setProperty('--ws-w',stage.clientWidth+'px');
        stage.style.setProperty('--ws-h',stage.clientHeight+'px');
        window.atlasReview?.cancelPick();
      }
    }
    if(page==='jobs')tasks.hide();
    if(page)window.history.replaceState(null,'','#mode='+name);
    document.body.dataset.discussion='';
    page=name;
    document.body.dataset.mode=name;
    for(const key of Object.keys(modes))byIdInNav(key).setAttribute('aria-pressed',String(key===name));
    side.inert=stage.inert=!canvas;
    rail.hidden=versions.hidden=!chat;jobs.hidden=name!=='jobs';
    ui.showPanel(chat?'chat':canvas?canvasDrawer:'');
    if(name==='jobs')tasks.show();
    if(!canvas)ui.dashboard(false).catch(report);
    if(canvas)schedule();
    selection();
    if(!motionPreference.matches){
      const target=canvas?header:chat?panel:jobs;
      target.animate([{opacity:.55,translate:'0 4px'},{opacity:1,translate:'0 0'}],{duration:165,easing:'cubic-bezier(.2,.8,.2,1)'});
    }
  }
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.repeat||e.altKey||e.shiftKey||playerId||
       e.target.closest('input,textarea,select,[contenteditable=true],dialog')||document.querySelector('dialog[open]'))return;
    if(e.metaKey||e.ctrlKey){
      if(e.key.toLowerCase()==='k'){
        e.preventDefault();mode('chat');search.hidden=false;drawer('rail');search.focus();search.select();
      }
      return;
    }
    if(['1','2','3'].includes(e.key)){
      e.preventDefault();mode(Object.keys(modes)[Number(e.key)-1]);
      byIdInNav(page).focus();
    }
  });
  async function locate(id){
    if(!id)return;
    if(page==='jobs')return tasks.locate(id);
    const a=state?.feed.find(e=>e.id===id)?.anchor;
    if(page==='chat'&&a?.id&&records.has(a.id))selectCard(a.id,false,a.ids.filter(key=>records.has(key)));
    return ui.locate(id);
  }
  function update(next,overview){
    box=overview;state=next;
    tasks.update(state,box);
    if(!state)return;
    const name=state.profile.name==='Этот Mac'?window.atlasLanguage.t('Вы'):state.profile.name;
    profile.firstChild.textContent=Array.from(name||'A')[0].toUpperCase();
    profile.children[1].textContent=name;
    const count=state.jobs.filter(j=>!j.finished).length;
    num.textContent=String(count);num.hidden=!count;
    pin.disabled=ask.disabled=!editable();
    selection();
  }
  const editable=()=>state&&(!state.room||['owner','editor'].includes(state.room.role)&&['active','inviting','invited'].includes(state.room.state));

  let lastScreen,saveRecent;
  function rememberSelection(){
    if(!activeId||!current()||activeId===lastScreen?.screen&&current()===lastScreen.board)return;
    const last={board:current(),screen:activeId,time:Date.now()};
    lastScreen=last;
    try{
      const k='atlas-recent-screens',old=JSON.parse(localStorage.getItem(k)||'[]');
      localStorage.setItem(k,JSON.stringify([last,...old.filter(i=>i.board!==last.board||i.screen!==last.screen)].slice(0,8)));
    }catch{}
    clearTimeout(saveRecent);
    saveRecent=setTimeout(()=>window.atlasHost.api('layouts?id=atlas-library-prefs',{recentScreens:[last]}).catch(report),350);
  }
  const row=(...nodes)=>{const n=el('div','ws-row');n.append(...nodes);return n;};
  const head=(...nodes)=>{const n=row(...nodes);n.classList.add('ws-head');return n;};
  const railTitle=el('h2','','Обсуждения'),search=el('input','ws-search');
  const projects=el('div','ws-list'),people=el('div','ws-people'),filters=el('div','ws-filter');
  const searchToggle=tool('search','Найти обсуждение',()=>{
    search.hidden=!search.hidden;
    if(search.hidden){search.value='';showProjects();}
    else search.focus();
  });
  search.hidden=true;search.type='search';search.placeholder='Поиск по обсуждениям';
  search.setAttribute('aria-label',search.placeholder);
  search.oninput=()=>showProjects();
  search.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();search.value='';search.hidden=true;searchToggle.focus();showProjects();}
  };
  let all=false;
  for(const [key,label] of [[false,'Недавние'],[true,'Все']]){
    const b=button(label,()=>{all=key;showProjects();});filters.append(b);
  }
  const closeRail=tool('x','Закрыть обсуждения',()=>drawer(''));
  const closeVersions=tool('x','Закрыть версии',()=>drawer(''));
  rail.append(head(railTitle,row(searchToggle,closeRail)),search,filters,projects,people);
  const title=raw('','h2'),file=raw('','code'),crumb=raw('','span'),description=el('div','ws-caption');
  description.append(row(icon('folder-open'),crumb,file),title);
  const section=el('div','ws-section');
  const left=tool('messages-square','Обсуждения',()=>drawer('rail'));
  const right=tool('panel-right','Показать версии',()=>drawer('versions'));
  const history=tool('history','История версий',()=>showVersions());
  const canvas=tool('panel-top','Открыть холст',()=>mode('canvas'));
  left.classList.add('ws-small-left');right.classList.add('ws-small-right');
  closeRail.classList.add('ws-small-left');closeVersions.classList.add('ws-small-right');
  section.append(left,description,history,canvas,right);
  panel.prepend(section);
  function drawer(key){
    const from=document.body.dataset.discussion;
    document.body.dataset.discussion=key;
    if(key==='rail')closeRail.focus();
    else if(key==='versions')closeVersions.focus();
    else if(from)(from==='rail'?left:right).focus();
  }
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&document.body.dataset.discussion&&!document.querySelector('dialog[open]')){
      e.preventDefault();drawer('');
    }
  },true);
  function showProjects(){
    if(!state)return;
    const source=new Map((box?.projects||[]).map(x=>[x.board,x.title]));
    source.set(current(),visibleBoardName());
    const list=new Map([[current(),null]]);
    for(const entry of box?.activity||[]){
      if(!['message','ask','consensus','answer','decision','conflict'].includes(entry.kind))continue;
      if(!list.get(entry.board)&&source.has(entry.board))list.set(entry.board,entry);
    }
    const query=search.value.trim().toLowerCase();
    if(all||query)for(const id of source.keys())if(!list.has(id))list.set(id,null);
    [...filters.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===Number(all))));
    const unread=new Set(box?.inbox.map(i=>i.board));
    const links=[];
    for(const [id,entry] of list){
      const name=source.get(id);
      if(query&&!(name+' '+(entry?.title||'')).toLowerCase().includes(query))continue;
      const link=button('',()=>{drawer('');if(id===current())ui.thread('');else return ui.navigate(id,'chat');},'ws-project');
      link.setAttribute('aria-pressed',String(id===current()&&!thread));
      const first=row(icon('message-square'),raw(name,'strong'));
      if(entry)first.append(window.atlasLanguage.date(entry.at,'clock'));
      link.append(first,entry?raw(entry.title,'span'):el('span','',id===current()?'Обсуждение проекта':'Начать обсуждение'));
      if(unread.has(id))link.append(el('small','','Есть новые сообщения'));
      links.push(link);
    }
    if(query){
      for(const entry of box?.activity||[]){
        if(entry.kind!=='message'||!source.has(entry.board)||!entry.title.toLowerCase().includes(query))continue;
        const b=button('',()=>{drawer('');return ui.navigate(entry.board,'chat',entry.id);},'ws-project');
        b.append(row(icon('map-pin'),raw(source.get(entry.board),'strong')),raw(entry.title));links.push(b);
      }
    }
    if(!links.length)links.push(el('p','ws-muted','Ничего не найдено'));
    projects.replaceChildren(...links);
  }
  function showPeople(){
    const room=state.room;
    const nodes=[el('h3','','Участники')];
    const add=(name,remote)=>{
      const b=button('',()=>remote?ui.open('status',{id:current()}):ui.preferences('profile'),'ws-person');
      const label=name&&name!=='Этот Mac'?name:window.atlasLanguage.t(remote?'Коллега':'Вы');
      b.append(raw(Array.from(label)[0].toUpperCase(),'span','ws-avatar'+(remote?' ws-other':'')),raw(label,'strong'));
      if(!remote&&name!=='Этот Mac')b.append(el('small','','вы'));
      if(remote&&room.state==='active'&&room.presence)b.append(el('i','ws-present'));
      nodes.push(b);
    };
    add(state.profile.name,false);
    if(room?.peer||room?.peer_name)add(room.peer_name,true);
    else nodes.push(button('Пригласить коллегу',()=>ui.open('share',{id:current()}),'ws-person ws-link'));
    const helpers=tool('plus','Подключить помощника',()=>ui.preferences('helpers'));
    nodes.push(head(el('h3','','Помощники'),helpers));
    for(const m of state.models){
      const b=button('',()=>ui.ask({model:m.id}),'ws-person');
      b.append(icon('sparkles'),raw(m.name,'strong'),el('small','',m.remote?'На Mac коллеги':'Этот Mac'));
      b.title=m.model;b.disabled=!editable();nodes.push(b);
    }
    if(!state.models.length)nodes.push(button('Подключить помощника',()=>ui.preferences('helpers'),'ws-person ws-link'));
    people.replaceChildren(...nodes);
  }

  let thread='',selected=[],show='both',lastScreens=[],lastPeople='',lastList='';
  const cards=el('div','ws-cards'),split=el('div','ws-filter'),vote=el('div','ws-vote');
  const compare=tool('git-compare-arrows','Сравнить варианты',()=>{
    if(!window.atlasCanvas.compare(...selected))tell('Один из вариантов больше недоступен.');
  });
  const titleRow=head(el('h2','','Версии'),row(split,compare,closeVersions));
  for(const [key,label] of [['both','Обе'],['A','A'],['B','B']]){
    const b=button(label,()=>{show=key;filterCards();});
    b.dataset.key=key;split.append(b);
  }
  versions.append(titleRow,cards,vote);
  const resize=new ResizeObserver(items=>{
    for(const item of items){
      const frame=item.target.firstElementChild;
      if(!frame)continue;
      const scale=item.contentRect.width/Number(frame.width);
      frame.style.transform='scale('+scale+')';
    }
  });
  function filterCards(){
    split.hidden=compare.hidden=selected.length!==2;
    if(split.hidden)show='both';
    for(const b of split.children)b.setAttribute('aria-pressed',String(b.dataset.key===show));
    for(const c of cards.children)c.hidden=show!=='both'&&c.dataset.key!==show;
  }
  function chooseScreen(index){
    const modal=ui.dialog('Выберите экран'),list=el('div','ws-choices'),input=el('input','ws-search');
    input.type='search';input.placeholder='Найти экран';input.setAttribute('aria-label',input.placeholder);
    function populate(){
      const entries=[];
      for(const s of model){
        if(!matchesScreen(s,input.value.toLocaleLowerCase().trim())||s.id===selected[1-index])continue;
        const b=button('',()=>{
          const ids=[...selected];ids[index]=s.id;
          modal.close();selectCard(s.id,true,ids);
        },'at-line');
        b.setAttribute('aria-pressed',String(s.id===selected[index]));
        b.append(raw(s.title,'strong'),raw(s.file,'small'));entries.push(b);
      }
      list.replaceChildren(...(entries.length?entries:[el('p','','Ничего не найдено')]));
    }
    input.oninput=populate;populate();modal.append(input,list);modal.showModal();input.focus();
  }
  function renderScreens(screens){
    resize.disconnect();cards.replaceChildren();
    for(const [index,s] of screens.entries()){
      const letter=index?'B':'A';
      const card=el('div','ws-card'),label=button('',()=>chooseScreen(index),'ws-file');
      label.append(el('b','',letter),raw(s.title),icon('chevron-down'));label.title=s.title;
      const expand=tool('maximize-2','Показать экран',()=>{mode('canvas');window.atlasCanvas.focus(s.id);});
      const media=button('',()=>expand.click(),'ws-preview');
      media.setAttribute('aria-label','Показать экран');media.tabIndex=-1;
      const frame=el('iframe');frame.setAttribute('sandbox','');frame.setAttribute('aria-hidden','true');
      frame.tabIndex=-1;frame.width=s.width;frame.height=s.height;
      frame.srcdoc=source({...s});
      media.style.aspectRatio=s.width+'/'+s.height;
      media.append(frame);resize.observe(media);
      card.append(head(label,expand),media);card.dataset.key=letter;
      cards.append(card);
    }
    if(screens.length===1&&model.length>1)cards.append(button('Добавить для сравнения',()=>chooseScreen(1),'ws-add'));
    if(!screens.length)cards.append(el('p','ws-muted','Добавьте экраны на холст, чтобы сравнить версии.'));
    filterCards();
  }


  let taskVote,taskScreens=[],request=0,stamp='',lastDom;
  function ballots(target,screens){
    taskVote=target;taskScreens=screens;target.classList.add('ws-vote');
    if(state)refreshBallots(true);
  }
  function drawVotes(target,screens,table){
    const focus=target.contains(document.activeElement)?document.activeElement.dataset.choice:null;
    const displayed=data;
    const owner=state.rules.accept==='owner'&&state.room?.role==='editor';
    const rows=screens.map(s=>table.get(s.id));
    const valid=(r,i)=>r&&(!screens[i].version||screens[i].version===r.version);
    const chosen=rows.findIndex((r,i)=>valid(r,i)&&r.accepted);
    const mine=rows.findIndex((r,i)=>valid(r,i)&&r.mine);
    const peer=rows.findIndex((r,i)=>valid(r,i)&&r.peer);
    const rule=owner?'Решает владелец':state.rules.accept==='both'?'Нужны два голоса':'Достаточно одного голоса';
    const status=chosen>=0?'Вариант утверждён':mine>=0&&peer>=0&&mine!==peer?'Голоса разделились':
      mine>=0?'Ждём коллегу':peer>=0?'Ваш ход':rule;
    const heading=el('small','',status);
    if(chosen>=0)heading.className='ws-approved';
    const controls=row();
    for(const [index,s] of screens.entries()){
      const r=rows[index],canChoose=valid(r,index);
      const b=button('',async()=>{
        for(const other of controls.children)other.disabled=true;
        try{
          await saveQueue;
          await window.atlasHost.syncBoard(true);
          if(displayed!==data)throw Error('Экран изменился. Откройте свежий вариант.');
          await ui.call('decision',{board:current(),decision:r.mine?'withdraw':'accept',anchor:{id:s.id},version:r.version,text:''});
          await window.atlasHost.sharedChoices();
          await ui.updateBoard();
        }finally{refreshBallots(true);}
      },'ws-choice');
      b.dataset.choice=s.id;
      b.disabled=!editable()||owner||!canChoose;
      b.setAttribute('aria-pressed',String(!!(canChoose&&r.mine)));
      const label=canChoose?r.mine?'Отозвать голос':'Выбрать вариант':'Редакция изменилась';
      b.title=label;
      const name=s.title||s.id;
      const text=raw(name);
      const line=row(el('b','',index?'B':'A'),text);
      if(canChoose&&(r.accepted||r.mine))line.prepend(icon(r.accepted?'check-check':'check'));
      b.append(line);
      if(!canChoose||r.mine||r.peer)b.append(el('small','',!canChoose?label:r.mine?label:'Голос коллеги'));
      controls.append(b);
    }
    target.hidden=!screens.length;
    target.replaceChildren(head(el('strong','','Ваш голос'),heading),controls);
    if(focus)[...controls.children].find(n=>n.dataset.choice===focus)?.focus({preventScroll:true});
  }
  function drawPins(points,table){
    const active=new Set();
    for(const [i,event] of points.entries()){
      const a=event.anchor,s=records.get(a.id);
      if(!s||table.get(a.id)?.version!==a.version)continue;
      active.add(event.id);
      if([...s.area.querySelectorAll('.ws-point')].some(n=>n.dataset.id===event.id))continue;
      const marker=button(String(i+1),e=>{e.stopPropagation();return ui.showEvent(event.id);},'ws-point');
      marker.dataset.id=event.id;
      marker.title=event.name+' · '+event.text.slice(0,200);
      marker.setAttribute('aria-label','Комментарий '+(i+1)+'. '+marker.title);
      marker.style.left=100*a.point.x+'%';marker.style.top=100*a.point.y+'%';
      marker.onpointerdown=e=>e.stopPropagation();
      s.area.append(marker);
    }
    for(const n of world.querySelectorAll('.ws-point'))if(!active.has(n.dataset.id))n.remove();
  }
  async function refreshBallots(force=false){
    if(!state||!current())return;
    if(taskVote&&!taskVote.isConnected){taskVote=null;taskScreens=[];}
    const points=state.pins;
    const screens=selected.map(id=>records.get(id)).filter(Boolean);
    const ids=[...new Set([...selected,...taskScreens.map(s=>s.id),...points.map(e=>e.anchor.id)])];
    const change=state.feed.findLast(e=>['vote','decision','rules'].includes(e.kind));
    const key=JSON.stringify([current(),ids,points.map(e=>e.id),change?.id,state.rules,state.room?.role,state.room?.state]);
    if(!force&&key===stamp&&lastDom===data)return;
    const run=++request;
    lastDom=data;stamp=key;
    if(!ids.length){vote.hidden=true;drawPins([],new Map());return;}
    const board=current();
    try{
      const table=new Map();
      for(let i=0;i<ids.length;i+=32){
        const result=await ui.call('ballots',{board,ids:ids.slice(i,i+32)});
        if(run!==request||board!==current())return;
        for(const item of result)table.set(item.id,item);
      }
      drawVotes(vote,screens,table);
      if(taskVote)drawVotes(taskVote,taskScreens,table);
      drawPins(points,table);
    }catch(error){
      if(run!==request)return;
      stamp='';vote.hidden=true;
      if(taskVote)taskVote.hidden=true;
      if(board===current()&&points.length)report(error);
    }
  }
  function chooseIds(){
    const s=ui.selection();
    if(s.ids.length===2)return s.ids;
    const recent=state?.feed.findLast(e=>e.anchor?.id&&records.has(e.anchor.id))?.anchor;
    const id=s.id||recent?.id||pageScreens[0]?.id;
    if(!id)return [];
    if(recent?.ids?.length===2&&recent.ids.includes(id)&&recent.ids.every(k=>records.has(k)))return recent.ids;
    const root=family(id);
    const other=root===id?model.find(m=>m.id!==id&&family(m.id)===id)?.id:root;
    if(!records.has(other))return [id];
    return id===root?[id,other]:[other,id];
  }
  function selection(){
    rememberSelection();
    if(!state||!page)return;
    const ids=chooseIds();
    const screens=ids.map(id=>records.get(id)).filter(Boolean);
    const changed=ids.length!==selected.length||ids.some((id,i)=>id!==selected[i]);
    if(changed)show='both';
    selected=ids;
    if(page==='chat'){
      const active=thread?state.feed.find(e=>e.id===thread):null;
      const s=records.get(activeId)||screens[0];
      title.textContent=active?.text||s?.title||visibleBoardName();
      title.title=title.textContent;
      crumb.textContent=visibleBoardName();file.textContent=s?.file||'';file.hidden=!s;
      if(changed||screens.length!==lastScreens.length||screens.some((s,i)=>s!==lastScreens[i])){
        renderScreens(screens);lastScreens=screens;
      }
      const listKey=JSON.stringify([current(),thread,box?.projects,box?.activity[0]?.id,box?.inbox.map(i=>i.id)]);
      if(listKey!==lastList){lastList=listKey;showProjects();}
      const peopleKey=JSON.stringify([state.profile.name,state.models,state.room?.state,state.room?.role,state.room?.peer_name,!!state.room?.presence]);
      if(peopleKey!==lastPeople){lastPeople=peopleKey;showPeople();}
      if(vote.parentNode!==versions)versions.append(vote);
    }else if(page==='canvas'&&vote.parentNode!==panel)panel.append(vote);
    if(changed)vote.hidden=true;
    refreshBallots(changed);
  }
  addEventListener('atlas-language',()=>{
    lastPeople=lastList='';
    if(state)update(state,box);
  });
  addEventListener('atlas-thread',e=>{
    thread=e.detail;
    const a=state?.feed.find(ev=>ev.id===thread)?.anchor;
    if(a?.id&&records.has(a.id))selectCard(a.id,false,a.ids.filter(id=>records.has(id)));
    selection();
  });
  return {mode,update,selection,locate,icon,focusRequest:tasks.focusRequest,pair:id=>selected.length===2&&selected.includes(id)?[...selected]:null};
};
