'use strict';

/** @param {HTMLElement} container @param {object} ui @returns {object} */
window.createAtlasTasks=function(container,ui){
  const {button,raw,call,current,icon}=ui;
  const title=el('div','aq-heading'),filters=el('div','aq-filters'),table=el('div','aq-table');
  const body=el('div','aq-body'),details=el('div','aq-details');
  const action=(text,fn)=>button(text,fn,'aq-action');
  const quiet=text=>el('span','aq-quiet',text);
  const stack=(...nodes)=>{const box=el('div','aq-stack');box.append(...nodes);return box;};
  const line=(...nodes)=>{const box=el('div','aq-line');box.append(...nodes);return box;};
  const active=item=>item.jobs.some(j=>!j.finished);
  const permission=item=>item.jobs.some(j=>j.state==='permission'&&!j.remote);
  const decisionLabels={open:'Нужно решение',turn:'Ваш ход',waiting:'Ждём коллегу',split:'Голоса разделились',
    accepted:'Решено',accepted_a:'Принят A',accepted_b:'Принят B',unavailable:'Статус недоступен'};
  const decisions=new Map();
  const resolved=item=>decisions.get(item.key)?.startsWith('accepted');
  const undecided=item=>['open','turn','waiting','split'].includes(decisions.get(item.key));
  const groups=[['Все',()=>true],['В работе',active],['Нет решения',undecided],['Решено',resolved],
    ['Нужно разрешение',permission],['Завершены',item=>!active(item)]];
  const phaseNames={initial:'Ответ',draft:'Черновик',check:'Проверка'};
  const modeNames={single:'Один помощник',both:'Два мнения',consensus:'Общий ответ'};
  const costs={single:1,both:2,consensus:5};
  const filterButtons=[];
  let state,box,visible=false,index=0,selection='',items=[],generation=0,renderKey='',detailKey='';
  const names=new Map();
  const projectName=b=>names.get(b)||(b===current()?displayBoardName():b);
  function projectLabel(board){
    const value=projectName(board);
    if(!Array.from(names).some(([id,title])=>id!==board&&title===value))return value;
    return value+' · '+board.slice(-8);
  }
  const here=job=>current()===job.board;
  const editable=room=>!room||['owner','editor'].includes(room.role)&&['active','inviting','invited'].includes(room.state);
  const clock=t=>window.atlasLanguage.date(t,'time');
  const keyOf=j=>JSON.stringify([j.board,j.request]);
  const openJob=job=>here(job)?ui.job(job.id):ui.navigate(job.board,'jobs',job.id);

  function projectMark(board){
    const value=Array.from(board).reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%3;
    const mark=el('span','aq-mark aq-tone-'+value);
    const shared=box?.rooms?.some(room=>room.board===board);
    mark.append(icon(shared?'users':board.startsWith('disk:')?'folder-open':'panel-top'));
    return mark;
  }

  function build(){
    const history=action('История',historyDialog);
    history.prepend(icon('history'));
    const launch=button('Выбрать проекты для разбора',batch,'aq-primary');
    launch.prepend(icon('plus'));
    title.append(el('h1','','Задачи команды'),line(history,launch));
    filters.setAttribute('role','group');filters.setAttribute('aria-label','Фильтр заданий');
    for(const [number,[label]] of groups.entries()){
      const filter=button(label,()=>{index=number;renderKey='';render();});
      const count=el('small');count.setAttribute('aria-hidden','true');
      filter.append(count);filters.append(filter);filterButtons.push(filter);
    }
    const header=el('div','aq-columns aq-head');
    for(const [i,label] of ['Вопрос','Помощник 1','Помощник 2','Итог ИИ','Решение команды'].entries()){
      const cell=el('span','',label);
      if(i===1||i===2)cell.prepend(assistantMark(i-1));
      header.append(cell);
    }
    header.setAttribute('aria-hidden','true');
    body.setAttribute('role','group');body.setAttribute('aria-label','Запросы по проектам');
    table.append(header,body);container.append(title,filters,table,details);
    container.setAttribute('aria-label','Задачи команды');
    window.addEventListener('storage',e=>{
      if(e.key==='atlas-home-prefs'){detailKey='';render();}
    });
  }

  function collect(){
    names.clear();
    for(const p of box?.projects||[])names.set(p.board,p.title);
    const jobs=new Map(),requests=new Map();
    for(const job of box?.jobs||[]){
      if(job.project)names.set(job.board,job.project);
      jobs.set(job.board+'/'+job.id,{...job});
    }
    // A project may have more jobs than the global dashboard shows.
    if(state?.board===current())for(const j of state.jobs){
      jobs.set(j.board+'/'+j.id,{...j,remote:j.executor!==state.actor});
    }
    for(const j of jobs.values()){
      const key=keyOf(j);
      if(!requests.has(key))requests.set(key,{key,board:j.board,request:j.request,jobs:[],updated:0});
      const item=requests.get(key);
      item.jobs.push(j);item.updated=Math.max(item.updated,j.updated);
    }
    const stages={initial:0,draft:1,check:2};
    const asks=new Map(state?.feed.filter(event=>event.kind==='ask').map(e=>[e.id,e]));
    for(const item of requests.values()){
      item.jobs.sort((a,b)=>b.updated-a.updated||stages[b.phase]-stages[a.phase]);
      const models=new Map();
      for(const j of item.jobs)if(!models.has(j.model))models.set(j.model,j);
      const origin=here(item)?asks.get(item.request):null;
      item.thread=origin?.thread||'';
      const order=(origin?.targets||state?.models||[]).map(model=>model.id);
      item.targets=[...models.values()].sort((a,b)=>order.indexOf(a.model)-order.indexOf(b.model)||a.model.localeCompare(b.model));
      for(const j of item.jobs){
        const sameName=item.targets.some(other=>other.model!==j.model&&other.label===j.label&&other.remote===j.remote);
        const currentModel=state?.models?.find(m=>m.id===j.model&&m.name===j.label);
        const distinct=currentModel&&!state.models.some(m=>m.id!==j.model&&m.name===j.label&&m.model===currentModel.model);
        j.caption=sameName?j.label+' · '+(distinct?currentModel.model:j.model.slice(0,6)):j.label;
      }
    }
    return [...requests.values()].sort((a,b)=>b.updated-a.updated);
  }

  let ballotRevision='',ballotTimer,ballotRun=0;
  function refreshDecisions(){
    if(!visible)return;
    const requests=items.filter(item=>item.jobs.some(job=>job.screen))
      .map(({board,request})=>({board,request}));
    const stamp=JSON.stringify([Math.max(state?.rev||0,box?.rev||0),requests]);
    if(stamp===ballotRevision)return;
    ballotRevision=stamp;
    const run=++ballotRun;
    clearTimeout(ballotTimer);
    if(!requests.length){decisions.clear();return;}
    // Coalesce the board and dashboard notifications for a single change.
    ballotTimer=setTimeout(async()=>{
      let result;
      try{result=await call('task_decisions',{requests});}
      catch{result=requests.map(r=>({...r,status:'unavailable'}));}
      if(run!==ballotRun||!visible)return;
      if(result.length===decisions.size&&result.every(r=>decisions.get(keyOf(r))===r.status))return;
      decisions.clear();
      for(const row of result)decisions.set(keyOf(row),row.status);
      renderKey='';render();
    },60);
  }

  function summary(item){
    if(item.jobs.some(j=>j.consensus))return 'Итог согласован';
    if(permission(item))return 'Нужно разрешение';
    if(active(item))return item.jobs.some(j=>j.phase!=='initial')?'Согласование':'В работе';
    const failed=item.jobs.find(j=>j.state!=='completed');
    if(failed)return failed.state==='cancelled'?'Отменено':'Не завершено';
    if(item.jobs.some(j=>j.phase!=='initial'))return 'Нет согласия';
    if(item.jobs[0].task==='variant')return 'Предложение';
    if(item.jobs[0].task==='code')return 'Изменение кода';
    return item.targets.length>1?'Два ответа':'Ответ готов';
  }
  function assistantMark(index){
    const mark=el('span','aq-mini aq-tone-'+(index?2:0));
    mark.append(icon('sparkles'));
    return mark;
  }
  function status(job){
    if(!job)return quiet('—');
    const info=stack(raw(job.caption,'b'),quiet(job.step));
    const mark=el('i','aq-signal '+(job.state==='completed'?'aq-ok':job.finished?'aq-warn':'aq-busy'));
    if(job.state==='completed')mark.append(icon('check-check'));
    mark.setAttribute('aria-hidden','true');
    const node=line(mark,info);node.classList.add('aq-status');
    return node;
  }
  function row(item){
    const j=item.jobs[0],issue=stack(raw(j.title,'strong'),raw(projectLabel(item.board)+(j.screen?' · '+j.screen:''),'small'));
    const question=line(projectMark(item.board),issue);
    question.classList.add('aq-name');
    const cell=button('',()=>{
      selection=item.key;renderKey='';render();
      if(innerWidth<680)details.scrollIntoView({block:'start'});
    },'aq-columns aq-request');
    cell.dataset.request=item.key;
    cell.setAttribute('aria-pressed',String(item.key===selection));
    const outcome=el('span','aq-outcome',summary(item));
    if(item.jobs.some(job=>job.consensus))outcome.classList.add('aq-agreed');
    const decision=decisions.get(item.key);
    const label=el('span','aq-open',decisionLabels[decision]||(j.screen?'…':'—'));
    if(resolved(item))label.classList.add('aq-agreed');
    label.append(toolIcon('chevron-right'));
    cell.append(question,status(item.targets[0]),status(item.targets[1]),outcome,label);
    return cell;
  }

  function render(){
    if(!visible)return;
    const previous=container.scrollTop;
    const key=JSON.stringify([index,selection,state?.jobs,state?.models,box?.jobs,box?.projects,state?.room?.role,state?.room?.state]);
    if(renderKey!==key){
      renderKey=key;items=collect();
      for(const [n,b] of filterButtons.entries()){
        b.setAttribute('aria-pressed',String(index===n));
        b.lastChild.textContent=String(items.filter(groups[n][1]).length);
      }
      const filtered=items.filter(groups[index][1]);
      if((index===2||index===3)&&!decisions.size&&items.some(r=>r.jobs.some(j=>j.screen))){
        // Keep the selected question when reopening a decision filter while the live votes load.
        table.hidden=true;
        generation++;detailKey='';
        details.replaceChildren(quiet('Загружаем задание…'));
        return;
      }
      if(!filtered.find(i=>i.key===selection))selection=(filtered.find(here)||filtered[0])?.key||'';
      const focus=document.activeElement?.closest('.aq-request')?.dataset.request;
      table.hidden=!filtered.length;
      body.replaceChildren(...filtered.map(row));
      if(focus){
        const next=[...body.children].find(btn=>btn.dataset.request===focus)||body.querySelector('[aria-pressed=true]')||filterButtons[index];
        next.focus({preventScroll:true});
      }
      container.scrollTop=previous;
    }
    const chosen=items.find(r=>r.key===selection);
    const next=JSON.stringify([chosen,!!items.length,index,state?.room?.role,state?.room?.state,state?.rules,chosen&&projectLabel(chosen.board)]);
    if(next===detailKey)return;
    detailKey=next;generation++;
    if(chosen){
      if(details.dataset.request!==chosen.key)details.replaceChildren(quiet('Загружаем задание…'));
      details.dataset.request=chosen.key;
      const serial=generation;
      selected(chosen,serial).catch(err=>{
        if(serial===generation){
          detailKey='';details.replaceChildren(el('p','at-problem',err.message),action('Повторить',render));
        }
      });
      return;
    }
    details.dataset.request='';
    if(!items.length){
      const start=stack(el('h2','','Заданий пока нет'),
        quiet('Задайте вопрос о выбранном экране или запустите разбор нескольких проектов.'));
      if(editable(state?.room))start.append(button('Спросить ИИ',()=>ui.ask(),'aq-primary'));
      details.replaceChildren(start);
    }else details.replaceChildren(quiet('В этой группе нет заданий.'),action('Показать все',()=>filterButtons[0].click()));
  }

  function historyDialog(){
    const modal=ui.dialog('История заданий','aq-modal'),list=el('div','aq-history');
    const ordered=items.flatMap(item=>item.jobs).sort((a,b)=>b.updated-a.updated);
    for(const job of ordered){
      const b=button('',()=>{modal.close();return openJob(job);},'aq-history-job');
      b.append(raw(job.title,'strong'),raw(projectLabel(job.board)+' · '+job.caption),
        line(quiet(phaseNames[job.phase]),quiet(job.step),clock(job.updated)));
      list.append(b);
    }
    if(!items.length)list.append(quiet('Заданий пока нет'));
    modal.append(list);modal.showModal();
  }

  function participant(job,index){
    const b=button('',()=>openJob(job),'aq-participant');
    b.dataset.job=job.id;
    b.append(assistantMark(index),raw(job.caption,'b'),quiet(job.remote?'На Mac коллеги':'Этот Mac'));
    if(job.state==='permission'&&!job.remote)b.append(el('strong','','Проверить запрос'));
    else if(!job.finished)b.append(el('strong','','Управление заданием'));
    else b.title=window.atlasLanguage.t('Открыть задание');
    b.append(toolIcon('chevron-right'));
    return b;
  }

  function outcome(item,request,answers,draft,reviews){
    const block=el('section','aq-outcome-panel');
    const discuss=action('Обсудить',()=>ui.navigate(item.board,'chat',item.request));
    discuss.prepend(icon('messages-square'));
    const trail=line(projectMark(item.board),raw(projectLabel(item.board),'small'));
    if(request.anchor?.title)trail.append(toolIcon('chevron-right'),raw(request.anchor.title,'small'));
    trail.classList.add('aq-trail');
    const head=line(stack(trail,raw(request.question,'h2')),discuss);head.classList.add('aq-task-head');
    const info=line(el('span','',summary(item)),clock(item.updated));
    block.append(head,info);
    const participants=el('div','aq-participants');
    for(const [index,job] of item.targets.entries()){
      const answer=answers.find(a=>a.model===job.model),column=stack(participant(job,index));
      if(answer)column.append(raw(answer.text,'p','aq-answer'));
      else column.append(quiet(job.step));
      const review=reviews.find(r=>r?.model===job.model&&!r.approved);
      if(review){
        const note=stack(el('strong','','Нет согласия'),raw(review.text,'p','aq-answer'));
        note.classList.add('aq-proposal');column.append(note);
      }
      participants.append(column);
    }
    block.append(participants);
    if(draft?.text){
      const agreed=item.jobs.some(j=>j.consensus);
      const conclusion=stack(el('strong','',agreed?'Общий ответ':'Черновик без подтверждения'),raw(draft.text,'p'));
      conclusion.classList.add(agreed?'aq-joint':'aq-proposal');
      block.append(conclusion);
    }
    const actions=line();
    if(here(item)&&editable(state?.room)){
      if(request.mode==='both'&&request.job.task==='reply'&&answers.length===2){
        const targets=item.targets.map(j=>j.model);
        actions.append(action('Собрать общий ответ',()=>ui.ask({
          mode:'consensus',text:request.question,anchor:request.anchor,targets,thread:item.thread
        })));
      }
      info.append(action('Новый вопрос',()=>ui.ask({anchor:request.anchor,thread:item.thread})));
    }
    if(actions.childElementCount)block.append(actions);
    return block;
  }

  function showShots(){
    try{return !JSON.parse(localStorage.getItem('atlas-home-prefs')||'{}').privacy;}
    catch{return false;}
  }

  const resize=new ResizeObserver(entries=>{
    for(const entry of entries){
      const frame=entry.target.firstElementChild;
      frame.style.transform='scale('+entry.contentRect.width/Number(frame.width)+')';
    }
  });

  function screenPreview(item,s,index,pkg){
    const card=el('div','aq-screen');
    const label=line(el('b','',index?'B':'A'),raw(s.title||s.id,'strong'));
    if(here(item)){
      const expand=button('',()=>{
        ui.mode('canvas');
        if(!window.atlasCanvas.focus(s.id))tell('Элемент не найден в этой версии экрана.');
      },'aq-expand');
      expand.setAttribute('aria-label','Показать экран');expand.title=s.title||s.id;
      expand.append(icon('maximize-2'));label.append(expand);
    }
    card.append(label);
    if(!showShots())return card;
    const frame=rawNode('iframe'),view=el('div','aq-cover');
    view.inert=true;frame.setAttribute('sandbox','');frame.tabIndex=-1;
    frame.setAttribute('aria-hidden','true');frame.title=s.title||s.id;
    // A peer may not have this revision yet. Never substitute today's board for a historical answer.
    const saved=pkg?.screens.find(screen=>screen.id===s.id&&pkg.files[screen.file]===s.html);
    frame.width=saved?.width||800;frame.height=saved?.height||500;
    view.style.aspectRatio=frame.width+'/'+frame.height;
    frame.srcdoc=saved?source(saved,false,pkg):source({file:'snapshot.html'},false,{files:{'snapshot.html':s.html}});
    view.append(frame);card.append(view);
    return card;
  }

  function reference(item,request,pkg){
    const anchor=request.anchor||{},screens=request.materials?.screens||[];
    const heading=line(el('h2','',screens.length?'Экраны в запросе':'Контекст задания'),action('На холст',()=>{
      if(!here(item))return ui.navigate(item.board,'canvas','',anchor);
      ui.mode('canvas');
      if(anchor.id&&!window.atlasCanvas.focus(anchor.id,anchor.selector))tell('Элемент не найден в этой версии экрана.');
    }));
    const panel=stack(heading);
    panel.classList.add('aq-context');
    if(!screens.length){
      panel.append(quiet('Без выбранного экрана'));
      if(here(item)&&editable(state?.room))panel.append(action('Записать решение',()=>ui.decision(null)));
      return panel;
    }
    const pair=el('div','aq-pair');
    for(const [index,screen] of screens.slice(0,2).entries())pair.append(screenPreview(item,screen,index,pkg));
    panel.append(pair);
    if(here(item)&&anchor.ids?.length===2){
      const compare=action('Сравнить на холсте',()=>{
        ui.mode('canvas');
        if(!window.atlasCanvas.compare(...anchor.ids))tell('Один из вариантов больше недоступен.');
      });
      compare.prepend(icon('git-compare-arrows'));
      heading.children[1].before(compare);
    }
    return panel;
  }

  async function selected(item,serial){
    const first=item.jobs.find(j=>j.phase==='initial')||item.jobs[0];
    const getResult=job=>call('result',{board:item.board,id:job.id});
    const request=await getResult(first);
    if(serial!==generation)return;
    const draftJob=item.jobs.find(j=>j.phase==='draft');
    const version=request.anchor?.snapshot;
    const checks=item.jobs.some(j=>j.consensus)?[]:item.jobs.filter(j=>j.phase==='check'&&j.state==='completed');
    const [answers,draft,pkg,reviews]=await Promise.all([
      request.mode==='both'||request.mode==='consensus'?
        call('opinions',{board:item.board,id:item.request}).then(data=>data.answers):
        [request.published].filter(a=>a?.kind==='answer'),
      draftJob?getResult(draftJob).then(result=>result.published):null,
      version&&showShots()?call('previous',{board:item.board,version}).then(s=>s.package).catch(()=>null):null,
      Promise.all(checks.map(job=>getResult(job).then(result=>result.published)))
    ]);
    if(serial!==generation)return;
    const left=outcome(item,request,answers,draft,reviews);
    const right=reference(item,request,pkg);
    const focused=document.activeElement?.dataset.job;
    resize.disconnect();details.replaceChildren(left,right);
    for(const view of right.querySelectorAll('.aq-cover'))resize.observe(view);
    if(focused)Array.from(left.querySelectorAll('[data-job]')).find(el=>el.dataset.job===focused)?.focus({preventScroll:true});
    const screens=request.materials?.screens?.slice(0,2).filter(s=>s.version&&request.anchor?.ids?.includes(s.id));
    if(here(item)&&screens?.length){
      const target=el('div','ws-vote');
      right.append(target);ui.ballots(target,screens);
    }
  }

  function targets(){
    const projects=new Map();
    projects.set(current(),projectName(current()));
    for(const entry of box?.projects||[]){
      const room=box.rooms?.find(room=>room.board===entry.board);
      if(entry.role!=='viewer'&&editable(room)&&entry.board!==current())projects.set(entry.board,entry.title);
    }
    if(!editable(state?.room))projects.delete(current());
    return projects;
  }

  function selectedAnchor(board,state){
    const s=board===current()?ui.selection():null;
    if(s?.id)return {id:s.id,ids:s.ids?.length?s.ids:[s.id],label:s.element?.label||s.title,selector:s.element?.selector||''};
    const target=state.feed.findLast(e=>e.anchor?.id)?.anchor;
    return target?{id:target.id,ids:target.ids,selector:target.selector,label:target.label}:null;
  }
  function modelName(config){
    const place=window.atlasLanguage.t(config.remote?'На Mac коллеги':config.external?'Внешний сервис':'Этот Mac');
    return [config.name,config.model===config.name?'':config.model,place].filter(Boolean).join(' · ');
  }
  async function prepareBoard(entry,reset,serial){
    const board=entry.board;
    const project=await call('state',{board});
    if(!entry.picker.isConnected||!entry.check.checked||serial!==entry.serial)return;
    const available=project.models.filter(m=>m.actions.includes('reply'));
    entry.anchor=selectedAnchor(board,project);
    entry.picker.replaceChildren();
    if(!editable(project.room))throw Error('Нет права менять этот проект.');
    if(project.room)entry.picker.append(quiet('Вопрос и его материалы увидит коллега в общем проекте.'));
    if(entry.anchor){
      const choice=el('label','aq-check'),input=el('input');input.type='checkbox';input.checked=true;
      choice.append(input,el('span','','Включить экраны'),raw(entry.anchor.label||entry.anchor.id));
      input.onchange=reset;entry.picker.append(choice);entry.include=input;
    }else entry.picker.append(quiet('Без выбранного экрана'));
    if(!available.length){
      entry.picker.append(quiet('Нет доступных помощников для ответа.'),button('Настроить помощников',()=>{
        const modal=entry.picker.closest('dialog');
        modal.close();return ui.preferences('helpers',{id:board});
      },'at-line'));
      return;
    }
    entry.inputs=available.map(m=>{
      const choice=el('label','aq-check'),input=el('input');input.type='checkbox';input.value=m.id;
      choice.append(input,raw(modelName(m)));entry.picker.append(choice);
      input.onchange=()=>{
        if(input.checked&&entry.mode.value==='single'){
          for(const other of entry.inputs)if(input!==other)other.checked=false;
        }
        reset();
      };
      return input;
    });
    selectDefaults(entry);
  }

  function selectedMode(mode){return mode.value==='single'?1:2;}
  function selectDefaults(entry){
    const count=selectedMode(entry.mode);
    const inputs=entry.inputs||[];
    // Keep an explicit assistant choice when switching between two answers and a joint answer.
    const ordered=inputs.filter(i=>i.checked).concat(inputs.filter(i=>!i.checked));
    for(const [k,input] of ordered.entries())input.checked=k<count;
  }
  function materials(data,board,mode){
    const details=el('details','at-source');
    details.append(el('summary','','Полный контекст'),raw(JSON.stringify(data.context,null,2),'pre'));
    const heading=line(raw(projectLabel(board),'strong'),quiet('Максимум вызовов: '+costs[mode]));
    const targets=data.targets.map((m,i)=>{
      const row=line(assistantMark(i),raw(modelName(m)));
      row.classList.add('aq-destination');return row;
    });
    const sizes=line(el('span','','Экранов: '+data.context.screens.length),
      el('span','','Сообщений: '+data.context.messages.length),el('span','','Решений: '+data.context.decisions.length),
      el('span','','Комментариев: '+(data.context.comments?.length||0)));
    const label=el('label','aq-check'),check=el('input');check.type='checkbox';
    label.append(check,el('span','','Разрешаю отправку для проекта'),raw(projectLabel(board)));
    const panel=stack(heading,...targets,sizes),status=el('p');
    if(data.context.screens.length)panel.append(raw(data.context.screens.map(s=>s.title||s.id).join(' · ')));
    panel.append(details,label);
    status.setAttribute('role','status');
    panel.classList.add('aq-request-preview');
    panel.append(status);
    return {panel,check,status};
  }
  async function batch(){
    const modal=ui.dialog('Параллельный разбор','aq-modal aq-batch');
    const question=el('textarea'),mode=el('select'),editor=el('div','aq-stack');
    question.maxLength=12000;question.rows=3;
    question.setAttribute('aria-label','Вопрос для проектов');
    mode.setAttribute('aria-label','Формат');
    for(const [id,title] of Object.entries(modeNames))mode.add(new Option(title,id));
    const list=el('div','aq-board-list'),preview=el('div','aq-stack');
    const error=el('p','at-problem'),cost=el('p','aq-cost');
    error.setAttribute('role','alert');cost.setAttribute('aria-live','polite');
    let revision=0,prepared=[],entries=[],sent=false;
    const selected=()=>entries.filter(e=>e.check.checked);
    const submit=button('Отправить запросы',confirm,'at-primary');
    const inspect=button('Проверить запросы',review,'at-primary');
    const revise=button('Изменить выбор',()=>{
      reset();question.focus();modal.scrollTop=0;
    },'at-line');
    const retry=button('Повторить проверку',()=>{
      sent=false;revise.disabled=false;retry.hidden=true;reset();return review();
    },'at-line');
    retry.hidden=true;
    const tools=line(revise,submit);
    function reset(){
      revision++;prepared=[];error.textContent='';submit.disabled=true;
      editor.hidden=false;preview.hidden=tools.hidden=true;
      preview.replaceChildren();updateCost();
    }
    function updateCost(){
      const count=selected().length;
      cost.replaceChildren(line(el('span','',modeNames[mode.value]),el('span','','Проектов: '+count),
        el('strong','','Максимум вызовов: '+count*costs[mode.value])));
      cost.append(quiet('Возможны расходы у поставщика. У каждого проекта отдельный контекст.'));
      inspect.disabled=!count||!question.value.trim()||selected().some(e=>e.loading);
    }
    function choose(entry){
      const serial=++entry.serial;
      reset();entry.inputs=[];entry.include=null;entry.anchor=null;
      entry.picker.hidden=!entry.check.checked;
      if(entry.picker.hidden)return;
      entry.loading=true;entry.picker.replaceChildren(quiet('Загружаем…'));updateCost();
      prepareBoard(entry,reset,serial).catch(err=>{
        if(serial===entry.serial)entry.picker.replaceChildren(el('p','at-problem',err.message));
      }).finally(()=>{
        if(serial===entry.serial){entry.loading=false;updateCost();}
      });
    }
    async function review(){
      const stamp=++revision;
      try{
        error.textContent='';
        const requests=selected().map(entry=>{
          const models=entry.inputs.filter(i=>i.checked).map(i=>i.value);
          if(entry.loading||models.length!==selectedMode(mode)){
            const message=window.atlasLanguage.t('Выберите нужное количество разных помощников.');
            throw Error(projectLabel(entry.board)+' · '+message);
          }
          return {board:entry.board,task:'reply',mode:mode.value,text:question.value.trim(),language:document.documentElement.lang,
            models,anchor:entry.include?.checked?entry.anchor:null};
        });
        const rows=await Promise.all(requests.map(async args=>{
          const data=await call('preview',args);
          return {...materials(data,args.board,args.mode),args:{...args,version:data.version,confirmed:true}};
        }));
        if(revision!==stamp||!modal.open)return;
        prepared=rows;
        preview.append(raw(question.value.trim(),'strong'));
        for(const target of rows){
          preview.append(target.panel);
          target.check.onchange=()=>{submit.disabled=!rows.every(t=>t.check.checked);};
        }
        editor.hidden=true;preview.hidden=tools.hidden=false;modal.scrollTop=0;
        rows[0].check.focus({preventScroll:true});
      }catch(err){
        if(revision===stamp)error.textContent=err.message;
      }
    }
    async function confirm(){
      if(sent||!prepared.length||prepared.some(t=>!t.check.checked))return;
      sent=true;submit.disabled=revise.disabled=true;
      const list=prepared.slice();
      for(const row of list){
        row.check.disabled=true;row.status.textContent='Отправляем…';
      }
      await Promise.all(list.map(async row=>{
        try{
          const answer=await call('ask',row.args);
          row.status.textContent='Запрос отправлен';row.status.className='at-success';
          const entry=entries.find(e=>e.board===row.args.board);
          entry.check.checked=false;entry.check.disabled=true;entry.picker.hidden=true;
          entry.check.parentElement.append(quiet('Отправлено'));
          if(current()===row.args.board){index=0;selection=JSON.stringify([row.args.board,answer.id]);}
        }catch(err){
          row.status.textContent=err.message;row.status.className='at-problem';
          // Only a rejected preview is safe to retry. A lost response may have queued the job.
          row.stale=err.message==='Контекст изменился. Откройте его заново.';
        }
      }));
      tools.hidden=true;
      if(selected().length&&list.filter(row=>row.stale).length===selected().length){
        retry.hidden=false;error.textContent='Нужна новая проверка. Успешные запросы не повторятся.';
      }
      await Promise.all([ui.updateBoard(),ui.dashboard()]);
    }

    editor.append(el('strong','','Вопрос для проектов'),question,el('strong','','Формат'),mode,
      quiet('Выберите проекты и помощников. Состав материалов можно проверить до отправки.'),list,inspect);
    question.oninput=reset;
    mode.onchange=()=>{entries.forEach(selectDefaults);reset();};
    modal.append(cost,editor,preview,error,tools,retry);
    reset();modal.showModal();question.focus();
    try{
      box=await ui.dashboard();
      if(!modal.open)return;
      for(const board of targets().keys()){
        const check=el('input'),label=el('label','aq-check'),picker=el('div','aq-picker');
        check.type='checkbox';check.checked=board===current();picker.hidden=!check.checked;
        label.append(check,raw(projectLabel(board),'strong'));
        if(board===current())label.append(quiet('Этот проект'));
        const entry={board,mode,check,picker,serial:0};entries.push(entry);
        check.onchange=()=>choose(entry);
        list.append(stack(label,picker));
        if(check.checked)choose(entry);
      }
      if(!entries.length)list.append(quiet('Нет проектов с правом редактирования.'));
      updateCost();
    }catch(err){error.textContent=err.message;}
  }

  build();
  return {
    update(next,overview){state=next;box=overview||box;render();refreshDecisions();},
    show(){visible=true;renderKey=detailKey='';render();refreshDecisions();},
    focusRequest(id){
      index=0;selection=keyOf({board:current(),request:id});renderKey='';render();
    },
    hide(){
      visible=false;generation++;resize.disconnect();
      clearTimeout(ballotTimer);ballotRun++;ballotRevision='';decisions.clear();
      details.replaceChildren();details.dataset.request='';
    },
    async locate(id){
      if(!id)return;
      const match=items.find(item=>item.board===current()&&item.jobs.some(j=>j.id===id));
      if(match){index=0;selection=match.key;renderKey='';render();}
      return ui.job(id);
    }
  };
};
