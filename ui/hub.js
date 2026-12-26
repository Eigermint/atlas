'use strict';

window.createAtlasHub = function (hub) {
  const icons = {
    home:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    inbox:'M3 13 6 5h12l3 8v7H3z M3 13h5l2 3h4l2-3h5',
    work:'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2 M7 12l3 3 7-7',
    folder:'M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18',
    file:'M6 3H15l4 4v14H5V3z M14 3v5h5 M9 12h6 M9 16h6',
    trash:'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7m4-7v7',
    helpers:'M12 2c1 6 4 9 10 10-6 1-9 4-10 10-1-6-4-9-10-10 6-1 9-4 10-10Z',
    settings:'M3 6h6m4 0h8M3 12h12m4 0h2M3 18h3m4 0h11 M9 4v4m10 2v4M6 16v4',
    next:'M9 5l7 7-7 7',close:'M5 5l14 14 M5 19 19 5',join:'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2 M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2'
  };
  function icon(id) {
    const out=svg('svg'), path=svg('path');
    out.setAttribute('viewBox','0 0 24 24');out.classList.add('hub-icon');out.setAttribute('aria-hidden','true');
    path.setAttribute('d',icons[id]);out.append(path);return out;
  }
  function button(label,fn,cls='') {
    const b=el('button',cls,label);b.type='button';b.onclick=guarded(fn);return b;
  }
  function link(label,url,cls='') {
    const a=el('a',cls,label);a.href=url;return a;
  }
  function load(key,initial) {
    try{return JSON.parse(localStorage.getItem('atlas-'+key))??initial;}catch{return initial;}
  }
  function remember(key,value) {
    try {localStorage.setItem('atlas-'+key, JSON.stringify(value));} catch {tell('Настройки доступны только в этом окне.');}
  }
  const prefs=load('home-prefs',{}), pinned=new Set(load('pinned',[])),covers=Object.assign(Object.create(null),load('covers',{}));
  let api,last,recent,section='home',active=[],kind='all',team={inbox:[],jobs:[],projects:[],activity:[]};
  const key=r=>r.metaId||r.id;
  const pkg=r=>r?.package||r?.preview;
  const collab=()=>window.atlasCollab;
  const teamPage=(name,row)=>collab()?collab().open(name,row):tell('Откройте Атлас для Mac, чтобы настроить совместную работу.');
  const project=r=>team.projects?.find(p=>p.board===key(r));
  const style=el('link');style.rel='stylesheet';style.href=new URL('ui/hub.css',libraryURL);document.head.append(style);
  hub.innerHTML=`
    <nav class="hub-rail" aria-label="Рабочее пространство">
      <button class="brand hub-brand" aria-label="Атлас, на главную"><span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Атлас</button>
      <div class="rail-scroll"><h2>Рабочее пространство</h2><div id="hub-nav"></div>
        <section class="hub-pins"><h2>Закреплено</h2><div id="hub-pins"></div></section>
      </div>
      <div id="hub-tools"></div><button id="hub-profile"></button>
    </nav>
    <div class="hub-pane">
      <header class="libbar"><button id="hub-drawer" aria-label="Меню рабочего пространства" aria-expanded="false"></button>
        <label class="search"><input id="libquery" type="search" aria-label="Поиск по названию" placeholder="Найти проект, экран, задачу или команду"><kbd>⌘ K</kbd></label>
        <label class="libappearance"><select data-atlas-appearance aria-label="Тема интерфейса"><option value="system">Авто</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></label>
        <label class="liblanguage"><select data-atlas-language aria-label="Язык интерфейса"><option value="system">Авто</option><option value="ru" lang="ru" translate="no">Русский</option><option value="en" lang="en" translate="no">English</option></select></label>
        <details id="hub-files"><summary aria-label="Открыть…" title="Открыть…"><span>Открыть…</span></summary><div id="hub-imports"><button id="libimport">Импорт HTML</button></div></details>
        <button id="libnew" class="primary" aria-label="Создать холст"><span>Создать</span></button>
      </header>
      <div class="libwrap">
        <section id="hub-home"></section>
        <section id="hub-hits" hidden aria-label="Результаты поиска"></section>
        <section id="hub-catalog">
          <div class="libhero"><div><h1>Проекты и артефакты</h1><p id="libstats"></p></div></div>
          <div class="libtools"><div class="libtabs" aria-label="Тип элемента"></div>
            <div class="right"><button id="libview" class="libview"></button></div>
          </div><div id="libresults"></div>
        </section>
      </div>
    </div>
    <input hidden type="file" id="libfiles" accept=".htm,.html" multiple>
    <dialog id="libdialog"><form><h2>Новый холст</h2><label>Название<input name="title" maxlength="160" required autocomplete="off"></label>
      <div class="libactions"><button type="button" class="cancel">Отмена</button><button class="primary">Создать</button></div></form></dialog>`;
  const home=hub.querySelector('#hub-home'), hits=hub.querySelector('#hub-hits'), catalog=hub.querySelector('#hub-catalog');
  if(window.atlasHost)hub.querySelector('.liblanguage').remove();
  const files=hub.querySelector('#hub-files'), rail=hub.querySelector('.hub-rail'),drawer=hub.querySelector('#hub-drawer');
  files.querySelector('summary').prepend(toolIcon('folder-open'));
  const sections=[['home','Главная'],['inbox','Входящие'],['work','Задачи ИИ'],['folder','Проекты'],['file','Все артефакты'],['trash','Корзина проектов']];
  const filters={folder:'all',file:'artifact',trash:'trash'};
  const matches=(row,q)=>row.title.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase());
  function closeRail() {
    hub.classList.remove('rail-open');drawer.setAttribute('aria-expanded','false');
  }
  function switchTo(page) {
    section=page;
    closeRail();
    try {sessionStorage.setItem('atlas-hub-section',page);}catch{}
    for(const node of hub.querySelectorAll('#hub-nav button')) {
      const current=page==='library'?filters[node.dataset.nav]===kind || (kind==='board' && node.dataset.nav==='folder'):node.dataset.nav===page;
      if(current)node.setAttribute('aria-current','page');else node.removeAttribute('aria-current');
    }
    const searching=!!api.query.value.trim();
    home.hidden=page==='library'||searching;
    catalog.hidden=!searching && (page==='inbox'||page==='work');
    hub.classList.toggle('show-home',!home.hidden);
    if(!home.hidden)renderHome();
  }
  function navigate(page) {
    api.query.value='';hits.hidden=true;
    const type=filters[page]||'all';
    hub.querySelector('[data-filter="'+type+'"]').click();
    switchTo(filters[page]?'library':page);
    document.scrollingElement.scrollTop=0;
  }
  function menuButton(label,action) {
    const actionButton=button(label,()=>{files.open=false;return action();});
    if(label==='Войти по приглашению')actionButton.id='teamJoin';
    byId('hub-imports').append(actionButton);
  }
  function start(controller) {
    api=controller;
    const searchHint='Найти проект, экран, задачу или команду';
    api.query.title=searchHint;
    new ResizeObserver(([entry])=>{
      api.query.placeholder=entry.contentRect.width<310?'Поиск в Атласе':searchHint;
    }).observe(api.query);
    hub.querySelector('.hub-brand').onclick=()=>navigate('home');
    for(const [id,title] of sections) {
      if(!window.atlasHost && ['inbox','work'].includes(id))continue;
      const b=button(title,()=>navigate(id));b.prepend(icon(id));b.dataset.nav=id;
      byId('hub-nav').append(b);
    }
    if(window.atlasHost) {
      for(const [id,name] of [['helpers','Помощники'],['settings','Настройки']]) {
        const b=button(name,()=>{closeRail();return teamPage(id);});b.prepend(icon(id));byId('hub-tools').append(b);
      }
      menuButton('Войти по приглашению',()=>teamPage('join'));
      byId('hub-profile').onclick=()=>{closeRail();teamPage('profile');};
    } else byId('hub-profile').hidden=true;
    drawer.append(toolIcon('panel-left'));
    drawer.onclick=()=>{
      const open=hub.classList.toggle('rail-open');drawer.setAttribute('aria-expanded',String(open));
      if(open)rail.querySelector('.hub-brand').focus();
    };
    document.addEventListener('keydown',e=>{
      if(document.querySelector('dialog[open]'))return;
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k') {
        e.preventDefault();closeRail();api.query.focus();api.query.select();
      } else if(e.key==='Escape'){
        if(hub.classList.contains('rail-open')){closeRail();drawer.focus();}
        else if(files.open){files.open=false;files.querySelector('summary').focus();}
        else if(api.query.value){api.query.value='';api.render();api.query.focus();}
      }
    });
    api.query.onkeydown=e=>{
      const first=hits.querySelector('button,a')||byId('libresults').querySelector('.libcard[href]');
      if(e.key==='Enter'){e.preventDefault();first?.click();}
      if(e.key==='ArrowDown'&&api.query.value&&first){e.preventDefault();first.focus();}
    };
    hits.onkeydown=e=>{
      const target=e.target.closest('button,a');
      if(!target||!['ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();
      (e.key==='ArrowUp'?target.previousElementSibling||api.query:target.nextElementSibling||target).focus();
    };
    document.addEventListener('click',e=>{
      if(!files.contains(e.target)||e.target.closest('#hub-imports button'))files.open=false;
      if(!rail.contains(e.target)&&!drawer.contains(e.target))closeRail();
    });
    try {
      const saved=sessionStorage.getItem('atlas-hub-section');
      if(['home','library','work','inbox'].includes(saved))section=saved;
    } catch {}
    window.addEventListener('atlas-dashboard',e=>{team=e.detail;updateProfile();if(!home.hidden)renderHome();});
    window.addEventListener('atlas-library-reload',()=>api.refresh().catch(report));
    window.addEventListener('storage',event=>{
      if(event.key!=='atlas-home-prefs')return;
      Object.assign(prefs,load('home-prefs',{}));
      api.render();
    });
    if(collab())collab().dashboard().catch(report);
    window.addEventListener('pagehide',()=>{
      try{sessionStorage.setItem('atlas-hub-position',JSON.stringify({top:scrollY,q:api.query.value,focus:document.activeElement?.closest('[data-key]')?.dataset.key}));}catch{}
    });
  }
  function updateProfile() {
    if(!window.atlasHost)return;
    const name=team.profile?.name,custom=name&&name!=='Этот Mac',profile=byId('hub-profile');
    const info=el('span','hub-copy');
    info.append(custom?rawNode('strong','',name):el('strong','','Мой профиль'),el('small','','Этот Mac'));
    const avatar=el('span','hub-avatar',custom?Array.from(name)[0]:'A');
    avatar.setAttribute('aria-hidden','true');
    profile.title=custom?name:'';
    profile.replaceChildren(avatar,info,icon('next'));
    for(const id of ['work','inbox']) {
      const nav=hub.querySelector('[data-nav="'+id+'"]');
      const count=id==='work'?team.jobs.filter(j=>!j.finished).length:team.inbox.length;
      nav.querySelector('small')?.remove();
      if(count)nav.append(el('small','hub-count',String(count)));
    }
  }
  function pin(row) {
    const id=key(row);if(pinned.has(id))pinned.delete(id);else pinned.add(id);
    remember('pinned',[...pinned]);renderPins();api.refresh().catch(report);
  }
  function renderPins() {
    const pins=byId('hub-pins');pins.replaceChildren();
    for(const id of pinned) {
      const row=active.find(r=>key(r)===id);if(!row)continue;
      const a=link('',api.href(row));a.title=row.title;a.translate=false;
      a.append(el('span','hub-letter',row.title[0]||'•'),el('span','hub-name',row.title));pins.append(a);
    }
    if(!pins.children.length)pins.append(el('p','hub-quiet','Закрепляйте проекты через меню «•••».'));
  }
  function openSettings() {
    const dialog=el('dialog','hub-modal'),title=el('h2','','Настроить рабочий стол');
    title.id='hub-pref-title';dialog.setAttribute('aria-labelledby',title.id);dialog.append(title);
    for(const [id,labelText] of [['resume','Продолжить работу'],['inbox','Ждут решения'],['recent','Недавние проекты'],['work','Ход работы ИИ'],['privacy','Скрывать содержание превью']]) {
      const label=el('label','hub-toggle',labelText),input=el('input');input.type='checkbox';
      input.checked=id==='privacy'?!!prefs.privacy:prefs[id]!==false;
      input.onchange=()=>{
        prefs[id]=input.checked;remember('home-prefs',prefs);
        if(id==='privacy')api.render();
      };
      label.append(input);dialog.append(label);
    }
    dialog.append(button('Готово',()=>dialog.close(),'primary'));
    dialog.onclose=()=>{dialog.remove();api.refresh().catch(report);};hub.append(dialog);dialog.showModal();
  }
  function actions(row,menu,panel) {
    function add(label,fn) {
      panel.append(button(label,()=>{menu.open=false;return fn();}));
    }
    add(pinned.has(key(row))?'Открепить':'Закрепить',()=>pin(row));
    if(row.kind!=='board')return;
    if(window.atlasHost) {
      add('О проекте',()=>teamPage('project',row));
      add('Пригласить…',()=>teamPage('share',row));
    }
    add('Выбрать обложку…',()=>{
      const dlg=el('dialog','hub-modal');dlg.setAttribute('aria-label','Выбор обложки');
      dlg.append(el('h2','','Обложка проекта'));
      for(const screen of pkg(row)?.screens||[]) {
        const b=button(screen.title||screen.id,()=>{covers[key(row)]=screen.id;remember('covers',covers);dlg.close();api.refresh().catch(report);},'cover-choice');
        b.translate=false;dlg.append(b);
      }
      dlg.append(button('Закрыть',()=>dlg.close()));dlg.onclose=()=>dlg.remove();hub.append(dlg);dlg.showModal();
    });
  }
  function eventTitle(item) {
    if(item.action==='devices')return el('strong','',item.title);
    if(!['vote','proposal','conflict','rules','auto','rejected'].includes(item.kind))return rawNode('strong','',item.title);
    const [label,...rest]=item.title.split(' · ');
    const title=el('strong','',label);
    if(rest.length)title.append(' · ',rawNode('span','',rest.join(' · ')));
    return title;
  }
  const controlCache=new WeakMap();
  function controlsFor(screen,html){
    if(controlCache.has(screen))return controlCache.get(screen);
    // Detached templates keep scripts, resource loading and form values out of the index.
    const template=document.createElement('template');
    template.innerHTML=html;
    const entries=[];
    for(const n of template.content.querySelectorAll('button,a[href],label,input,select,textarea,[role=button],[role=link]')){
      if(n.closest('[hidden],[aria-hidden=true]')||n.matches('input[type=hidden],input[type=password]'))continue;
      const title=n.getAttribute('aria-label')||n.getAttribute('placeholder')||
        (n.matches('button,a,label,[role]')?[...n.childNodes].filter(c=>c.nodeType===3).map(c=>c.textContent).join(' '):'');
      const name=title.trim().replace(/\s+/g,' ').slice(0,120);
      if(name||n.id)entries.push({name:name||'#'+n.id,id:n.id});
    }
    controlCache.set(screen,entries);return entries;
  }
  function jobScope(item){
    const row=api.byKey().find(r=>key(r)===item.board);
    const target=(row?.index||pkg(row)?.screens||[]).find(s=>s.id===item.screen);
    const owner=window.atlasLanguage.t(item.remote?'На Mac коллеги':'Этот Mac');
    return [row?.title||item.project,target?.title||item.screen,owner].filter(Boolean).join(' · ');
  }
  let scanTimer;
  function filter(q,filterKind,rows) {
    clearTimeout(scanTimer);
    kind=filterKind;const term=q.trim().toLocaleLowerCase();
    hits.replaceChildren();hits.hidden=true;
    if(!term){switchTo(section);return;}
    home.hidden=true;catalog.hidden=false;hub.classList.remove('show-home');
    if(kind==='trash')return;
    function hit(label,context,node,command=false) {
      if(hits.children.length>=15)return;
      const detail=command?el:rawNode;
      node.append(label instanceof Node?label:(command?el:rawNode)('strong','',label),detail('small','',context));hits.append(node);
    }
    const commands=[['/создать','Создать холст',()=>api.openForm(null)],['/импорт','Импорт HTML',()=>byId('libfiles').click()],['/проекты','Все проекты',()=>navigate('folder')]];
    if(window.atlasHost)commands.push(['/задачи','Задачи ИИ',()=>navigate('work')],['/войти','Войти по приглашению',()=>teamPage('join')],['/настройки','Настройки',()=>teamPage('settings')]);
    for(const [code,label,fn] of commands)if(code.startsWith(term)||window.atlasLanguage.t(code).startsWith(term))hit(label,code,button('',fn),true);
    const number=/^(?:#|№)?0*([1-9]\d*)$/.exec(term);
    const matchesText=value=>typeof value==='string'&&value.toLocaleLowerCase().includes(term);
    const pending=[];
    for(const row of rows.filter(r=>!r.trashed&&(kind==='all'||r.kind===kind))) {
      const pack=pkg(row);
      const frames=row.metaId?pack?.screens:row.index||pack?.screens;
      for(const [index,screen] of (frames||[]).entries()) {
        const label=screen.title||screen.id||screen.file;
        const id=screen.id||screen.file?.split('/').pop().replace(/\.html?$/i,'');
        const ordinal=String(index+1).padStart(2,'0');
        const url=api.href(row)+'#frame='+encodeURIComponent(id);
        const scope=' · '+ordinal+' · '+row.title;
        if((number&&Number(number[1])===index+1)||[label,id,screen.flow,screen.section,screen.page].some(matchesText)){
          hit(label,window.atlasLanguage.t('Экран')+scope,link('',url));
        }else if(!number&&!term.startsWith('/')&&term.length>=2&&row.kind==='board'){
          const src=row.index&&!row.metaId?pack?.screens.find(s=>s.id===id):screen;
          const html=pack?.files?.[src?.file];
          if(html)pending.push({src,html,url,label,scope});
        }
      }
    }
    if(kind!=='artifact'){
      const matched=new Set();
      for(const job of team.jobs||[]){
        const scope=jobScope(job);
        if(![job.title,job.label,job.step,window.atlasLanguage.t(job.step),job.screen,job.id,scope].some(matchesText))continue;
        const label=rawNode('strong','',job.title);
        hit(label,[job.label,window.atlasLanguage.t(job.step),scope].join(' · '),button('',()=>teamPage('event',job)));
        matched.add(job.request);
      }
      for(const item of team.activity||[]) {
        if(item.kind==='job'||matched.has(item.id))continue;
        const label=eventTitle(item);
        const translated=label.translate?window.atlasLanguage.t(label.firstChild?.textContent):'';
        if([item.title,translated,item.element,item.selector].some(matchesText)){
          hit(label,[item.source,item.element].filter(Boolean).join(' · '),button('',()=>teamPage('event',item)));
        }
      }
    }
    hits.hidden=!hits.children.length;
    let cursor=0;
    function scan(){
      const until=performance.now()+6;
      while(cursor<pending.length&&hits.children.length<15){
        const {src,html,url,label,scope}=pending[cursor++];
        if(!controlCache.has(src)&&!html.toLocaleLowerCase().includes(term.replace(/^#/,''))){
          if(performance.now()>=until)break;
          continue;
        }
        for(const target of controlsFor(src,html)){
          if(!matchesText(target.name)&&!matchesText('#'+target.id))continue;
          const hash=target.id?'element='+encodeURIComponent('#'+CSS.escape(target.id)):'control='+encodeURIComponent(target.name);
          hit(target.name,label+scope,link('',url+'&'+hash));break;
        }
        if(performance.now()>=until)break;
      }
      hits.hidden=!hits.children.length;
      if(cursor<pending.length&&hits.children.length<15)scanTimer=setTimeout(scan,0);
    }
    if(pending.length)scanTimer=setTimeout(scan,75);
  }
  function titleRow(title,action) {
    const h=el('div','hub-title');h.append(el('h2','',title));if(action)h.append(action);return h;
  }
  function preview(row,host,screen) {
    if(prefs.privacy)return;
    const p=pkg(row);if(!p?.screens.length)return;
    const cover=el('div','libcover');cover.inert=true;cover.setAttribute('aria-hidden','true');
    host.append(cover);
    requestAnimationFrame(()=>{if(cover.isConnected&&!prefs.privacy)api.cover(cover,row,screen);});
  }
  function welcome() {
    const hero=el('section','hub-welcome');
    const h=el('h1','','Проверьте идею ');h.append(el('span','','до первой правки в коде'));
    hero.append(h,el('p','','Сравните живые версии интерфейса, обсудите решение с коллегой и передайте выбранный вариант своему помощнику.'));
    const actions=el('div','hub-actions');
    const sample=active.find(r=>r.id==='disk:examples/live.html');
    if(sample)actions.append(link('Открыть пример',api.href(sample),'hub-primary'));
    actions.append(button('Создать проект',()=>api.openForm(null)));hero.append(actions);home.append(hero);
    const options=el('div','hub-beginnings');
    const choices=[['folder','Папка с HTML','Импорт экранов и ресурсов с этого Mac.',()=>byId('dir').click()]];
    if(window.atlasHost)choices.push(['join','Приглашение','Откройте общий проект по ссылке.',()=>teamPage('join')],['helpers','Своя модель','Подключите программу, API или локальную модель.',()=>teamPage('helpers')]);
    else choices.push(['file','Импорт HTML','Добавьте отдельный файл в личную библиотеку.',()=>byId('libfiles').click()]);
    for(const [id,name,note,fn] of choices) {
      const b=button('',fn);b.append(icon(id),el('strong','',name),el('span','',note),icon('next'));options.append(b);
    }
    home.append(titleRow('Начните со своих материалов'),options);
  }
  function resume(row) {
    const card=el('section','hub-resume'),text=el('div','hub-copy');
    const p=pkg(row),chosen=project(row),screens=p?.screens||[];
    const pick=screens.find(s=>s.id===chosen?.selected)||screens.find(s=>s.id===covers[key(row)])||screens.at(-1);
    const pair=pick?.variantOf&&screens.find(s=>s.id===pick.variantOf);
    const caption=el('p');
    caption.append(pick?.title?rawNode('span','',pick.title):qtyLabel(row),' · ',chosen?.role?'Общий проект':'На этом Mac');
    text.append(el('span','hub-label','Продолжить работу'),rawNode('h2','',row.title),caption);
    const actions=el('div','hub-actions');
    const a=link('Открыть холст',api.href(row),'hub-primary');a.setAttribute('aria-label','Продолжить · '+row.title);
    actions.append(a);
    if(pair)actions.append(link('Сравнить',api.href(row)+'#compare='+encodeURIComponent(JSON.stringify([pair.id,pick.id]))));
    else if(window.atlasHost)actions.append(button('О проекте',()=>teamPage('project',row)));
    text.append(actions);card.append(text);
    if(!prefs.privacy&&pick){
      const samples=el('div','hub-resume-screens');
      for(const screen of pair?[pair,pick]:[pick]) {
        const section=el('div','hub-mini');section.append(rawNode('small','',screen.title||screen.file));samples.append(section);preview(row,section,screen);
      }
      card.append(samples);
    }
    return card;
  }
  const qtyLabel=r=>r.kind==='artifact'?'HTML':new Intl.NumberFormat('ru').format(r.count)+' экр.';
  function activity(which,full=false) {
    const work=which==='work',result=el('section','hub-feed');
    const label=work?'В работе':'Ждут решения';
    const items=work?team.jobs:team.inbox,shown=full?items:items.filter(i=>!i.finished).slice(0,3);
    result.append(titleRow(full?(work?'Задачи ИИ':'Входящие'):label,full?button('На главную',()=>navigate('home')):button(work?'Все задачи':'Все входящие',()=>navigate(which))));
    if(!shown.length) {
      result.append(el('p','hub-quiet',work?'Нет активных заданий. Попросите помощника изучить экран из чата.':'Здесь появятся приглашения, упоминания и запросы доступа.'));
    }
    for(const item of shown) {
      const b=button('',()=>teamPage('event',item),'hub-line');
      b.append(icon(work?'helpers':'inbox'));
      const info=el('span','hub-copy');info.append(eventTitle(item));
      if(item.action==='job'){
        const source=el('small');
        source.append(rawNode('span','',item.label),' · ',item.step);
        info.append(source,rawNode('small','',jobScope(item)));
      }else{
        const route=window.atlasPreferences?.internet;
        info.append(rawNode('small','',route?.isInternet(item.source)?window.atlasLanguage.t('Через интернет')+' · '+route.ownerId(item.source):item.source));
      }
      b.append(info,icon('next'));result.append(b);
    }
    if(work&&window.atlasHost) {
      const status=team.status||'Личная библиотека';
      const b=button(status,()=>teamPage('servers'),'hub-sync');b.prepend(icon('join'));result.append(b);
    }
    return result;
  }
  function recentList() {
    const out=el('section','hub-recents');out.append(titleRow('Недавние проекты',button('Все проекты',()=>navigate('folder'))));
    const list=active.filter(r=>r.kind==='board').sort((a,b)=>Number(b===last)-Number(a===last)||Number(pinned.has(key(b)))-Number(pinned.has(key(a))));
    for(const row of list.slice(0,4)) {
      const a=link('',api.href(row),'hub-line'),info=el('span','hub-copy');
      const meta=el('small');
      meta.append(qtyLabel(row),' · ',project(row)?.role?'Общий':'На этом Mac',' · ',window.atlasLanguage.date(row.time,'short'));
      preview(row,a);info.append(rawNode('strong','',row.title),meta);
      a.append(info,icon('next'));out.append(a);
    }
    return out;
  }
  function renderHome() {
    if(!recent||!api)return;
    home.replaceChildren();
    const row=last||active.find(r=>r.kind==='board'&&(!r.id.startsWith('disk:')||r.metaId));
    if(section==='inbox'||section==='work'){home.append(activity(section,true));return;}
    if(!row&&!team.inbox.length&&!team.jobs.length){welcome();return;}
    const head=titleRow('Рабочий стол',button('Настроить вид',openSettings));
    head.querySelector('h2').replaceWith(el('h1','','Рабочий стол'));home.append(head);
    const area=el('div','hub-dashboard');
    if(!window.atlasHost)area.classList.add('offline');
    const left=el('div','hub-stack'),right=el('div','hub-stack');
    if(row&&prefs.resume!==false)left.append(resume(row));
    if(prefs.recent!==false)left.append(recentList());
    if(prefs.inbox!==false&&window.atlasHost)right.append(activity('inbox'));
    if(prefs.work!==false&&window.atlasHost)right.append(activity('work'));
    if(left.children.length)area.append(left);if(right.children.length)area.append(right);
    home.append(area);
  }
  function populate(rows,selection,shortcut) {
    active=rows.filter(r=>!r.trashed);recent=shortcut;last=selection;
    renderPins();updateProfile();switchTo(section);
    if(!recent.hidden){
      recent.classList.add('hub-shortcut');catalog.querySelector('.libhero>div').append(recent);
      if(selection&&section==='home')recent.setAttribute('aria-label','Продолжить из библиотеки · '+selection.title);else recent.removeAttribute('aria-label');
      if(!selection&&!recent.hasAttribute('data-example'))home.append(recent);
    }
    const saved=sessionStorage.getItem('atlas-hub-position');
    if(saved){
      sessionStorage.removeItem('atlas-hub-position');
      try {
        const back=JSON.parse(saved);
        if(back.q){api.query.value=back.q;api.render();}
        requestAnimationFrame(()=>{
          const target=[...hub.querySelectorAll('[data-key]')].find(el=>el.dataset.key===back.focus);
          if(target)target.querySelector('a')?.focus({preventScroll:true});
          scrollTo(0,Math.max(0,Number(back.top)||0));
        });
      } catch {tell('Не удалось восстановить положение в библиотеке.');}
    }
  }
  return {start,populate,switchTo,actions,filter,matches,pinned:r=>pinned.has(key(r)),cover:r=>covers[key(r)],get privateView(){return !!prefs.privacy;}};
};
