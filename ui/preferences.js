'use strict';

window.atlasPreferences = (() => {
  const tabs = {
    profile: 'Мой профиль', appearance: 'Вид и управление',
    ...(typeof window.webkit?.messageHandlers?.atlasUpdates?.postMessage==='function'?{updates:'Обновления'}:{}),
    helpers: 'Мои помощники', model: 'Добавление модели',
    access: 'Права на этом Mac', limits: 'Контекст и лимиты', notifications: 'Уведомления и данные',
    internet: 'Через интернет', servers: 'Служба обмена', direct: 'Напрямую между Mac', devices: 'Приглашение и устройства',
    decisions: 'Правила решений', auto: 'Автоучастие в ветке', repository: 'Репозиторий и инструменты'
  };
  const projectTabs = new Set(['access', 'limits', 'devices', 'decisions', 'auto', 'repository']);
  const modelKinds = {codex:'Codex CLI', claude:'Claude Code', openai:'OpenAI и совместимые API', anthropic:'Anthropic', ollama:'Ollama'};
  const roles = {owner:'Владелец', editor:'Редактор', viewer:'Наблюдатель'};
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  function literal(control){
    control.setAttribute('data-no-i18n','');
    return control;
  }
  function group(cls, ...children) {
    const box = node('div', cls);
    box.append(...children);
    return box;
  }
  function button(text, action, cls='') {
    const b = node('button', cls, text);
    b.type = 'button';
    b.onclick = () => execute(action);
    return b;
  }
  function input(value='', type='text', props={}) {
    return Object.assign(node('input'), {type, value, autocomplete:'off'}, props);
  }
  function choice(options, value) {
    const control = node('select');
    for (const [key,label] of Object.entries(options)) control.add(new Option(label,key));
    if (value !== undefined) control.value = value;
    return control;
  }
  function toggle(value) {
    const control = input('1','checkbox',{checked:!!value});
    control.setAttribute('role','switch');
    return control;
  }
  function field(name, control, hint) {
    const label = node('label','ap-field');
    label.append(node('span','',name),control);
    if (hint) label.append(node('small','',hint));
    control.setAttribute('aria-label',name);
    return label;
  }
  function row(name, control, hint, raw=false) {
    const copy = group('ap-copy',node('strong','',name));
    if(raw)literal(copy.firstElementChild);
    if(hint instanceof Node)copy.append(hint);
    else if (hint) copy.append(node('small','',hint));
    const box = node(control.matches('input,select,textarea')?'label':'div','ap-row');
    if (box.tagName==='LABEL') control.setAttribute('aria-label',name);
    box.append(copy,control);
    return box;
  }
  const note = text => node('p','ap-note',text);
  const title = text => node('h3','ap-section',text);
  const primary = (label,run) => button(label,run,'ap-primary');
  const dialog = node('dialog','atlas-preferences');
  dialog.id='atlasPreferences';
  dialog.setAttribute('aria-labelledby','ap-heading');
  const rail = node('nav','ap-rail');
  rail.setAttribute('aria-label','Разделы настроек');
  const heading = node('h2','', 'Настройки');
  heading.id='ap-heading';heading.tabIndex=-1;
  const compact = choice(tabs);
  compact.setAttribute('aria-label','Раздел настроек');
  const form = node('form','ap-content'), actions=group('ap-actions'), status=node('p','ap-status');
  const feedback=group('ap-question'), footer=group('ap-footer',status,actions,feedback);
  feedback.hidden=true;
  const close=button('Закрыть',()=>leave(()=>dialog.close()),'ap-close');
  const top=group('ap-top',heading,compact,close);
  const body=group('ap-pane',top,form,footer);
  const railButtons=new Map();
  let tab, board, context, data, modelId, editing, busy=false, dirty=false, errorField;
  let cancelQuestion=null;
  const show = (message='', error=false) => {
    if(error)for(const field of form.querySelectorAll('input[type=password]')){
      if(field.value)message=message.replaceAll(field.value,'••••');
    }
    status.setAttribute('role',error?'alert':'status');
    status.classList.toggle('ap-error',error);
    status.textContent=message;
  };
  const api=(action,fields={})=>window.atlasHost.api('team',{action,board,...fields});
  const settings=()=>api('settings',context.thread ? {thread:context.thread} : {});
  const project=()=>data.projects?.find(p=>p.board===board);
  const boardName=()=>project()?.title||'Текущий проект';
  const refresh=()=>window.dispatchEvent(new Event('atlas-dashboard-refresh'));
  async function execute(job) {
    if(busy)return;
    try {
      const result=job();
      if(!result?.then)return;
      busy=true;dialog.setAttribute('aria-busy','true');
      const focus=document.activeElement;
      if(focus?.matches('button'))focus.disabled=true;
      form.inert=true;rail.inert=true;actions.inert=true;compact.disabled=true;
      try{await result;}
      finally{
        busy=false;dialog.removeAttribute('aria-busy');
        form.inert=false;rail.inert=false;actions.inert=false;compact.disabled=false;
        if(focus?.matches('button'))focus.disabled=false;
        if(dialog.open){
          if(errorField?.isConnected)errorField.focus();
          else if(focus?.isConnected&&dialog.contains(focus))focus.focus({preventScroll:true});
          else heading.focus({preventScroll:true});
        }
        errorField=null;
      }
    }catch(error){show(error.message||'Не удалось выполнить действие. Повторите попытку.',true);}
  }
  function question(message, label, job) {
    const previous=document.activeElement;
    const dismiss=()=>{
      cancelQuestion=null;feedback.hidden=true;feedback.replaceChildren();
      form.inert=false;rail.inert=false;actions.hidden=false;compact.disabled=false;
      if(previous?.isConnected)previous.focus();
    };
    const cancel=button('Отмена',dismiss),copy=node('p','',message);
    copy.id='ap-confirmation';cancel.setAttribute('aria-describedby',copy.id);
    feedback.replaceChildren(copy,cancel,button(label,()=>{dismiss();return job();},'ap-danger'));
    cancelQuestion=dismiss;feedback.hidden=false;
    form.inert=true;rail.inert=true;actions.hidden=true;compact.disabled=true;cancel.focus();
  }
  function leave(job) {
    if(cancelQuestion){cancelQuestion();return;}
    if(!dirty)return job();
    question('Изменения в этом разделе ещё не сохранены. Отменить их?', 'Не сохранять',()=>{dirty=false;return job();});
  }
  function navigate(next, model=null) {
    return leave(()=>{editing=model;tab=next;render();heading.focus({preventScroll:true});});
  }
  function toTeam(action){
    if(!window.atlasCollab)throw Error('Совместная работа сейчас недоступна.');
    let server;
    if(tab==='internet')server=data.internet?.url;
    if(tab==='direct')server=data.direct.url;
    if(tab==='servers')server=context.server||data.servers.find(s=>s.owner&&!s.direct&&!s.internet)?.url;
    const item={id:board,path:project()?.path||context.path,server};
    return leave(()=>{dialog.close();window.atlasCollab.open(action,action==='join'?undefined:item);});
  }
  function submit(label, job, ...extra) {
    const save=node('button','ap-primary',label);save.type='submit';save.setAttribute('form',form.id);
    actions.append(...extra,save);
    form.onsubmit=e=>{e.preventDefault();execute(job);};
  }
  function preview(describe) {
    const output=node('p','ap-preview');
    output.setAttribute('role','status');
    const update=()=>{output.textContent=describe();};
    form.addEventListener('input',update,{signal:pageEvents.signal});
    update();form.append(output);
  }
  function valid(control,message){
    control.setCustomValidity(message);
    if(message){errorField=control;control.reportValidity();return false;}
    return true;
  }
  let pageEvents=new AbortController();
  form.id='ap-form';
  form.addEventListener('input',event=>{
    event.target.setCustomValidity?.('');
    if(!event.target.hasAttribute('data-instant')){dirty=true;show();}
  });
  form.addEventListener('submit',e=>e.preventDefault());
  compact.onchange=()=>{
    const next=compact.value;compact.value=tab;execute(()=>navigate(next));
  };
  for (const [key,label] of Object.entries(tabs)){
    if(key==='profile'||key==='internet')rail.append(node('h3','',key==='profile'?'Этот Mac':'Совместная работа'));
    const control=button(label,()=>navigate(key));
    railButtons.set(key,control);rail.append(control);
  }
  dialog.append(rail,body);
  dialog.oncancel=e=>{e.preventDefault();execute(()=>leave(()=>dialog.close()));};
  dialog.onclose=()=>{
    if(dialog.open)return;
    pageEvents.abort();form.onsubmit=null;form.replaceChildren();actions.replaceChildren();feedback.replaceChildren();
    data=null;editing=null;cancelQuestion=null;dirty=false;
  };
  async function load(message='') {
    show('Загружаем настройки…');
    try{data=await settings();}
    catch(error){
      data=null;
      form.replaceChildren(note('Не удалось получить настройки этого Mac.'));
      actions.replaceChildren(primary('Повторить',()=>load()));
      throw error;
    }
    render();show(message);
    window.dispatchEvent(new CustomEvent('atlas-preferences',{detail:data.profile}));
  }
  async function save(action, payload, message='Изменения сохранены', next=tab) {
    show('Сохраняем…');
    const result=await api(action,payload);
    dirty=false;tab=next;editing=null;
    if(action==='model_save')modelId=result.id;
    if(action==='model_remove')modelId='';
    if(action==='pair')context.server=result.url||payload.url;
    refresh();
    await load(message);
  }
  function selectProject(){
    const projects=data.projects||[];
    if(!projects.length&&!board){
      form.append(note('Откройте или создайте проект в библиотеке. Его настройки появятся здесь.'));
      return false;
    }
    const picker=choice(Object.fromEntries([['','Выберите проект'],...projects.map(p=>[p.board,p.title])]),board);
    if(board&&!project())picker.add(new Option(boardName(),board,true,true));
    for(const option of picker.options)if(option.value)literal(option);
    picker.setAttribute('data-instant','');
    picker.onchange=()=>{
      const next=picker.value;picker.value=board;
      execute(()=>leave(()=>{
        board=next;context={path:project()?.path};return load();
      }));
    };
    form.append(row('Проект',picker,project()?.role ? roles[project().role] : ''));
    return !!board;
  }
  function render(){
    pageEvents.abort();pageEvents=new AbortController();
    compact.value=tab;
    for(const [key,control] of railButtons)control.setAttribute('aria-current',tab===key?'page':'false');
    heading.textContent=tab==='model'&&editing?'Настроить помощника':tabs[tab];
    form.replaceChildren();actions.replaceChildren();form.onsubmit=null;form.scrollTop=0;show();dirty=false;
    if(!data){actions.append(primary('Повторить',()=>load()));return;}
    if(projectTabs.has(tab)&&!selectProject())return;
    if(projectTabs.has(tab)&&tab!=='devices'&&data.room&&
       (data.room.role==='viewer'||!['active','invited','inviting'].includes(data.room.state))){
      form.append(note(data.room.role==='viewer'?'Для изменения настроек нужен доступ редактора. Обратитесь к владельцу проекта.':'Сначала проверьте доступ к проекту в разделе «Приглашение и устройства».'));
      actions.append(button('Приглашение и устройства',()=>navigate('devices')));return;
    }
    const updates=()=>window.atlasUpdates.preferences(form,actions,pageEvents.signal);
    const screens={profile,appearance,updates,helpers,model:modelForm,access:policy,limits:policy,notifications,internet,servers,direct,devices,decisions,auto,repository};
    screens[tab]();
  }
  function open(section='profile',id='',details={}){
    return execute(()=>leave(()=>{
      tab=Object.hasOwn(tabs,section)?section:'profile';board=id||'';context=details||{};modelId='';editing=null;
      if(!dialog.isConnected)document.body.append(dialog);
      heading.textContent=tabs[tab];
      if(!dialog.open)dialog.showModal();
      heading.focus({preventScroll:true});
      return load();
    }));
  }
  function profile(){
    const name=input(data.profile.name||'','text',{maxLength:80,required:true});
    const cursor=toggle(data.profile.show_cursor);
    form.append(note('Участники увидят это имя в обсуждениях и рядом с вашим курсором.'),
      title('Этот Mac'),field('Имя в обсуждениях',name),
      row('Показывать мой курсор',cursor,'У каждого участника остаются свой масштаб и выбор кадров.'));
    submit('Сохранить профиль',()=>{
      if(valid(name,name.value.trim()?'':'Введите имя.'))return save('profile',{name:name.value.trim(),show_cursor:cursor.checked},'Профиль сохранён');
    });
  }
  function appearance(){
    const theme=choice({system:'Авто',light:'Светлая',dark:'Тёмная'});
    theme.setAttribute('data-instant','');theme.setAttribute('data-atlas-appearance','');
    window.atlasAppearance.bind(theme);
    const options=group('ap-tiles');
    for(const mode of theme.options){
      const tile=button('',()=>{theme.value=mode.value;theme.dispatchEvent(new Event('change'));},'ap-tile');
      const sample=group('ap-sample',node('i'),node('i'),node('i'));
      sample.dataset.mode=mode.value;sample.setAttribute('aria-hidden','true');
      tile.append(sample,node('span','',mode.text));options.append(tile);
    }
    const mark=()=>Array.from(options.children).forEach((tile,i)=>tile.setAttribute('aria-pressed',String(theme.selectedIndex===i)));
    mark();theme.addEventListener('change',mark);
    const language=choice({system:'Как в системе',ru:'Русский',en:'English'},window.atlasLanguage?.mode||'system');
    language.setAttribute('data-instant','');language.setAttribute('data-atlas-language','');language.disabled=!window.atlasLanguage;
    language.onchange=()=>execute(async()=>{
      const next=language.value;
      window.atlasLanguage.set(next);
      await api('profile',{language:next});
      data.profile.language=next;
    });
    const reduce=choice({system:'Как в macOS',always:'Всегда',never:'Никогда'},data.profile.reduce||'system');
    const labels=choice({auto:'По масштабу',all:'Все',selected:'Только выбранные'},data.profile.labels||'auto');
    const wheel=document.getElementById('wheelZoom');
    const mode=choice({pan:'Сдвиг холста',zoom:'Масштабирование'},wheel.checked?'zoom':'pan');
    mode.setAttribute('data-instant','');
    mode.onchange=()=>{wheel.checked=mode.value==='zoom';wheel.dispatchEvent(new Event('change'));};
    form.append(note('Тема, язык и режим колеса меняются сразу. Оформление импортированных экранов сохраняется.'),
      options,row('Тема интерфейса',theme,'В режиме «Авто» оформление следует за macOS.'),row('Язык интерфейса',language,language.disabled?'Переключение языка недоступно в этой версии.':''),
      row('Уменьшить движение',reduce,'При включении переход к найденному кадру происходит сразу.'),
      row('Подписи кадров',labels),title('Навигация по холсту'),
      row('Колесо мыши',mode,'В режиме сдвига Ctrl + колесо меняет масштаб.'),
      note('Два пальца двигают холст. Щипок меняет масштаб у указателя. Esc возвращает управление из прототипа.'));
    submit('Сохранить вид',()=>save('profile',{reduce:reduce.value,labels:labels.value},'Вид и управление сохранены'));
  }
  function notifications(){
    const p=data.profile,hide=toggle(p.hide_notifications);
    const start=input(p.quiet_start||'','time'),end=input(p.quiet_end||'','time');
    form.append(note('Настройки действуют на этом Mac.'),
      row('Скрывать текст уведомлений',hide,'Оставлять сообщение о событии без содержимого обсуждения.'),
      title('Тихие часы'),group('ap-grid',field('Начало',start),field('Окончание',end)),
      note('Оставьте оба поля пустыми, чтобы отключить тихие часы.'));
    submit('Сохранить уведомления',()=>{
      if(!start.value!==!end.value||start.value&&start.value===end.value){
        const invalid=!start.value?start:end;
        valid(invalid,'Укажите начало и окончание тихих часов или очистите оба поля.');return;
      }
      return save('profile',{hide_notifications:hide.checked,quiet_start:start.value,quiet_end:end.value},'Уведомления сохранены');
    });
    for(const el of [start,end])el.oninput=()=>{start.setCustomValidity('');end.setCustomValidity('');};
    if(board&&window.currentCatalogKey?.()===board){
      const openBoardControl=id=>leave(()=>{dialog.close();document.getElementById(id).click();});
      form.append(title('Данные проекта'),
        row('Копия для показа',button('Скачать HTML',()=>openBoardControl('export')),'Только экраны и их ресурсы.'),
        row('Полный проект',button('Скачать проект',()=>openBoardControl('exportProject')),'Включает версии, заметки и комментарии.'),
        row('Предыдущие версии',button('История проекта',()=>openBoardControl('openVersions'))));
    }
  }
  function helpers(){
    form.append(note('Подключения и ключи остаются на вашем Mac. Права помощника задаются отдельно для каждого проекта.'),title('На этом Mac'));
    if(!data.models.length)form.append(note('Добавьте локальную программу, внешний API или модель Ollama.'));
    for(const m of data.models){
      const edit=button('Настроить',()=>navigate('model',m));
      edit.setAttribute('aria-label','Настроить помощника «'+m.name+'»');
      const hint=node('small','',modelKinds[m.kind]);
      if(m.model)hint.append(' · ',literal(node('span','',m.model)));
      form.append(row(m.name,edit,hint,true));
    }
    if(data.remoteModels?.length){
      form.append(title('Участники проекта'));
      for(const m of data.remoteModels)form.append(row(m.name,node('small','','Права задаёт владелец'),literal(node('small','',m.model)),true));
    }
    if(data.models.length)actions.append(button('Права на этом Mac',()=>navigate('access')));
    actions.append(primary('Добавить помощника',()=>navigate('model')));
  }
  function modelForm(){
    const m=editing||{},kind=m.kind||context.setupKind||'codex';
    const types={program:['codex','claude'],api:['openai','anthropic'],local:['ollama']};
    const labels={program:['Программа / CLI','Вход по подписке'],api:['Внешний API','Ключ поставщика'],local:['Локальная модель','Сервис на этом Mac']};
    const defaults={openai:'https://api.openai.com/v1',anthropic:'https://api.anthropic.com/v1',ollama:'http://127.0.0.1:11434'};
    const tiles=group('ap-tiles'),details=group('ap-grid'),provider=choice({});
    const name=input(m.name||'','text',{maxLength:80,required:true});
    const model=input(m.model||'','text',{maxLength:160,required:true});
    const url=input(m.url||'','url',{maxLength:1024}),path=input(m.path||'');
    const secret=literal(input('','password',{autocomplete:'new-password'}));
    const timeout=input(m.timeout||120,'number',{required:true,min:1,max:300});
    const models=literal(node('datalist'));models.id='ap-models';model.setAttribute('list',models.id);
    const explanation=note(''),result=note('');
    function showProvider(reset){
      const k=provider.value,cli=types.program.includes(k),local=k==='ollama';
      if(reset){model.value='';secret.value='';url.value='';path.value='';result.textContent='';models.replaceChildren();dirty=true;}
      if(!url.value&&!cli)url.value=defaults[k];
      secret.placeholder=m.has_secret&&m.kind===k?'Ключ сохранён. Оставьте поле пустым':'Секретный ключ';
      details.replaceChildren(field('Имя в обсуждениях',name),field(cli?'Программа на этом Mac':'Поставщик',provider));
      if(cli){
        details.append(field('Путь к программе',path,'Оставьте пустым для автоматического поиска.'));
        explanation.textContent='Войдите в программу на этом Mac. Проверка сверит параметры запуска. Доступ к модели подтвердится при первом запросе.';
      }else{
        details.append(field(local?'Адрес локального сервиса':'Адрес сервиса',url));
        if(!local)details.append(field('Секретный ключ на этом Mac',secret));
        explanation.textContent=local?'Проверка запросит список установленных моделей на этом Mac.':'Проверка запросит список моделей по выбранному адресу. Перед отправкой ключа проверьте домен.';
      }
      details.append(field('Модель',model,'Введите идентификатор или выберите после проверки.'),field('Время ожидания, с',timeout));
    }
    function selectType(type,reset){
      Array.from(tiles.children).forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.type===type)));
      provider.replaceChildren(...types[type].map(k=>new Option(modelKinds[k],k)));
      if(!reset)provider.value=kind;
      provider.disabled=type==='local';
      showProvider(reset);
    }
    for(const [type,[label,subtitle]] of Object.entries(labels)){
      const tile=button('',()=>{if(!types[type].includes(provider.value))selectType(type,true);},'ap-tile');
      tile.dataset.type=type;tile.append(node('strong','',label),node('small','',subtitle));tiles.append(tile);
    }
    selectType(Object.keys(types).find(key=>types[key].includes(kind))||'program',false);
    provider.onchange=()=>showProvider(true);
    function request(){
      const k=provider.value,cli=types.program.includes(k),cloud=types.api.includes(k);
      const config={name:name.value.trim(),kind:k,model:model.value.trim(),url:cli?'':url.value.trim(),path:cli?path.value.trim():'',timeout:timeout.valueAsNumber};
      if(m.id)config.id=m.id;
      const changed=cloud&&m.has_secret&&(m.kind!==k||m.url!==config.url);
      if(!valid(secret,changed&&!secret.value?'Для другого адреса введите новый ключ.':''))return null;
      if(!cli&&!url.reportValidity()||!timeout.reportValidity())return null;
      return cloud&&secret.value?{config,secret:secret.value}:{config};
    }
    const check=button('Проверить подключение',async()=>{
      const payload=request();if(!payload)return;
      show('Проверяем подключение…');
      const response=await api('model_check',payload);
      if(!response.ok)throw Error('Проверка подключения не пройдена.');
      const names=response.models||[];
      models.replaceChildren(...names.map(value=>new Option(value,value)));
      result.textContent=types.program.includes(provider.value)?'Программа поддерживает нужные параметры запуска.':'Сервис ответил. Доступно моделей — '+names.length+'.';
      show('Проверка завершена');
    });
    for(const c of [url,secret,path])c.oninput=()=>{secret.setCustomValidity('');result.textContent='';models.replaceChildren();};
    form.append(tiles,details,models,explanation,result);
    if(m.id)form.append(note('При смене модели или адреса ранее выданные права этого подключения сбрасываются во всех проектах.'));
    if(m.id)form.append(button('Удалить помощника',()=>question('Удалить «'+m.name+'» с этого Mac? Для новых запросов потребуется другое подключение.','Удалить помощника',()=>save('model_remove',{model:m.id},'Помощник удалён','helpers')),'ap-danger'));
    submit(m.id?'Сохранить помощника':'Добавить помощника',()=>{
      if(!valid(name,name.value.trim()?'':'Введите имя помощника.'))return;
      const payload=request();
      if(payload)return save('model_save',payload,'Подключение сохранено','helpers');
    },button('К помощникам',()=>navigate('helpers')),check);
  }
  function policy(){
    if(!data.models.length){
      form.append(note('Сначала добавьте помощника на этом Mac.'));
      actions.append(primary('Добавить помощника',()=>navigate('model')));return;
    }
    const m=data.models.find(item=>item.id===modelId)||data.models[0];
    modelId=m.id;
    const picker=literal(choice(Object.fromEntries(data.models.map(item=>[item.id,item.name])),m.id));
    picker.setAttribute('data-instant','');
    picker.onchange=()=>{
      const next=picker.value;picker.value=m.id;
      execute(()=>leave(()=>{modelId=next;render();}));
    };
    form.append(row('Помощник',picker,'Только владелец этого Mac может изменять локальные разрешения.'));
    const grant=data.permissions?.[m.id]||{};
    const pending=tab==='access'?permissionFields(grant):limitFields(grant);
    submit(tab==='access'?'Сохранить права':'Сохранить лимиты',async()=>{
      const changes=pending();
      const latest=await settings();
      const connection=latest.models.find(item=>item.id===m.id);
      if(!connection||['model','kind','url','path'].some(k=>m[k]!==connection[k]))throw Error('Подключение изменилось в другом окне. Откройте настройки заново.');
      const before=latest.permissions?.[m.id]||{};
      if(Object.keys(changes).some(k=>before[k]!==grant[k]))throw Error('Права изменились в другом окне. Откройте настройки заново и проверьте их.');
      return save('permission',{model:m.id,policy:{...before,...changes}},'Сохранено для «'+m.name+'»');
    },button(tab==='access'?'Контекст и лимиты':'Права на этом Mac',()=>navigate(tab==='access'?'limits':'access')));
  }
  function permissionFields(grant){
    const initiator=choice({self:'Только я',team:'Я и редактор проекта'},grant.initiator||'self');
    form.append(row('Кто может запросить этого помощника',initiator,
      'Коллега увидит помощника в проекте, только если вы выберете «Я и редактор проекта» и не запретите ответы.'));
    const labels={reply:'Отвечать по материалам проекта',variant:'Создавать вариант на доске',external:'Передавать контекст внешней модели',read:'Читать выбранные файлы',write:'Подготовить правки в отдельной копии'};
    const levels={deny:'Запретить',ask:'Спросить меня',allow:'Разрешить'};
    const box=group('ap-matrix',group('ap-matrix-row',node('small','','Действие'),...Object.values(levels).map(x=>node('small','',x))));
    const inputs={};
    for(const [key,label] of Object.entries(labels)){
      const line=group('ap-matrix-row',node('span','',label));
      line.setAttribute('role','radiogroup');line.setAttribute('aria-label',label);
      inputs[key]=[];
      for(const [id,text] of Object.entries(levels)){
        const control=input(id,'radio',{name:key,checked:(grant[key]||'deny')===id});
        control.setAttribute('aria-label',text);
        const item=node('label');item.append(control,node('small','',text));line.append(item);inputs[key].push(control);
      }
      box.append(line);
    }
    form.append(box);
    const current=()=>({initiator:initiator.value,...Object.fromEntries(Object.entries(inputs).map(([k,list])=>[k,list.find(n=>n.checked)?.value||'deny']))});
    preview(()=>{
      const p=current();
      const reply={deny:'По вопросу о кадре ответ запрещён.',ask:'Перед ответом на вопрос о кадре потребуется ваше подтверждение.',allow:'Для ответа по кадру отдельное подтверждение не требуется.'};
      const external={deny:'Передача внешней модели запрещена.',ask:'Передача материалов внешней модели потребует подтверждения.',allow:'Выбранный контекст можно передать внешней модели без повторного запроса.'};
      const request=p.initiator==='team'&&p.reply!=='deny'?'Редактор проекта сможет запросить помощь.':'Коллеге помощник недоступен.';
      return request+' '+reply[p.reply]+' '+external[p.external]+' Лимиты и ограничения папки продолжают действовать.';
    });
    return current;
  }
  function limitFields(grant){
    const neighbors=toggle(grant.neighbors),attachments=toggle(grant.attachments);
    const daily=input(grant.daily_runs??20,'number',{required:true,min:1,max:500});
    const amount=input(grant.api_limit??0,'number',{required:true,min:0,max:1000000000});
    const expiry=input(grant.expiry??60,'number',{required:true,min:1,max:1440});
    form.append(title('Материалы запроса'),row('Включать соседние экраны',neighbors),
      row('Разрешить вложения',attachments,'Для внешнего сервиса также действуют права на передачу данных.'),
      title('Лимиты и ожидание'),row('Запусков в сутки',daily,'От 1 до 500.'),
      row('Символов в сутки для API',amount,'0 снимает ограничение по объёму. Стоимость определяет поставщик.'),
      row('Срок ожидания, мин',expiry,'От 1 минуты до суток.'));
    preview(()=>daily.value&&expiry.value?'После '+daily.value+' запусков до следующего дня действует ограничение. Просроченный запрос не запускается.':'Укажите предел запусков и срок ожидания.');
    return ()=>({neighbors:neighbors.checked,attachments:attachments.checked,daily_runs:daily.valueAsNumber,api_limit:amount.valueAsNumber,expiry:expiry.valueAsNumber});
  }
  function decisions(){
    const rules=data.rules||{},opts={any:'Любой редактор',both:'Оба участника',owner:'Владелец проекта'};
    const owner=!data.room||data.room.role==='owner';
    const accept=choice(opts,rules.accept||'any'),develop=choice(opts,rules.develop||'any');
    if(!data.room){
      for(const select of [accept,develop])select.querySelector('[value=both]').disabled=true;
      form.append(note('Чтобы требовать согласия двух участников, сначала пригласите коллегу.'));
    }
    accept.disabled=develop.disabled=!owner;
    form.append(title('Решения участников'),row('Сделать вариант основным',accept),
      row('Передать в разработку',develop,'Для начала работы потребуется отдельное поручение.'),
      row('Менять правила проекта',node('span','','Владелец проекта')));
    preview(()=>{
      const votes={any:'любой редактор',both:'оба участника вместе',owner:'владелец проекта'};
      return 'Кто утверждает предложенную версию — '+votes[accept.value]+'. Кто разрешает разработку — '+votes[develop.value]+'. Доступ к коду определяет владелец рабочего Mac.';
    });
    if(!owner){form.append(note('Попросите владельца проекта изменить правила.'));return;}
    submit('Сохранить правила',()=>save('rules',{accept:accept.value,develop:develop.value},'Правила проекта сохранены'));
  }
  function repository(){
    const repo=data.repo||{},root=input(repo.root||'');
    const paths=node('textarea');paths.rows=4;paths.value=(repo.paths||[]).join('\n');
    const mcp=toggle(repo.mcp),cli=toggle(repo.cli);
    form.append(note('Папка и доступ к ней настраиваются отдельно на каждом Mac.'),
      title('Исходники на этом Mac'),field('Полный путь к папке проекта',root),
      field('Разрешённые пути',paths,'Укажите до 12 файлов относительно папки проекта. Каждый путь с новой строки.'),
      title('Инструменты помощников'),row('MCP',mcp,'Локальное подключение к материалам проекта.'),row('Локальные команды Атласа',cli));
    const selected=()=>[...new Set(paths.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))];
    preview(()=>root.value.trim()?'Пути в этом проекте — '+selected().length+'. Для чтения и подготовки правок всё равно нужны права помощника. Правки сохраняются в отдельной копии.':'Укажите рабочую папку, чтобы помощник мог запрашивать доступ к исходникам.');
    submit('Сохранить подключение',()=>save('repo_save',{root:root.value.trim(),paths:selected(),mcp:mcp.checked,cli:cli.checked},'Доступ к исходникам сохранён'),
      button('Права помощника',()=>navigate('access')));
  }
  function auto(){
    if(!context.thread){form.append(note('Откройте настройки из нужной ветки обсуждения. Автоучастие действует только в выбранной ветке.'));return;}
    const stored=data.auto||{},models=[...data.models,...(data.remoteModels||[])];
    if(!models.length&&!stored.enabled){
      form.append(note('Для автоучастия нужен подключённый помощник.'));
      actions.append(primary('Добавить помощника',()=>navigate('model')));return;
    }
    const enabled=toggle(stored.enabled),mode=choice({single:'Один помощник',both:'Два мнения',consensus:'Общий ответ'},stored.mode||'single');
    const delay=input(stored.delay??10,'number',{required:true,min:5,max:300});
    const limit=input(stored.limit??3,'number',{required:true,min:1,max:10});
    const members=models.map(m=>({m,box:input(m.id,'checkbox',{checked:stored.models?.includes(m.id)??false})}));
    const list=group('ap-members',...members.map(({m,box})=>row(m.name,box,literal(node('small','',m.model)),true)));
    form.append(row('Автоучастие',enabled,'Новые сообщения людей в этой ветке могут запускать помощников.'),
      row('Формат',mode),title('Участники'),list,title('Когда остановиться'),
      row('Пауза после сообщения, с',delay,'От 5 до 300 секунд.'),row('Предел запусков в ветке',limit,'От 1 до 10.'));
    const selected=()=>members.filter(item=>item.box.checked);
    const count=()=>mode.value==='single'?1:2;
    const update=()=>{
      for(const field of [mode,limit,delay,...members.map(x=>x.box)])field.disabled=!enabled.checked;
    };
    enabled.onchange=update;update();
    preview(()=>{
      if(!enabled.checked)return 'Помощник будет отвечать только по явному запросу.';
      if(selected().length!==count())return count()===1?'Выберите одного помощника.':'Выберите двух помощников.';
      return 'После паузы '+delay.value+' с запрос получат '+selected().map(x=>x.m.name).join(' и ')+'. Возможны расходы по тарифу поставщика. Права и лимиты каждого Mac сохраняются.';
    });
    submit('Сохранить автоучастие',()=>{
      if(enabled.checked&&selected().length!==count())throw Error(count()===1?'Выберите одного помощника.':'Выберите двух помощников.');
      return save('auto',{thread:context.thread,language:document.documentElement.lang,enabled:enabled.checked,mode:mode.value,models:selected().map(x=>x.m.id),delay:delay.valueAsNumber,limit:limit.valueAsNumber},'Правила для этой ветки сохранены');
    });
  }
  const internetLabel='Через интернет · Пробный режим';
  const isInternet=url=>typeof url==='string'&&url.startsWith('iroh://');
  function ownerId(url){
    const id=new URL(url).hostname;
    return id.slice(0,8)+'…'+id.slice(-4);
  }
  function internetName(url){
    const name=node('span','ap-internet-name');
    name.append(node('span','','Через интернет'),' · ',literal(node('span','',ownerId(url))));
    return name;
  }
  function internetNotice(){
    return group('ap-internet-notice',node('strong','',internetLabel),
      note('Оба Mac должны быть в сети. Статический IP и настройка портов не нужны.'),
      note('Публичные узлы iroh видят сетевые адреса, время и объём передачи. Иногда они пересылают зашифрованные данные. Содержимое остаётся закрытым.'),
      note('Атлас возобновляет связь при открытии, пока вы не остановите её в настройках. Для постоянной работы подключите свой сервер.'));
  }
  function internet(){
    const state=data.internet;
    if(!state?.available){
      form.append(title('Пробный режим недоступен'),note('Для пробной связи нужен комплект Атласа с модулем интернет-соединения.'));
      actions.append(button('Служба обмена',()=>navigate('servers')),button('Напрямую между Mac',()=>navigate('direct')));return;
    }
    const guests=data.servers.filter(s=>s.internet&&!s.owner);
    const start=host=>save('internet_start',{consent:true,host},'Пробная связь через интернет разрешена');
    form.append(internetNotice(),title('На этом Mac'),
      row('Пробная связь',node('span','',state.enabled?'Разрешена':'Выключена')));
    if(state.url)form.append(row('Свой канал',literal(node('span','',ownerId(state.url))),state.running?'Канал запущен':'Канал остановлен'));
    if(guests.length){
      form.append(title('Каналы по приглашению'));
      for(const guest of guests)form.append(row('ID владельца',literal(node('span','',ownerId(guest.url)))));
    }
    if(state.enabled){
      actions.append(button('Остановить связь через интернет',()=>question(
        'Остановить все подключения iroh на этом Mac? Обмен через свой сервер и частную сеть продолжится.',
        'Остановить подключения',()=>save('internet_stop',{},'Пробная связь остановлена')),'ap-danger'));
    }else if(guests.length&&!state.hosting){
      actions.append(primary('Разрешить и возобновить связь',()=>start(false)));
    }else if(!state.hosting){
      actions.append(button('Войти по приглашению',()=>toTeam('join')));
    }
    if(state.running&&state.enabled){
      actions.append(primary('Пригласить коллегу',()=>toTeam('share')));
    }else if(state.enabled&&!state.hosting){
      actions.append(primary('Создать свой канал',()=>start(true)));
    }else if(!guests.length||state.enabled||state.hosting){
      actions.append(primary(state.hosting?'Разрешить и запустить свой канал':'Разрешить связь через iroh',()=>start(true)));
    }
    form.append(title('Другие способы подключения'),
      row('Для постоянной работы',button('Свой сервер',()=>navigate('servers'))),
      row('В частной сети',button('Напрямую между Mac',()=>navigate('direct'))));
  }
  function devices(){
    const room=data.room;
    if(!room){
      form.append(title('Личный проект'),note('Проект хранится на этом Mac. При приглашении проверьте роль участника, способ обмена и состав общей копии.'));
      if(data.internet?.available)form.append(row(internetLabel,button('Подробнее',()=>navigate('internet'))));
      form.append(
        row('Через сервер',button('Служба обмена',()=>navigate('servers')),'Участники могут работать в разное время.'),
        row('Прямая связь',button('Напрямую между Mac',()=>navigate('direct')),'Нужен доступный маршрут между двумя компьютерами.'));
      actions.append(button('Войти по приглашению',()=>toTeam('join')),primary('Пригласить коллегу',()=>toTeam('share')));return;
    }
    const states={active:'Доступ подтверждён',inviting:'Нужно приглашение',invited:'Приглашение создано',pending:'Ожидается подтверждение',confirming:'Проверка устройства',receiving:'Получаем проект',revoked:'Доступ отозван',denied:'Приглашение отклонено'};
    const owner=room.role==='owner',peer=room.peer_name&&room.peer_name!=='Этот Mac'?room.peer_name:'Второй Mac';
    const route=isInternet(room.server)?internetName(room.server):literal(node('small','',room.server));
    form.append(row('Обмен',node('span','',states[room.state]||'Проверьте состояние устройства'),route),
      title('Участники и устройства'),
      row(data.profile.name||'Этот Mac',node('span','',roles[room.role]||'Участник'),'Этот Mac',!!data.profile.name));
    if(room.peer||room.pending)form.append(row(peer,node('span','',roles[room.peer_role]||'Участник'),null,peer!=='Второй Mac'));
    if(Number.isSafeInteger(room.queued))form.append(row('Изменений в очереди',node('span','',room.queued)));
    if(room.state==='active'&&owner){
      form.append(note('После отзыва устройство не получит новые данные. Уже скачанные копии останутся у участника.'));
      actions.append(button('Отозвать доступ',()=>question('Отозвать доступ участника «'+peer+'» к проекту «'+boardName()+'»? Для повторного подключения потребуется новое приглашение.','Отозвать доступ',()=>save('revoke',{},'Доступ отозван')),'ap-danger'));
    }else if(room.state==='inviting'&&owner){
      actions.append(primary('Создать приглашение',()=>toTeam('share')));
    }else if(room.pending||['invited','pending','confirming'].includes(room.state)){
      form.append(note('Сверьте с коллегой четыре слова по другому каналу. Подтверждайте устройство только при полном совпадении.'));
      if(owner)actions.append(button('Отменить приглашение',()=>question('Отменить приглашение в «'+boardName()+'»? Для входа потребуется новая ссылка.','Отменить приглашение',()=>save('reject',{},'Приглашение отменено')),'ap-danger'));
      if(room.pending||room.state==='pending')actions.append(primary('Проверить устройство',()=>toTeam('devices')));
      else if(room.state==='invited')actions.append(primary('Обновить приглашение',()=>toTeam('share')));
    }
    actions.append(button('Обновить',()=>load()));
  }
  function direct(){
    const d=data.direct||{},addresses=d.addresses||[];
    form.append(note('Для прямой связи оба Mac должны быть доступны в одной частной сети. До подключения изменения остаются в локальной очереди.'));
    if(d.running){
      form.append(title('На этом Mac'),row('Служба запущена',literal(node('span','',d.host+(d.port?' · '+d.port:'')))),
        note('Остановка приостановит прямую связь по всем проектам, использующим эту службу.'));
      actions.append(button('Остановить',()=>question('Остановить прямую связь на этом Mac? Обмен продолжится после повторного запуска.','Остановить связь',()=>save('direct_stop',{},'Прямая связь остановлена')),'ap-danger'),
        primary('Пригласить коллегу',()=>board?toTeam('share'):navigate('devices')));
    }else if(!addresses.length){
      form.append(title('Нет доступного сетевого адреса'),note('Подключите Mac к частной сети и обновите список адресов.'));
      actions.append(button('Служба обмена',()=>navigate('servers')),primary('Обновить адреса',()=>load()));
    }else{
      const host=literal(choice(Object.fromEntries(addresses.map(a=>[a,a])),addresses.includes(d.host)?d.host:addresses[0]));
      const port=input(d.port||0,'number',{min:0,max:65535,required:true});
      form.append(row('Сетевой адрес этого Mac',host),row('Порт',port,'Оставьте 0 для автоматического выбора.'),
        note('После запуска можно пригласить участника в выбранный проект. Доступ подтверждается отдельно.'));
      submit('Запустить прямую связь',()=>save('direct_start',{host:host.value,port:port.valueAsNumber},'Прямая связь запущена'));
    }
  }
  function origin(value){
    const raw=value.trim();
    let url;
    try{url=new URL(raw.includes('://')?raw:'https://'+raw);}
    catch{throw Error('Проверьте адрес сервера.');}
    const loopback=url.protocol==='http:'&&['127.0.0.1','[::1]'].includes(url.hostname);
    if((url.protocol!=='https:'&&!loopback)||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('Введите HTTPS-адрес сервера без пути, параметров и пароля.');
    return url.origin;
  }
  function installGuide(){
    const guide=node('details','ap-guide'),domain=input('','text',{placeholder:'atlas.example.org',maxLength:253});
    const method=choice({docker:'Docker Compose',native:'Без Docker · systemd'},'docker');
    const proxy=toggle(false),code=literal(node('pre','ap-code'));
    for(const c of [domain,method,proxy])c.setAttribute('data-instant','');
    const copy=button('Скопировать команды',async()=>{
      try{await navigator.clipboard.writeText(code.textContent);show('Команды скопированы');}
      catch{const selection=window.getSelection();selection.selectAllChildren(code);show('Команды выделены. Нажмите ⌘C, чтобы скопировать их.');}
    });
    function update(){
      const host=domain.value.trim().toLowerCase();
      const ok=host.includes('.')&&host.split('.').every(p=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p));
      code.hidden=copy.hidden=!ok;
      code.textContent=ok?['make doctor','make install MODE='+method.value+' DOMAIN='+host+(proxy.checked?' PROXY=external':''),'make status','make pair'].join('\n'):'';
      domain.setAttribute('aria-invalid',String(!!host&&!ok));
      message.textContent=ok?'Выполните эти команды в каталоге проверенного выпуска на Linux.':'Укажите домен сервера без протокола и порта.';
    }
    const message=note('');
    guide.addEventListener('input',update);update();
    guide.append(node('summary','','Установить свой сервер на Linux'),group('ap-grid',field('Домен сервера',domain),field('Способ установки',method)),
      row('Уже есть HTTPS-прокси',proxy),message,code,copy,
      note('Оба способа поддерживают make status, make logs, make restart, make stop, make start, make backup, make update и make rollback. Инструкция по восстановлению входит в комплект сервера.'));
    return guide;
  }
  function servers(){
    async function check(url,output){
      show('Проверяем связь…');
      const result=await api('server_check',{url});
      if(!result.ok)throw Error('Служба не ответила. Проверьте адрес и повторите попытку.');
      output.textContent='Служба ответила'+(Number.isFinite(result.ms)?' за '+Math.round(result.ms)+' мс':'');
      show('Связь проверена');
    }
    form.append(note('Владелец подключает свой сервер один раз. Для входа в проект коллега использует приглашение.'));
    for(const server of (data.servers||[]).filter(s=>!s.direct&&!s.internet&&!isInternet(s.url))){
      const message=note('');
      form.append(row(server.url,button('Проверить связь',()=>check(server.url,message)),server.owner?'Сервер владельца':'Подключён по приглашению',true),message);
    }
    const address=input('','text',{placeholder:'https://atlas.example.org',required:true,maxLength:512});
    const secret=literal(input('','password',{autocomplete:'new-password',required:true,maxLength:4096}));
    const result=note('');
    function parseCode(raw){
      if(!raw.trim().startsWith('{'))return false;
      let json;
      try{json=JSON.parse(raw);}catch{throw Error('Вставьте весь ответ команды make pair.');}
      if(typeof json.code!=='string'||!json.code.trim()||typeof json.url!=='string')throw Error('В ответе make pair нужны адрес и код владельца.');
      address.value=origin(json.url);secret.value=json.code;dirty=true;result.textContent='';
      show('Проверьте адрес сервера перед привязкой.');
      return true;
    }
    for(const field of [address,secret]){
      field.onpaste=e=>{
        const text=e.clipboardData?.getData('text')||'';
        if(!text.trim().startsWith('{'))return;
        e.preventDefault();execute(()=>parseCode(text));
      };
      field.oninput=()=>{
        result.textContent='';
        if(field.value.trimStart().startsWith('{')){
          const text=field.value;field.value='';
          execute(()=>parseCode(text));
        }
      };
    }
    form.append(installGuide(),title('Привязать сервер к этому Mac'),field('Адрес службы',address),
      field('Одноразовый код владельца',secret,'Вставьте код или весь ответ make pair. Код действует 10 минут.'),
      result,
      note('Сверьте адрес с доменом своего сервера. Для подключения не нужны пароль от Linux и ключ SSH.'));
    submit('Привязать сервер',()=>{
      const url=origin(address.value);
      if(!valid(secret,secret.value.trim()?'':'Введите код владельца.'))return;
      return save('pair',{url,code:secret.value.trim()},'Сервер привязан к этому Mac');
    },button('Войти по приглашению',()=>toTeam('join')),button('Пригласить коллегу',()=>board?toTeam('share'):navigate('devices')));
  }
  return {open,internet:{label:internetLabel,isInternet,ownerId,name:internetName,notice:internetNotice}};
})();
