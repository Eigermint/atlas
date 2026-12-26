'use strict';

// This source is embedded in the viewer so exported boards work without a server.
window.atlasLanguage = (() => {
  const dictionary = JSON.parse(document.getElementById('atlas-english').textContent);
  const preference = 'atlas-interface-language';
  const modes = new Set(['ru','en','system']);
  const names = ['title','aria-label','aria-description','aria-valuetext','alt','placeholder'];
  const skip = 'script,style,template,code,pre,kbd,[data-no-i18n],[translate=no],[contenteditable]:not([contenteditable=false]),.atlas-annotation-target';
  const source = new WeakMap();
  const selectors = 'select[data-atlas-language]';
  const system = () => /^ru(?:-|$)/i.test(navigator.language) ? 'ru' : 'en';
  let mode = 'system', lang, ready = false;
  try {
    const saved = localStorage.getItem(preference);
    if (modes.has(saved)) mode = saved;
  } catch { /* A standalone file may have no storage. */ }
  const lookup = key => Object.hasOwn(dictionary,key) ? dictionary[key] : '';
  const prefixes = Object.keys(dictionary).filter(key => /[:·]$/.test(key))
    .concat(['Открыть','Нет экрана с ID','Сменить папку','Два файла с именем','Некорректное поле',
      'Укажите полный путь к программе','Не найден','Обработано','После паузы'])
    .sort((a,b)=>b.length-a.length);

  function translate(text) {
    const exact = lookup(text);
    if (exact) return exact;
    const numbers = [];
    const key = text.replace(/\d+(?:[\u00a0\u202f]\d{3})*/g,n=>'{' + (numbers.push(n)-1) + '}');
    const template = numbers.length && lookup(key);
    if (template) return template.replace(/\{(\d+)\}/g,(_,i)=>numbers[i].replace(/[\u00a0\u202f]/g,','));
    if (text.endsWith('Лимиты и ограничения папки продолжают действовать.')) {
      const parts=text.split(/(?<=\.) /);
      if(parts.every(lookup))return parts.map(lookup).join(' ');
    }
    if (text.startsWith('Комментарий ') && /^Комментарий \d+\. /.test(text)) return text.replace('Комментарий','Comment');
    if (text.startsWith('Обработано ')) return text.replace(/^Обработано (\d+) из (\d+)\. (.*)$/,(_,done,total,error)=>
      'Processed '+done+' of '+total+'. '+translate(error));
    if (text.startsWith('После паузы ')) return text.replace(/^После паузы (\d+) с запрос получат (.*?)(\. Возможны расходы .+)$/,(_,delay,people,notice)=>
      'After '+delay+' seconds, the request will go to '+people.replace(' и ',' and ')+(lookup(notice)||notice));
    const first = text.indexOf('«'), last = text.lastIndexOf('»');
    if (first>=0 && last>first) {
      const before = first===0 ? '“' : lookup(text.slice(0,first+1));
      const tail = text.slice(last);
      const after = lookup(tail) || (tail==='»'?'”':tail==='»?'?'”?':'');
      if (before && after) {
        const name = text.slice(first+1,last);
        return before + (text.startsWith('Отозвать доступ участника «') ? name.replace('» к проекту «','” to the project “') : name) + after;
      }
    }
    const prefix = prefixes.find(key=>text.startsWith(key+' '));
    if (prefix) return lookup(prefix) + text.slice(prefix.length);
    for (const suffix of [' · Открыть экран',' · Атлас',' · Перетащить экран. Enter — открыть. Shift + пробел — добавить к выбору']) {
      if (text.endsWith(suffix)) return text.slice(0,-suffix.length)+' '+lookup(suffix.trim());
    }
    if (text.includes(' · ')) return text.split(' · ').map(t).join(' · ');
    return text;
  }

  function t(value) {
    if (lang!=='en'||typeof value!=='string'||!/[А-Яа-яЁё]/.test(value)) return value;
    const key=value.trim();
    return value.replace(key,()=>translate(key));
  }

  function localize(node,field='') {
    const value = field ? node.getAttribute(field) : node.data;
    const saved = source.get(node);
    const previous = saved?.[field];
    if (!value) {
      if (previous) delete saved[field];
      return;
    }
    const original = value===previous?.output ? previous.input : value;
    let output = t(original);
    if (lang==='en' && node.parentElement?.localName==='title' && !document.body?.classList.contains('library')) {
      output=original.endsWith(' · Атлас')?original.slice(0,-5)+'Atlas':output;
    }
    if (lang==='en' && original==='Входящие' && node.parentElement?.closest('#routeLinks')) output='Incoming';
    if (value===output) return;
    if (original===output) {
      if (previous) delete saved[field];
    } else {
      const record = saved || Object.create(null);
      record[field] = {input:original,output};
      source.set(node,record);
    }
    if (field) node.setAttribute(field,output);
    else node.data=output;
  }

  function renderDate(node) {
    const value = new Date(node.dateTime);
    if (!Number.isFinite(value.getTime())) return;
    const label = node.dataset.atlasDate==='clock' ? value.toLocaleTimeString(lang,{hour:'2-digit',minute:'2-digit'})
      : node.dataset.atlasDate==='time' ? value.toLocaleString(lang)
      : node.dataset.atlasDate==='short' ? value.toLocaleDateString(lang)
      : value.toLocaleDateString(lang,{day:'numeric',month:'short',year:'numeric'});
    if (node.textContent!==label) node.textContent=label;
  }
  function date(value,format='long') {
    const node=document.createElement('time');
    const instant=new Date(value);
    if(!Number.isFinite(instant.getTime()))return node;
    node.dataset.atlasDate=format;
    node.dateTime=instant.toISOString();
    renderDate(node);
    return node;
  }

  function walk(node) {
    if (node.nodeType===Node.TEXT_NODE) {
      if (node.parentElement?.localName!=='textarea') localize(node);
      return;
    }
    if (node.nodeType!==Node.ELEMENT_NODE || node.matches(skip)) return;
    if (node.matches(selectors)) node.value=mode;
    if (node.matches('time[data-atlas-date]')) {renderDate(node);return;}
    for (const field of names) if (node.hasAttribute(field)) localize(node,field);
    if (node.matches('textarea,iframe,svg')) return;
    for (const child of node.childNodes) walk(child);
  }
  const observer = new MutationObserver(changes=>{
    for (const change of changes) {
      const node=change.target;
      const element=node.nodeType===Node.TEXT_NODE?node.parentElement:node;
      if (!element?.isConnected || element.closest(skip)) continue;
      if (change.type==='attributes') localize(node,change.attributeName);
      else if (change.type==='characterData') walk(node);
      else for(const child of change.addedNodes) if (child.isConnected) walk(child);
    }
  });

  function apply(next) {
    mode=modes.has(next)?next:'system';
    lang=mode==='system'?system():mode;
    document.documentElement.lang=lang;
    if (!ready) return;
    observer.disconnect();
    walk(document.documentElement);
    observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:names});
    const detail={mode,lang};
    window.dispatchEvent(new CustomEvent('atlas-language',{detail}));
    window.webkit?.messageHandlers?.atlasLanguage?.postMessage(detail);
  }
  function set(next) {
    if (!modes.has(next) || mode===next) return;
    try {localStorage.setItem(preference,next);} catch { /* The choice still applies to this page. */ }
    apply(next);
  }
  document.addEventListener('change',event=>{
    if(event.target.matches?.(selectors))set(event.target.value);
  });
  window.addEventListener('storage',e=>{if(e.key===preference)apply(e.newValue);});
  window.addEventListener('languagechange',()=>{if(mode==='system')apply(mode);});
  document.addEventListener('DOMContentLoaded',()=>{ready=true;apply(mode);},{once:true});
  apply(mode);
  return Object.freeze({get mode(){return mode;},get lang(){return lang;},set,t,date});
})();
