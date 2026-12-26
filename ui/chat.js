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
  const editable=()=>!['viewer'].includes(state.room?.role)&&!['revoked','denied'].includes(state.room?.state);
  const anchorInfo=()=>{
    const s=ui.selection();
    return s.id?{id:s.id,ids:s.ids?.length?s.ids:[s.id],label:s.element?.label||s.title,selector:s.element?.selector||''}:null;
  };
  let thread='',tab='chat',cached='',anchor,waiting=false,focusAt='',before=[],state={feed:[],jobs:[],models:[]};
  let viewBoard=board(),lastRead=0;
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
      if(message.value)sessionStorage.setItem(draftKey(),JSON.stringify({text:message.value,anchor}));
      else sessionStorage.removeItem(draftKey());
    }catch{tell('Черновик доступен до закрытия окна.');}
  }
  function restore(){
    let saved;
    try{saved=JSON.parse(sessionStorage.getItem(draftKey())||'null');}catch{saved=null;}
    message.value=saved?.text||'';
    anchor=saved?.anchor||null;locationRow.replaceChildren();
    selection();
  }
  function openThread(id) {
    storeDraft();thread=id||'';cached='';restore();render(true);message.focus();
  }
  function attach(a) {
    anchor=a;
    locationRow.replaceChildren();
    if(a?.id) {
      const show=pill('',()=>showAnchor(a));
      show.title=a.label;show.append(raw(a.label||a.title||a.id));
      const drop=button('×',()=>{attach(null);storeDraft();},'at-x');
      drop.setAttribute('aria-label','Отвязать экран');
      locationRow.append(show,drop);
    }else if(anchorInfo())locationRow.append(pill('Прикрепить выделение',()=>attach(anchorInfo())));
    locationRow.hidden=!locationRow.childElementCount;
  }
  function selection(){
    if(!message.value.trim()&&!thread)attach(anchorInfo());
    else if(!anchor)attach(null);
  }
  async function showAnchor(a) {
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
    if(innerWidth<830)byId('teamToggle').click();
  }
  async function submit(e){
    e.preventDefault();if(waiting||!message.value.trim()||!editable())return;
    const value=message.value;waiting=true;send.disabled=true;
    try{
      const answer=await api('message',{text:value,thread,anchor});
      if(message.value===value){message.value='';storeDraft();message.style.height='';}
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
    const ask=pill('Спросить ИИ',()=>askDialog());
    const choose=button('•••',more,'at-more');choose.setAttribute('aria-label','Действия обсуждения');
    actions.append(ask,choose);
    controls.append(message,send);composer.append(locationRow,actions,controls);
    status.setAttribute('aria-live','polite');scroller.setAttribute('aria-label','История обсуждения');
    root.append(threadBar,scroller,status,composer);restore();
  }
  function more() {
    const modal=dialog('Действия обсуждения'),list=el('div','at-vstack');
    function option(name,fn){list.append(pill(name,()=>{modal.close();return fn();}));}
    if(anchorInfo()){
      option('Предложить вариант экрана',()=>askDialog('variant'));
      option('Выбрать или вернуть вариант',()=>decisionDialog(anchorInfo()));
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
    const who=event.kind==='message'?event.name:(event.label||'Атлас');
    const head=row(event.kind==='message'||event.label?raw(who,'strong'):el('strong','','Атлас'),raw(time(event.at),'time'));
    const avatar=raw(who[0]?.toUpperCase()||'А','span','at-avatar');
    if(event.actor!==state.actor)avatar.classList.add('at-other');
    if(event.kind!=='message')avatar.classList.add('at-system');
    const body=el('div','at-copy');body.append(head);
    if(event.anchor?.id){
      const target=button('',()=>showAnchor(event.anchor),'at-anchor');
      target.append(raw(event.anchor.label||event.anchor.id));body.append(target);
    }
    if(event.kind==='ask')body.append(hint(event.mode==='consensus'?'Запрошен общий ответ':
      event.mode==='both'?'Два независимых мнения':'Задание помощнику'));
    if(event.kind==='summary')body.append(hint('Проект общего ответа. Ждём двух подтверждений.'));
    if(event.kind==='consensus')body.append(el('strong','at-success','Обе модели согласны'));
    if(event.kind==='agree'&&!event.approved)body.append(hint('Есть возражение'));
    if(event.kind==='proposal')body.append(hint('Предложение · Исходник сохранён'));
    if(event.kind==='vote')body.append(hint('Решение участника'));
    if(event.text)body.append(['vote','auto','rules','proposal','rejected','conflict'].includes(event.kind)?el('p','',event.text):raw(event.text,'p'));
    const tools=el('div','at-actions');
    if(event.kind==='message'){
      if(!thread)tools.append(button('Обсудить',()=>openThread(event.thread||event.id),'at-link'));
      if(editable())tools.append(button('Спросить ИИ',()=>askDialog('reply',event),'at-link'));
    }
    if(event.kind==='consensus')tools.append(button('Показать два мнения',()=>{
      const answers=state.feed.filter(e=>e.kind==='answer'&&e.request===event.request);
      const modal=dialog('Два мнения');
      for(const a of answers)modal.append(raw(a.label,'h3'),raw(a.text,'p'));
      modal.showModal();
    },'at-link'));
    if(event.anchor?.ids?.length===2){
      tools.append(pill('Сравнить варианты',()=>{
        if(!window.atlasCanvas.compare(...event.anchor.ids))tell('Один из вариантов больше недоступен.');
      }));
    }
    if(event.anchor?.id&&editable()&&['proposal','vote','decision'].includes(event.kind)){
      tools.append(pill('Решение',()=>decisionDialog(event.anchor)));
    }
    if(event.kind==='conflict'){
      for(const issue of event.details?.items||[]){
        if(issue.other)tools.append(pill('Сравнить версии',()=>window.atlasCanvas.compare(issue.key,issue.other)));
        else if(issue.section!=='assets')tools.append(pill('Разобрать конфликт',()=>resolveConflict(event,issue)));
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
      modal.append(el('h3','',title),raw(JSON.stringify(issue[field],null,2),'pre'));
      if(['positions','notes','primary'].includes(issue.section))modal.append(pill('Использовать',async()=>{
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
    const {job,output,question,materials,local_files,endpoint}=await api('result',{id});
    const modal=dialog('Задание'),stacked=el('div','at-vstack'),problem=warn();
    stacked.append(raw(job.label,'h3'),raw(question,'p'),el('p','at-hint',job.step));
    if(job.screen)stacked.append(pill('Показать экран',()=>{modal.close();showAnchor({id:job.screen});}));
    if(job.executor===state.actor&&endpoint)stacked.append(raw(endpoint,'code'));
    if(materials){
      const details=el('details','at-source');details.append(el('summary','','Контекст задания'),raw(JSON.stringify(materials,null,2),'pre'));
      stacked.append(details);
    }
    if(local_files?.length)stacked.append(hint('Код доступен только на этом Mac'),raw(local_files.join('\n'),'pre'));
    const log=el('ol','at-log');
    for(const item of state.feed.filter(e=>e.job===id&&e.kind==='job')){
      const step=el('li');step.append(raw(time(item.at),'small'),el('span','',item.text));log.append(step);
    }
    stacked.append(log);
    if(output?.diff){
      const download=el('a','at-line','Сохранить изменения .diff');
      download.href=URL.createObjectURL(new Blob([output.diff],{type:'text/plain'}));download.download='atlas-'+job.id+'.diff';
      modal.addEventListener('close',()=>URL.revokeObjectURL(download.href));stacked.append(raw(output.diff,'pre'),download);
    }else if(output?.unapplied||output?.text)stacked.append(raw(output.unapplied||output.text,'p'));
    const controls=el('div','at-actions');
    function action(name,fn){
      controls.append(pill(name,async()=>{
        try{await api(fn,{id});modal.close();await ui.updateBoard();}catch(e){fail(problem,e);}
      }));
    }
    if(job.executor===state.actor&&job.state==='permission'){
      action('Отклонить','decline');action('Разрешить один раз','approve');
    }else if(!job.finished){
      if(job.executor===state.actor||job.actor===state.actor)action('Отменить задание','cancel');
      if(job.task==='tool'&&job.actor===state.actor)action('Отозвать доступ','tool_revoke');
      controls.append(pill('Добавить уточнение',()=>{
        modal.close();selectTab('chat');message.value='@'+job.label+' ';message.focus();storeDraft();
      }));
    }else if(job.executor===state.actor&&job.state!=='completed'&&job.task!=='tool')action('Повторить запрос','retry');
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
    const view=dialog('Спросить ИИ','at-ask'),models=state.models||[],a=event?.anchor||anchor||anchorInfo();
    if(!models.length){
      view.append(hint('Подключите программу на Mac, внешний API или локальную модель.'),
                  primary('Подключить помощника',()=>{view.close();settings('helpers');}));
      view.showModal();return;
    }
    const input=el('textarea');input.rows=3;input.required=true;
    input.value=event?.text||message.value||'';
    const type=select(task==='code'?{code:'Подготовить изменение кода'}:
                      {reply:'Ответить в чате',variant:'Создать отдельный вариант'},task);
    const mode=select({single:'Один помощник',both:'Два мнения',consensus:'Общий ответ'},'single');
    const picks=el('div','at-picks'),problem=warn(),preview=el('details','at-source');
    const choices=[];
    for(const m of models){
      const check=el('input');check.type='checkbox';check.checked=!choices.length;
      const title=raw(m.name+' · '+m.model,'strong'),name=stack(title,hint(m.remote?'На Mac коллеги':m.external?'Внешний сервис':'Этот Mac'));
      const line=el('label');line.append(check,name);picks.append(line);choices.push({check,m});
    }
    const version=raw('','pre');preview.append(el('summary','','Состав запроса'),version);
    const trigger=primary('Проверить запрос',run);
    const reset=()=>{version.textContent='';trigger.textContent='Проверить запрос';delete trigger.dataset.confirm;};
    view.addEventListener('input',reset);
    mode.onchange=()=>{
      if(mode.value==='single')choices.forEach(({check},i)=>check.checked=i===0);
      else if(choices.length===2)choices.forEach(({check})=>check.checked=true);
    };
    for(const {check} of choices)check.onchange=()=>{
      if(check.checked&&mode.value==='single')for(const c of choices)if(c.check!==check)c.check.checked=false;
    };
    type.onchange=()=>{mode.value='single';mode.disabled=type.value!=='reply';mode.onchange();};
    if(task!=='reply')type.onchange();
    async function run(){
      const props={mode:mode.value,models:choices.filter(p=>p.check.checked).map(p=>p.m.id),
        task:type.value,text:input.value,anchor:a,thread:event?.kind==='message'?(event.thread||event.id):thread,language:document.documentElement.lang};
      try{
        problem.hidden=true;
        if(!trigger.dataset.confirm){
          const p=await api('preview',props);
          version.textContent=JSON.stringify(p.context,null,2);
          preview.open=true;trigger.dataset.confirm=p.version;trigger.textContent='Отправить запрос';
          return;
        }
        await api('ask',{...props,confirmed:true,version:trigger.dataset.confirm});
        view.close();await ui.updateBoard();selectTab('jobs');
      }catch(err){fail(problem,err);reset();}
    }
    if(a)view.append(raw(a.label||a.title||a.id,'h3'));
    view.append(label('Вопрос или задание',input),row(label('Действие',type),label('Формат',mode)),
       picks,hint('Обычное сообщение не вызывает помощников. Общий ответ требует подтверждения от каждого.'),preview,problem,trigger);
    view.showModal();input.focus();
  }
  function toolDialog(){
    const view=dialog('Доступ на одно задание'),a=anchor||anchorInfo();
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
        view.append(hint('Сохраните токен в защищённом окружении ATLAS_TASK_TOKEN. Он показывается один раз.'),
                    key,pill('Скопировать токен',()=>ui.copy(data.token)),
                    raw('python3 -I team_tools.py '+(channel.value==='mcp'?'mcp':'context'),'pre'));
      }catch(err){fail(warning,err);}
    });
    view.append(label('Задание',text),row(label('Канал',channel),label('Срок',duration)),
      label('Разрешить отдельный вариант',permission),hint('Исполнитель увидит только выбранные экраны и контекст обсуждения.'),
      pill('Права инструментов',()=>{view.close();settings('repository');}),warning,issue);
    view.showModal();
  }
  function markRead(){
    const latest=state.feed.at(-1)?.seq;
    if(!latest||lastRead>=latest||document.hidden||panel.hidden||tab!=='chat')return;
    if(scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop>45)return;
    lastRead=latest;api('read',{seq:latest}).catch(report);
  }
  function render(force=false) {
    if(panel.hidden||tab==='element')return;
    const next=JSON.stringify([tab,thread,state.feed.at(-1)?.seq,state.jobs.map(j=>j.updated),state.room?.state,state.models.length]);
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
      threadBar.append(thread?pill('К общему чату',()=>openThread('')):el('strong','','Обсуждение проекта'),
                       thread?pill('Автоучастие',()=>settings('auto',thread)):pill('Решение',()=>decisionDialog(anchorInfo())));
      if(state.more&&before.length===0)scroller.append(pill('Показать предыдущие',async()=>{
        const earlier=await api('state',{before:state.feed[0].seq});before=earlier.feed;render(true);
      }));
      let count=0;
      const events=before.concat(state.feed);
      const finished=new Set(events.filter(e=>e.kind==='consensus').map(e=>e.request));
      for(const event of events){
        if(['job','cancel'].includes(event.kind))continue;
        if(finished.has(event.request)&&['summary','answer','agree'].includes(event.kind))continue;
        if(event.kind==='agree'&&event.approved)continue;
        if(thread&&event.id!==thread&&event.thread!==thread)continue;
        scroller.append(eventNode(event));count++;
      }
      if(!count)scroller.append(el('h3','','Обсудите проект'),hint('Выберите экран, чтобы привязать сообщение. Enter отправляет его команде, Shift + Enter добавляет строку.'));
      const working=state.jobs.filter(j=>!j.finished);
      if(working.length){
        const b=jobNode(working[0]);status.append(b);
      }
      const allowed=editable();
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
  renderComposer();
  return {
    selection,
    update(next){
      if(board()!==viewBoard){viewBoard=board();before=[];lastRead=0;thread='';restore();}
      state=next;render();
    },
    locate(id){focusAt=id||'';},
    tab(value){tab=value;render(true);},
    discuss(ask){attach(anchorInfo());if(ask)askDialog();else message.focus();}
  };
};
window.atlasCollab?.mount();
