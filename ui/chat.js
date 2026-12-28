'use strict';
window.createTeamChat=function (root,ui) {
  const {call,button,current,raw,dialog,selectTab,preferences}=ui;
  const panel=byId('teamPanel');
  const board=()=>current();
  const api=(action,body={})=>call(action,{board:board(),...body});
  const stack=(...nodes)=>{const div=el('div','at-vstack');div.append(...nodes);return div;};
  const row=(...nodes)=>{const div=el('div','at-row');div.append(...nodes);return div;};
  const hint=message=>el('p','at-hint',message);
  const pill=(name,fn)=>button(name,fn,'at-line');
  const primary=(name,fn)=>button(name,fn,'at-primary');
  const settings=(tab,thread='')=>preferences(tab,{},thread);
  const scroller=el('div','at-feed'),composer=el('form','at-composer'),locationRow=el('div','at-location');
  const message=el('textarea'),controls=el('div','at-input'),threadBar=el('div','at-threadbar');
  const status=el('div','at-live'),actions=el('div','at-actions');
  const send=primary('↑',()=>composer.requestSubmit());
  const audience=raw('','small','at-audience');
  const editable=()=>!['viewer'].includes(state.room?.role)&&!['revoked','denied'].includes(state.room?.state);
  const anchorInfo=()=>{
    const s=ui.selection();
    return s.id?{id:s.id,ids:s.ids?.length?s.ids:[s.id],label:s.element?.label||s.title,selector:s.element?.selector||''}:null;
  };
  let thread='',tab='chat',cached='',anchor,waiting=false,focusAt='',before=[],state={feed:[],jobs:[],models:[]};
  let viewBoard=board(),lastRead=0,moreBefore=true,detached=false,attached=false,earlierTarget;
  function time(at) {return new Date(at).toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit'});}
  function label(name,input){
    const l=el('label','at-field',name);input.setAttribute('aria-label',name);l.append(input);return l;
  }
  function select(options,value) {
    const input=el('select');
    for(const [key,title] of Object.entries(options))input.add(new Option(title,key,false,key===value));
    return input;
  }
  function fail(node,err){node.hidden=false;node.textContent=err.message||String(err);}
  function warn(){const n=el('p','at-problem');n.hidden=true;n.setAttribute('role','alert');return n;}
  function draftKey(){return 'atlas-draft:'+viewBoard+':'+thread;}
  function storeDraft(){
    try{
      if(message.value||detached||attached)sessionStorage.setItem(draftKey(),JSON.stringify({text:message.value,anchor,detached,attached}));
      else sessionStorage.removeItem(draftKey());
    }catch{tell('Черновик доступен до закрытия окна.');}
  }
  function restore(){
    let saved;
    try{saved=JSON.parse(sessionStorage.getItem(draftKey())||'null');}catch{saved=null;}
    message.value=saved?.text||'';message.style.height='';
    if(message.value)message.style.height=Math.min(135,message.scrollHeight)+'px';
    detached=!!saved?.detached;attached=!!saved?.attached;
    const root=thread&&(state.feed.find(e=>e.id===thread)||before.find(e=>e.id===thread));
    attach(saved?saved.anchor:thread?root?.anchor:anchorInfo());
  }
  function openThread(id,focus=true) {
    picker.close();
    if(focus&&id!==thread)ui.beforeThread(id);
    if(id!==thread)earlierTarget=null;
    storeDraft();thread=id||'';cached='';lastRead=0;restore();render(true);
    if(focus)message.focus();
    window.dispatchEvent(new CustomEvent('atlas-thread',{detail:thread}));
  }
  function chooseAttachment(value){
    detached=!value;attached=!!value;attach(value);storeDraft();message.focus();
  }
  function attach(a) {
    anchor=a?.id?a:null;
    locationRow.replaceChildren();
    if(a?.id) {
      const show=pill('',()=>showAnchor(a));
      const screen=a.title||records.get(a.id)?.title||a.id;
      const target=a.label&&(!a.selector||!/^[a-z]{1,14}$/.test(a.label))?a.label:screen;
      const name=a.ids?.length>1?a.ids.map(id=>records.get(id)?.title||id).join(' · '):target;
      show.title=name;show.append(raw(name));
      const drop=button('×',()=>chooseAttachment(null),'at-x');
      drop.setAttribute('aria-label','Отвязать экран');
      locationRow.append(show,drop);
    }else{
      if(detached)locationRow.append(el('small','at-hint','Без экрана'));
      const selected=anchorInfo();
      if(selected)locationRow.append(pill('Прикрепить выделение',()=>chooseAttachment(selected)));
    }
    locationRow.hidden=!locationRow.childElementCount;
  }
  function selection(){
    if(!detached&&!attached&&!message.value&&!thread)attach(anchorInfo());
    else if(!anchor)attach(null);
  }
  async function showAnchor(a) {
    ui.mode('canvas');
    if(a.snapshot&&a.version){
      const actual=await api('anchor',{anchor:{id:a.id}}).catch(()=>null);
      if(actual?.version!==a.version){
        const snap=await api('previous',{version:a.snapshot});
        if(records.has(a.id)){
          openCompare({pkg:snap.package,id:a.id,caption:'Из обсуждения',locked:true,notes:snap.notes},
                      {pkg:data,id:a.id,caption:'Сейчас',locked:true});
        }else{
          openCompare({pkg:snap.package,id:a.id,caption:'Сохранённая версия',locked:true,notes:snap.notes},
                      {pkg:snap.package,id:a.id,caption:'Экран удалён',locked:true,notes:snap.notes});
        }
        return;
      }
    }
    if(!window.atlasCanvas.focus(a.id,a.selector))tell('Элемент не найден в этой версии экрана.');
    if(innerWidth<830&&!panel.hidden)byId('teamToggle').click();
  }
  const bindMentions=input=>window.bindAtlasMentions(input,()=>state,raw,()=>settings('helpers'));
  const picker=bindMentions(message);
  const askDraft=()=>askDialog('reply',{...picker.read(),draft:message.value});
  const checkpoint='Экран изменится на месте. Атлас сохранит исходник в истории, даже если автокопии выключены.';
  function clearDraft(){
    message.value='';message.style.height='';attached=detached=false;storeDraft();
  }
  async function submit(e){
    e.preventDefault();if(waiting||!message.value.trim()||!editable())return;
    const value=message.value,key=draftKey();
    const picked=picker.read();
    if(picked.ambiguous||picked.targets.length)return askDialog('reply',{...picked,draft:value});
    waiting=true;send.disabled=true;
    try{
      const answer=await api('message',{text:value,thread,anchor,detached:!anchor});
      if(key!==draftKey())return;
      if(message.value===value)clearDraft();
      focusAt=answer.id;
      await ui.updateBoard();selection();message.focus();
    }catch(err){tell(err.message);message.focus();}
    finally{waiting=false;send.disabled=!editable();}
  }
  function renderComposer(){
    message.placeholder='Написать команде…';message.rows=1;message.maxLength=16000;
    message.setAttribute('aria-label','Сообщение команде');send.setAttribute('aria-label','Отправить сообщение');
    message.oninput=()=>{message.style.height='auto';message.style.height=Math.min(135,message.scrollHeight)+'px';storeDraft();};
    message.onkeydown=e=>{
      if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();composer.requestSubmit();}
    };
    composer.onsubmit=submit;
    const ask=pill('Спросить ИИ',askDraft);
    const choose=button('•••',more,'at-more');choose.setAttribute('aria-label','Действия обсуждения');
    const mention=button('@',picker.open,'at-mention');
    mention.setAttribute('aria-label','Выберите помощника');
    actions.append(ask,mention,audience,choose);
    controls.append(message,send);composer.append(locationRow,actions,controls);
    status.setAttribute('aria-live','polite');scroller.setAttribute('aria-label','История обсуждения');
    root.append(threadBar,scroller,status,composer);restore();
  }
  function more() {
    const modal=dialog('Действия обсуждения'),list=el('div','at-vstack');
    function option(name,fn){list.append(pill(name,()=>{modal.close();return fn();}));}
    if(anchor){
      option('Предложить вариант экрана',()=>askDialog('variant',{...picker.read(),draft:message.value}));
      option('Выбрать или вернуть вариант',()=>decisionDialog(anchor));
    }
    option('Записать решение',()=>decisionDialog(null));
    option('Выдать доступ на одно задание',()=>toolDialog());
    option('Подключить помощника',()=>settings('helpers'));
    option('Права на этом Mac',()=>settings('access'));
    if(thread)option('Автоучастие в обсуждении',()=>settings('auto',thread));
    modal.append(list);modal.showModal();
  }
  function eventNode(event) {
    const item=el('article','at-message');item.dataset.event=event.id;
    const human=['message','clarification','ask','vote','decision'].includes(event.kind);
    item.dataset.kind=event.kind;
    const fallback=event.actor===state.actor?'Вы':'Коллега';
    const who=human?(event.name==='Этот Mac'?fallback:event.name):(event.label||'Атлас');
    const head=row((human&&event.name!=='Этот Mac')||event.label?raw(who,'strong'):el('strong','',who),raw(time(event.at),'time'));
    const avatar=raw(Array.from(human&&event.name!=='Этот Mac'?who:window.atlasLanguage.t(who))[0]?.toUpperCase()||'A','span','at-avatar');
    if(event.actor!==state.actor)avatar.classList.add('at-other');
    if(!human)avatar.classList.add('at-system');
    if(['ask','answer','consensus'].includes(event.kind))avatar.replaceChildren(ui.icon(event.kind==='consensus'?'check-check':'sparkles'));
    if(event.kind==='answer'&&event.actor!==state.actor)avatar.classList.add('at-peer-model');
    const body=el('div','at-copy');body.append(head);
    const request=event.request&&state.feed.find(e=>e.id===event.request&&e.kind==='ask');
    const repeatsTarget=request?.anchor?.id&&request.anchor.id===event.anchor?.id&&['answer','agree','summary','consensus'].includes(event.kind);
    if(event.anchor?.id&&!repeatsTarget){
      const target=button('',()=>showAnchor(event.anchor),'at-anchor');
      const pinned=event.thread&&state.pins.find(e=>e.id===event.thread&&e.anchor.id===event.anchor.id);
      if(event.anchor.point||pinned){
        const caption=raw(event.anchor.title||event.anchor.id);
        const pointId=event.thread||event.id;
        const index=state.pins.findIndex(e=>e.id===pointId);
        target.classList.add('at-pin-target');
        target.append(ui.icon('map-pin'),el('span','',index<0?'Метка':'Метка '+(index+1)),'·',caption);
        target.title=event.anchor.label;
      }else{
        const a=event.anchor;
        const elName=a.selector&&!/^[a-z]{1,14}$/.test(a.label)?a.label:a.title;
        target.append(raw(elName||a.label||a.id));
        target.title=a.label||a.id;
      }
      body.append(target);
    }
    if(event.kind==='ask')head.append(hint(event.reviewer?'Вариант и мнение':event.reviewOf?'Мнение по исходнику':
      event.mode==='consensus'?'Запрошен общий ответ':
      event.mode==='both'?'Два независимых мнения':'Задание помощнику'));
    if(event.kind==='clarification')body.append(hint('Уточнение к заданию'));
    if(event.kind==='summary'){
      const checks=state.jobs.filter(j=>j.request===event.request&&j.phase==='check');
      body.append(hint(checks.some(j=>!j.finished)?'Проект общего ответа. Ждём двух подтверждений.':
        'Общий ответ пока не согласован. Доступны отдельные мнения.'));
    }
    if(event.kind==='consensus')body.append(el('strong','at-success','Обе модели согласны'));
    if(event.kind==='agree'&&!event.approved)body.append(hint('Есть возражение'));
    if(event.kind==='proposal')body.append(hint(event.placement==='inplace'?'Экран изменён · Исходник в истории':'Предложение · Исходник сохранён'));
    if(event.kind==='vote')body.append(hint('Решение участника'));
    if(event.text&&!event.isRoot&&!event.reviewOf){
      const resolution=event.resolution&&['Обсуждение завершено','Обсуждение возобновлено'].includes(event.text);
      body.append(resolution||['vote','auto','rules','proposal','rejected','conflict'].includes(event.kind)?el('p','',event.text):raw(event.text,'p'));
    }
    const tools=el('div','at-actions');
    if(event.kind==='clarification')tools.append(button('Показать задание',()=>jobDialog(event.job),'at-link'));
    if(event.kind==='message'){
      if(!thread)tools.append(button('Обсудить',()=>openThread(event.thread||event.id),'at-link'));
      if(editable()&&!event.resolution)tools.append(button('Спросить ИИ',()=>askDialog('reply',{
        anchor:event.anchor,thread:event.thread||event.id,text:event.text
      }),'at-link'));
    }
    if(event.kind==='ask'){
      tools.append(button('Открыть задачу',()=>ui.openRequest(board(),event.id),'at-link'));
      for(const j of state.jobs.filter(j=>j.request===event.id&&j.finished&&j.state!=='completed')){
        const status=button('',()=>jobDialog(j.id),'at-link');
        status.append(raw(j.label),' · ',el('span','',j.step));tools.append(status);
      }
    }
    if(event.kind==='answer'&&editable()){
      const answers=state.feed.filter(e=>e.kind==='answer'&&e.request===event.request);
      if(request?.mode==='both'&&answers.length===2&&answers.at(-1)===event){
        tools.append(pill('Собрать общий ответ',()=>askDialog('reply',{mode:'consensus',text:request.text,
          anchor:request.anchor,targets:request.targets.map(t=>t.id),thread:request.thread||''})));
      }
    }
    if(event.kind==='consensus')tools.append(button('Показать два мнения',async()=>{
      const {answers}=await api('opinions',{id:event.request});
      const modal=dialog('Два мнения');
      for(const a of answers)modal.append(raw(a.label,'h3'),raw(a.text,'p'));
      modal.showModal();
    },'at-link'));
    if(event.anchor?.ids?.length===2&&!repeatsTarget){
      tools.append(pill('Сравнить варианты',()=>{
        if(!window.atlasCanvas.compare(...event.anchor.ids))tell('Один из вариантов больше недоступен.');
      }));
    }
    if(event.kind==='proposal'&&event.placement==='inplace')tools.append(ui.inplaceActions(event));
    if(event.anchor?.id&&editable()&&['proposal','vote','decision'].includes(event.kind)){
      tools.append(pill('Решение',()=>decisionDialog(event.anchor)));
    }
    if(event.kind==='conflict'){
      for(const issue of event.details?.items||[]){
        if(issue.other)tools.append(pill('Сравнить версии',()=>window.atlasCanvas.compare(issue.key,issue.other)));
        else if(issue.resolved)tools.append(hint('Конфликт разрешён.'));
        else if(issue.stale)tools.append(hint('Конфликт устарел. Обновите проект.'));
        else if(issue.blocked)tools.append(hint('Выберите вариант через решение команды.'));
        else if(editable()&&['positions','notes','primary','fields'].includes(issue.section)){
          tools.append(pill('Разобрать конфликт',()=>resolveConflict(event,issue)));
        }
      }
    }
    if(tools.children.length)body.append(tools);
    item.append(avatar,body);return item;
  }
  function resolveConflict(event,issue) {
    const modal=dialog('Сравнение изменений');
    modal.append(raw(issue.key,'h3'));
    for(const [field,title] of [['ours','Моя версия'],['theirs','Версия коллеги']]){
      if(!(field in issue))continue;
      const value=issue[field];
      modal.append(el('h3','',title),raw(typeof value==='string'?value:JSON.stringify(value,null,2),'pre'));
      modal.append(pill('Использовать',async()=>{
        await api('resolve',{id:event.id,field,section:issue.section,key:issue.key});modal.close();await ui.updateBoard();
      }));
    }
    modal.showModal();
  }
  function jobNode(job){
    const b=button('',()=>jobDialog(job.id),'at-job');
    b.dataset.event=job.id;
    b.append(raw(job.title,'strong'),raw(job.label+' · '+time(job.updated),'small'),el('span','',job.step));
    if(!job.finished)b.classList.add('at-current');
    return b;
  }
  async function jobDialog(id){
    const {job,output,published,question,materials,local_files,local_root,endpoint,model_name,mode,initiator,steps,stamp,placement,anchor:target}=await api('result',{id});
    const inplace=placement==='inplace';
    const modal=dialog('Задание'),stacked=el('div','at-vstack'),problem=warn();
    stacked.append(raw(job.label,'h3'),raw(question,'p'),el('p','at-hint',job.step));
    if(initiator)stacked.append(row(hint('Инициатор'),initiator==='Этот Mac'?hint(job.actor===state.actor?'Вы':'Коллега'):raw(initiator)));
    if(mode==='consensus'&&job.state==='permission')stacked.append(hint('Разрешение действует на все этапы этого ответа, до трёх вызовов на одну модель.'));
    if(job.screen)stacked.append(pill('Показать экран',()=>{modal.close();return showAnchor(target||{id:job.screen});}));
    if(model_name)stacked.append(raw(model_name,'strong'));
    if(job.executor===state.actor&&endpoint)stacked.append(raw(endpoint,'code'));
    if(materials){
      const details=el('details','at-source'),source=raw('','pre');
      details.append(el('summary','','Контекст задания'),source);
      details.ontoggle=()=>{source.textContent=details.open?JSON.stringify(materials,null,2):'';};
      stacked.append(details);
    }
    if(local_files?.length)stacked.append(hint('Код доступен только на этом Mac'),raw([local_root,...local_files].join('\n'),'pre'));
    const log=el('ol','at-log');
    for(const item of steps){
      const step=el('li');
      step.append(raw(time(item.at),'small'),item.kind==='clarification'?raw(item.name+' · '+item.text):el('span','',item.text));log.append(step);
    }
    stacked.append(log);
    if(output?.diff){
      const download=el('a','at-line','Сохранить изменения .diff');
      download.href=URL.createObjectURL(new Blob([output.diff],{type:'text/plain'}));download.download='atlas-'+job.id+'.diff';
      modal.addEventListener('close',()=>URL.revokeObjectURL(download.href));stacked.append(raw(output.diff,'pre'),download);
    }else if(published?.kind==='proposal'){
      stacked.append(hint(published.text));
      if(published.placement==='inplace')stacked.append(ui.inplaceActions(published,modal));
      else if(published.anchor?.ids?.length===2){
        stacked.append(pill('Сравнить варианты',()=>{
          modal.close();if(!window.atlasCanvas.compare(...published.anchor.ids))tell('Один из вариантов больше недоступен.');
        }));
      }
    }else if(published?.kind==='agree'&&published.approved)stacked.append(hint('Подтвердил итог'));
    else if(output?.unapplied||output?.text||published?.text)stacked.append(raw(output?.unapplied||output?.text||published.text,'p'));
    const controls=el('div','at-actions');
    function action(name,fn){
      controls.append(pill(name,async()=>{
        const args=fn==='approve'?{id,stamp,...(inplace?{placement}:{})}:{id};
        try{await api(fn,args);modal.close();await ui.updateBoard();}catch(e){fail(problem,e);}
      }));
    }
    if(job.executor===state.actor&&job.state==='permission'){
      if(inplace)stacked.append(hint(checkpoint));
      action('Отклонить','decline');
      if(stamp)action(inplace?'Разрешить правку на месте':mode==='consensus'?'Разрешить этот запрос':'Разрешить один раз','approve');
    }else if(!job.finished){
      if(job.state!=='cancelling'&&(job.executor===state.actor||job.actor===state.actor))action('Отменить задание','cancel');
      if(job.task==='tool'&&job.actor===state.actor)action('Отозвать доступ','tool_revoke');
    }else if(job.executor===state.actor&&job.state!=='completed'&&job.task!=='tool'){
      if(materials?.attachment||materials?.neighbors||inplace)controls.append(hint('Повторно выберите материалы и проверьте запрос.'));
      else action('Повторить запрос','retry');
    }
    if(editable()&&!job.finished){
      const extra=el('details','at-source'),field=el('textarea');
      field.rows=3;field.maxLength=4000;
      const submit=pill('Сохранить уточнение',async()=>{
        try{
          const answer=await api('clarify',{id,text:field.value});
          focusAt=answer.id;modal.close();await ui.updateBoard();
          if(ui.mode()==='jobs')ui.mode('chat');else selectTab('chat');
        }catch(e){fail(problem,e);}
      });
      extra.append(el('summary','','Добавить уточнение'),stack(hint('Команда увидит его в чате и истории задания. Текущий запрос останется прежним.'),
        label('Уточнение к заданию',field),submit));
      stacked.append(extra);
    }
    stacked.append(problem,controls);modal.append(stacked);modal.showModal();
  }
  async function decisionDialog(a){
    const version=a?await api('anchor',{anchor:a}):null;
    const view=dialog('Решение команды');
    if(a?.version&&version.version!==a.version){
      view.append(hint('Редакция изменилась. Сначала сравните с вариантом из обсуждения.'),pill('Сравнить',()=>{view.close();return showAnchor(a);}));
      view.showModal();return;
    }
    if(a)view.append(raw(version.title,'h3'),raw(version.version.slice(0,12),'code'));
    const input=el('textarea');input.rows=3;input.maxLength=4000;
    const feedback=warn(),buttons=el('div','at-actions');
    function add(label,name){
      buttons.append(pill(label,async()=>{
        try{
          const answer=await api('decision',{decision:name,anchor:version,version:version?.version,text:input.value});
          if(name==='develop'&&answer.approved){view.close();return askDialog('code',{anchor:version,text:input.value});}
          view.close();await ui.updateBoard();
          if(answer.approved===false)tell('Ваш голос сохранён. Ждём второго участника.');
        }catch(e){fail(feedback,e);}
      }));
    }
    if(a){
      view.append(hint(state.rules.accept==='both'?'Для выбора варианта нужны два голоса.':'Права определяют правила проекта.'));
      add('Утвердить вариант','accept');add('Вернуть с пояснением','return');add('Реализовать…','develop');
    }else add('Сохранить решение','record');
    view.append(label('Пояснение',input),feedback,buttons);view.showModal();
  }
  function askDialog(task='reply',event=null) {
    const view=dialog('Спросить ИИ','at-ask'),models=state.models||[];
    // An empty composer attachment is intentional, even if a canvas selection remains.
    const ownSource=event&&Object.hasOwn(event,'anchor');
    let a=ownSource?event.anchor?.id?event.anchor:null:anchor;
    const sourceKey=draftKey(),sourceBoard=board();
    const sourceThread=event?.thread??thread;
    if(!models.length){
      view.append(hint('Подключите программу на Mac, внешний API или локальную модель.'),
                  primary('Подключить помощника',()=>{view.close();settings('helpers');}));
      view.showModal();return;
    }
    const input=el('textarea');input.rows=3;input.required=true;
    input.value=event?.text??(ownSource?'':message.value);
    const original=input.value,sourceDraft=event?event.draft:message.value;
    input.maxLength=12000;
    const pair=task==='reply'&&a?.id&&(a.ids?.length||1)===1?ui.pair(a.id):null;
    const include=el('input');include.type='checkbox';
    const compare=label('Включить обе версии',include);
    compare.hidden=!pair;
    if(pair)compare.append(raw(pair.map(id=>records.get(id)?.title||id).join(' · '),'small'));
    const type=select(task==='code'?{code:'Подготовить изменение кода'}:
      {reply:'Только ответ',variant:'Вариант рядом',inplace:'Изменить на месте'},event?.placement==='inplace'?'inplace':task);
    const singleScreen=a?.id&&(a.ids?.length||1)===1;
    for(const option of type.options){
      if(option.value==='variant')option.disabled=!singleScreen;
      if(option.value==='inplace')option.disabled=!singleScreen||!state.inplace;
    }
    const requested=event?.targets?.length?event.targets:event?.model?[event.model]:[];
    const invalid=event?.ambiguous||requested.some(id=>!models.some(m=>m.id===id));
    const first=models.find(m=>task==='code'||m.actions.includes(task));
    let order=invalid?[]:requested.length?[...requested]:first?[first.id]:[];
    const mode=select({single:'Один помощник',both:'Два мнения',review:'Правка и мнение',consensus:'Общий ответ'},
      event?.mode||(order.length>1?'both':'single'));
    const picks=el('div','at-picks'),problem=warn(),preview=el('details','at-source');
    const choices=[];
    for(const m of models){
      const check=el('input');check.type='checkbox';
      const role=el('small','at-role');
      const title=raw(m.name===m.model?m.name:m.name+' · '+m.model,'strong'),name=stack(title,hint(m.remote?'На Mac коллеги':m.external?'Внешний сервис':'Этот Mac'),role);
      const line=el('label');line.append(check,name);picks.append(line);choices.push({check,m,role});
    }
    const swap=pill('Поменять роли',()=>{order.reverse();reset();options();});
    const summary=el('div','at-brief'),version=raw('','pre');
    preview.append(el('summary','','Полный контекст'),version);
    const extras=el('details','at-source at-extras'),neighbors=el('input'),file=el('input'),limits=hint('');
    neighbors.type='checkbox';file.type='file';file.accept='.txt,.md,.csv,.json';
    const clearFile=pill('Убрать файл',()=>{file.value='';reset();options();});
    extras.append(el('summary','','Добавить материалы'),label('Включать соседние экраны',neighbors),
      label('Текстовый файл до 64 КБ',file),clearFile,limits);
    const selected=()=>order.map(id=>models.find(m=>m.id===id));
    const isVariant=()=>type.value==='variant'||type.value==='inplace';
    const writerRole=()=>type.value==='inplace'?'Меняет экран':'Создаёт вариант';
    const notice=hint(checkpoint);notice.classList.add('at-checkpoint');
    const updateTarget=pill('Выбрать текущую версию экрана',()=>{
      a={id:a.id,ids:[a.id]};reset();
      noticeTarget.hidden=false;input.focus();
    });
    const noticeTarget=hint('К вопросу прикреплён весь текущий экран. Исходная метка осталась в истории.');
    updateTarget.hidden=noticeTarget.hidden=true;
    const cost=hint('');
    const trigger=primary('Проверить запрос',run);
    let revision=0;
    function reset(){
      revision++;
      summary.hidden=true;preview.hidden=true;preview.ontoggle=null;version.textContent='';trigger.textContent='Проверить запрос';
      updateTarget.hidden=problem.hidden=true;delete trigger.dataset.confirm;
    }
    function options(){
      const picked=selected(),review=mode.value==='review',needs=mode.value==='single'?1:2;
      trigger.disabled=picked.length!==needs||type.selectedOptions[0].disabled;
      for(const {check,m,role} of choices){
        const index=order.indexOf(m.id);
        check.checked=index>=0;
        const writer=isVariant()&&(!review||index===0);
        const blocked=task!=='code'&&(review&&index<0?!m.actions.some(key=>key==='reply'||key==='variant'):
          !m.actions.includes(writer?'variant':'reply'));
        check.disabled=!check.checked&&(blocked||(needs===2&&picked.length>=needs));
        if(check.checked&&blocked)trigger.disabled=true;
        role.textContent=blocked?'Нет доступа':!check.checked||!review?'':writer?writerRole():'Даёт мнение';
        role.hidden=!role.textContent;role.classList.toggle('at-blocked',blocked);
      }
      swap.hidden=!review||picked.length!==2;
      compare.hidden=!pair||type.value!=='reply';
      notice.hidden=type.value!=='inplace';
      const allowed=key=>picked.length&&picked.every(m=>m.actions.includes(key));
      neighbors.disabled=!a?.id||!allowed('neighbors');
      if(neighbors.disabled)neighbors.checked=false;
      file.disabled=!allowed('attachments');
      if(file.disabled)file.value='';
      clearFile.hidden=!file.files.length;
      limits.textContent=file.disabled||!allowed('neighbors')?
        'Дополнительные материалы доступны с разрешения владельца каждого помощника. Настройте их в разделе «Контекст и лимиты».':
        'Файл останется в истории проекта. Не добавляйте ключи и личные данные.';
      cost.textContent=trigger.disabled?(picked.length!==needs?(needs===2?'Выберите двух помощников.':'Выберите помощника.'):
        'Это действие недоступно. Проверьте экран и права помощников.'):
        review&&type.value==='variant'?'Два вызова. Один помощник создаёт вариант рядом, второй оценивает исходный экран.':
        review?'Два вызова. Один помощник меняет экран, второй даёт мнение по исходнику.':
        type.value==='variant'&&mode.value==='both'?'Два вызова. Рядом появятся два варианта. Исходный экран сохранится.':
        mode.value==='consensus'?'До 5 вызовов. Два мнения, общий черновик и два подтверждения.':
        mode.value==='both'?'Два независимых вызова с одинаковым контекстом.':'Один вызов выбранного помощника.';
    }
    function showPreview(context){
      summary.replaceChildren(el('strong','','Что получат помощники'));
      if(type.value==='inplace')summary.append(hint(checkpoint));
      if(mode.value==='review')for(const [i,m] of selected().entries()){
        summary.append(row(hint(i?'Даёт мнение':writerRole()),raw(m.name,'strong')));
      }
      summary.append(row(hint('Экранов: '+context.screens.length),hint('Сообщений: '+context.messages.length),
                     hint('Решений: '+context.decisions.length),hint('Комментариев: '+(context.comments?.length||0))));
      if(context.screens.length)summary.append(raw(context.screens.map(s=>s.title).join(' · '),'p'));
      if(context.attachment)summary.append(raw(context.attachment.name,'strong'));
      if(state.room)summary.append(hint('Вопрос и его материалы увидит коллега в общем проекте.'));
      if(type.value==='code')summary.append(hint('Проверка прав и выбор исходников останутся на Mac исполнителя.'));
      preview.open=false;summary.hidden=false;preview.hidden=false;
      preview.ontoggle=()=>{version.textContent=preview.open?JSON.stringify(context,null,2):'';};
    }
    view.addEventListener('input',reset);
    // WebKit can deliver the textarea's blur change after the preview click.
    view.addEventListener('change',e=>{if(e.target!==input)reset();});
    mode.onchange=()=>{
      if(mode.value==='single')order=order.slice(0,1);
      else if(choices.length===2&&order.length===1)order=[...new Set([...order,...models.map(m=>m.id)])];
      options();
    };
    for(const {check,m} of choices)check.onchange=()=>{
      order=order.filter(id=>id!==m.id);
      if(check.checked)order=mode.value==='single'?[m.id]:[...order,m.id];
      options();
    };
    file.onchange=options;
    type.onchange=()=>{
      mode.disabled=type.value==='code';
      mode.querySelector('[value=consensus]').disabled=type.value!=='reply';
      mode.querySelector('[value=review]').disabled=!isVariant();
      const both=mode.querySelector('[value=both]');
      both.disabled=type.value==='inplace';both.textContent=isVariant()?'Два варианта':'Два мнения';
      if(isVariant()&&mode.value!=='single')mode.value='review';
      if(!isVariant()&&mode.value==='review')mode.value='both';
      if(mode.disabled)mode.value='single';
      mode.onchange();
    };
    type.onchange();reset();
    if(invalid)fail(problem,Error('Проверьте, кому адресован вопрос. Выберите помощника из списка.'));
    async function run(){
      const generation=revision;
      const props={mode:mode.value==='review'?'both':mode.value,models:[...order],neighbors:neighbors.checked,
        task:isVariant()?'variant':type.value,text:input.value,anchor:include.checked&&!compare.hidden?{...a,ids:pair}:a,detached:!a,
        thread:sourceThread,language:document.documentElement.lang};
      if(isVariant())props.placement=type.value==='inplace'?'inplace':'beside';
      if(mode.value==='review')props.reviewer=true;
      if(event?.root===true)props.root=true;
      if(event?.note&&!sourceThread)props.note=event.note;
      try{
        problem.hidden=true;
        if(!input.value.trim()){input.focus();throw Error('Добавьте вопрос или опишите правку.');}
        const chosen=file.files[0];
        if(chosen){
          if(chosen.size>65536)throw Error('Выберите текстовый файл UTF-8 до 64 КБ.');
          let body;
          try{body=new TextDecoder('utf-8',{fatal:true}).decode(await chosen.arrayBuffer());}
          catch{throw Error('Выберите текстовый файл UTF-8 до 64 КБ.');}
          props.attachment={name:chosen.name,text:body};
        }
        if(generation!==revision||!view.open)return;
        if(sourceBoard!==board()||!editable())throw Error('Проект больше недоступен.');
        if(!trigger.dataset.confirm){
          const p=await api('preview',props);
          if(generation!==revision||!view.open)return;
          extras.open=false;showPreview(p.context);trigger.dataset.confirm=p.version;
          trigger.textContent=type.value==='inplace'?'Изменить на месте':'Отправить запрос';
          trigger.scrollIntoView({block:'nearest'});view.scrollTop+=24;
          return;
        }
        const result=await api('ask',{...props,confirmed:true,version:trigger.dataset.confirm});
        if(sourceDraft&&sourceKey===draftKey()&&sourceDraft===message.value&&original===input.value){
          clearDraft();selection();
        }
        view.close();await ui.updateBoard();
        if(sourceBoard!==board())return;
        if(event?.onSent)return await event.onSent(result);
        if(sourceThread&&(ui.mode()==='chat'||ui.drawer()==='chat')){
          if(thread!==sourceThread)openThread(sourceThread);
          else {focusAt=result.id;render(true);message.focus();}
        }else if(ui.mode()==='canvas'&&!panel.hidden)selectTab('jobs');
        else {ui.focusRequest(result.id);ui.mode('jobs');}
      }catch(err){
        if(!view.open)return report(err);
        reset();fail(problem,err);
        updateTarget.hidden=!(a?.point&&sourceThread&&singleScreen&&err.message==='Экран изменился, укажите элемент на актуальной версии.');
      }
    }
    if(singleScreen&&state.room&&!state.inplace)view.append(hint('Для изменения на месте обновите Атлас на обоих Mac и дождитесь подключения.'));
    if(a)view.append(raw((a.ids?.length?a.ids:[a.id]).map(id=>records.get(id)?.title||a.title||a.label||id).join(' · '),'h3'));
    else view.append(hint('Без экрана'));
    view.append(label('Вопрос или задание',input),row(label('Действие',type),label('Формат',mode)),
       compare,noticeTarget,notice,picks,swap,cost,extras,summary,preview,problem,updateTarget,trigger);
    view.showModal();input.focus();
  }
  function toolDialog(){
    const view=dialog('Доступ на одно задание'),a=anchor;
    view.append(a?.id?raw(a.label||a.title||a.id,'h3'):hint('Без экрана'));
    const text=el('textarea');text.rows=3;
    const channel=select({mcp:'MCP',cli:'CLI'},'mcp');
    const duration=select({15:'15 минут',30:'30 минут',60:'1 час'},'30');
    const permission=el('input');permission.type='checkbox';
    const warning=warn(),issue=primary('Выдать доступ',async()=>{
      try{
        const data=await api('tool_issue',{channel:channel.value,minutes:Number(duration.value),text:text.value,
                                      thread,anchor:a,propose:permission.checked});
        issue.remove();
        const key=raw(data.token,'code','at-secret');
        const [executable,...args]=data.launcher;
        const quote=word=>"'"+word.replaceAll("'","'\\''")+"'";
        const command=channel.value==='mcp'?JSON.stringify({command:executable,args:[...args,'mcp']},null,2):
                      [...data.launcher.map(quote),'context'].join(' ');
        view.append(hint('Сохраните токен в защищённом окружении ATLAS_TASK_TOKEN. Он показывается один раз.'),
                    key,pill('Скопировать токен',()=>ui.copy(data.token)),
                    hint(channel.value==='mcp'?'Команда и аргументы для клиента MCP':'Команда чтения контекста'),
                    raw(command,'pre'),pill('Скопировать команду',()=>ui.copy(command)));
      }catch(err){fail(warning,err);}
    });
    view.append(label('Задание',text),row(label('Канал',channel),label('Срок',duration)),
      label('Разрешить отдельный вариант',permission),hint('Исполнитель увидит только выбранные экраны и контекст обсуждения.'),
      pill('Права инструментов',()=>{view.close();settings('repository');}),warning,issue);
    view.showModal();
  }
  async function earlierPage(){
    const first=(before[0]||state.feed[0])?.seq;
    if(!first)return;
    const older=await api('state',{before:first});
    if(viewBoard!==older.board||(before[0]||state.feed[0])?.seq!==first)return;
    before=older.feed.concat(before);moreBefore=older.more;
  }
  function markRead(){
    const latest=state.feed.at(-1)?.seq;
    if(!latest||lastRead>=latest||document.hidden||panel.hidden||tab!=='chat'||!scroller.clientHeight)return;
    if(scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop>45)return;
    const key=draftKey();
    lastRead=latest;api('read',{seq:latest,thread}).catch(err=>{
      if(key===draftKey()&&lastRead===latest)lastRead=0;
      report(err);
    });
  }
  function render(force=false) {
    if(panel.hidden||tab==='element')return;
    const next=JSON.stringify([tab,thread,state.feed.at(-1)?.seq,state.jobs.map(j=>j.updated),state.room?.state,state.room?.role,state.models]);
    if(!force&&cached===next)return;
    const last=state.feed.at(-1);
    const wasBottom=scroller.scrollHeight-scroller.scrollTop<=scroller.clientHeight+30;
    const previous=scroller.scrollTop;
    cached=next;threadBar.replaceChildren();scroller.replaceChildren();status.replaceChildren();
    const jobs=tab==='jobs';
    composer.hidden=jobs;
    if(jobs){
      threadBar.append(el('strong','','История заданий'),pill('Права',()=>settings('access')));
      for(const [title,items] of [['В работе',state.jobs.filter(j=>!j.finished)],['История',state.jobs.filter(j=>j.finished)]]){
        if(!items.length)continue;
        scroller.append(el('h3','',title));for(const job of items)scroller.append(jobNode(job));
      }
      if(!state.jobs.length)scroller.append(hint('Отправьте вопрос помощнику из чата. Здесь появятся этапы и результат.'));
    }else{
      const shared=!!state.room;
      message.placeholder=shared?'Написать команде…':'Личная заметка…';
      message.setAttribute('aria-label',shared?'Сообщение команде':'Личная заметка');
      audience.textContent=shared?window.atlasScope.kind({board:viewBoard,...state.room}):window.atlasLanguage.t('Только вы');
      audience.title=audience.textContent;
      threadBar.append(thread?pill('К общему чату',()=>openThread('')):el('strong','','Обсуждение проекта'),
                       thread?pill('Автоучастие',()=>settings('auto',thread)):pill('Решение',()=>decisionDialog(anchorInfo())));
      const events=before.concat(state.feed);
      if(earlierTarget&&events.some(e=>e.id===earlierTarget.id))earlierTarget=null;
      if(earlierTarget)scroller.append(hint('Из истории обсуждения'),eventNode(earlierTarget),hint('Последние сообщения'));
      if(state.more&&moreBefore)scroller.append(pill('Показать предыдущие',async()=>{
        const prior=scroller.scrollHeight-scroller.scrollTop;
        await earlierPage();render(true);
        scroller.scrollTop=scroller.scrollHeight-prior;
      }));
      let count=earlierTarget?1:0;
      const finished=new Set(events.filter(e=>e.kind==='consensus').map(e=>e.request));
      for(const event of events){
        if(['job','cancel'].includes(event.kind))continue;
        if(finished.has(event.request)&&['summary','answer','agree'].includes(event.kind))continue;
        if(event.kind==='agree'&&event.approved)continue;
        if(thread&&event.id!==thread&&event.thread!==thread)continue;
        scroller.append(eventNode(event));count++;
      }
      if(!count)scroller.append(el('h3','',shared?'Обсудите проект':'Оставьте заметку'),
        hint(shared?'Выберите экран, чтобы привязать сообщение. Enter отправляет его команде, Shift + Enter добавляет строку.':
          'Заметки видны только вам. Выберите экран или напишите без привязки.'));
      const working=state.jobs.filter(j=>!j.finished);
      if(working.length){
        const b=jobNode(working[0]);status.append(b);
      }
      const allowed=editable();
      for(const action of threadBar.querySelectorAll('button'))if(!thread||action!==threadBar.firstChild)action.disabled=!allowed;
      for(const control of composer.querySelectorAll('textarea,button'))control.disabled=!allowed;
      if(!allowed)status.append(hint('Эта доска доступна только для чтения.'));
    }
    const target=[...scroller.children].find(n=>n.dataset.event===focusAt);
    if(target){target.scrollIntoView({block:'center'});target.classList.add('at-found');focusAt='';}
    else if(wasBottom||force)scroller.scrollTop=scroller.scrollHeight;
    else scroller.scrollTop=previous;
    if(last&&!jobs)requestAnimationFrame(markRead);
  }
  scroller.addEventListener('scroll',markRead,{passive:true});
  addEventListener('atlas-language',()=>{picker.close();cached='';render();});
  renderComposer();
  return {
    selection,bindMentions,decision:decisionDialog,ask:event=>askDialog(['beside','inplace'].includes(event?.placement)?'variant':'reply',event),job:jobDialog,thread:openThread,
    position:()=>({top:scroller.scrollTop,typing:document.activeElement===message,
      event:scroller.querySelector('.at-found')?.dataset.event}),
    async restore(id,saved){
      if(id!==thread)openThread(id||'',false);
      if(saved?.event)await this.locate(saved.event);
      if(saved){
        scroller.scrollTop=saved.top;
        if(saved.typing)message.focus({preventScroll:true});
      }
    },
    askSelection:()=>askDialog('reply',{anchor:anchorInfo(),text:''}),
    attachScreen:id=>chooseAttachment({id,ids:[id],label:records.get(id)?.title||id}),
    update(next){
      if(board()!==viewBoard){viewBoard=board();before=[];earlierTarget=null;moreBefore=true;lastRead=0;thread='';restore();}
      if(before.length&&next.feed.length&&state.feed.length){
        before.push(...state.feed.filter(item=>item.seq<next.feed[0].seq&&item.seq>before.at(-1).seq));
      }
      if(state.room?.role!==next.room?.role||state.room?.state!==next.room?.state)picker.close();
      state=next;render();
    },
    async locate(id){
      if(!id)return;
      if(tab==='jobs')return jobDialog(id);
      const events=before.concat(state.feed);
      let event=events.find(e=>e.id===id);
      if(!event&&state.more){
        const prior=draftKey();
        const old=await api('state',{event:id});
        if(prior!==draftKey()||viewBoard!==old.board)return;
        event=old.feed.find(e=>e.id===id);
      }
      if(!event){tell('Сообщение больше недоступно.');return;}
      if(thread&&event.id!==thread&&event.thread!==thread)openThread(event.thread||'',false);
      earlierTarget=events.includes(event)?null:event;
      const joint=event?.kind==='answer'&&events.find(e=>e.kind==='consensus'&&e.request===event.request);
      focusAt=joint?.id||id;
      render(true);
    },
    tab(value){picker.close();tab=value;render(true);},
    discuss(ask){if(ask)askDialog('reply',{anchor:anchorInfo(),text:''});else chooseAttachment(anchorInfo());}
  };
};
window.atlasCollab?.mount();
