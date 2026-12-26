const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const pw = require(process.env.ATLAS_PLAYWRIGHT || 'playwright');
const {client} = require('./clients.cjs');

const engine=process.env.ATLAS_ENGINE||'chromium';
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const connect=page=>page.locator('#atlasConnect');
const prefs=page=>page.locator('#atlasPreferences');
const words=page=>connect(page).locator('.ac-words strong');
const settings=(who,board='')=>who.team('settings',{board});
const nav=(page,name)=>button(prefs(page).getByRole('navigation'),name).click();
const stage=label=>console.log('[internet]',label);

function reportFailure(error){
  console.error(String(error.stack).replace(/atlas:\/\/invite#[\w-]+|\b[\da-f]{32,64}\b/g,'<скрыто>'));
  process.exitCode=1;
}

async function shot(page,label){
  if(!process.env.ATLAS_SHOTS)return;
  stage('Снимок '+label);
  // У фоновой вкладки WebKit переход может оставаться на паузе.
  await page.screenshot({path:path.join(process.env.ATLAS_SHOTS,engine+'-internet-'+label+'.png'),animations:'disabled'});
}
async function createProject(who){
  const id=randomUUID(),title='Проверка соединения';
  const pkg={name:title,key:id,schema:1,files:{'home.html':'<title>Пример</title><h1>Проверка связи</h1>'},
    screens:[{id:'home',file:'home.html',title:'Пример'}]};
  await who.api('items?id='+id,{rev:0,value:{id,title,package:pkg,count:1,kind:'board',time:Date.now()}});
  return id;
}
async function preview(guest,link){
  await guest.locator('#hub-files summary').click();
  await guest.locator('#teamJoin').click();
  const panel=connect(guest);
  await panel.getByLabel('Ссылка из сообщения').fill(link);
  await button(panel,'Проверить приглашение').click();
  await panel.getByText('Проверьте приглашение через интернет').waitFor();
  await panel.getByText(/Публичные узлы iroh/).waitFor();
  assert.ok(await button(panel,'Разрешить и подключиться').isDisabled());
  assert.doesNotMatch(await panel.innerText(),/iroh:\/\/|atlas:\/\/|[a-f0-9]{64}/);
}
async function stopThroughSettings(page){
  const panel=prefs(page);
  await button(panel,'Остановить связь через интернет').click();
  await button(panel.locator('.ap-question'),'Остановить подключения').click();
  await panel.getByText('Пробная связь остановлена',{exact:true}).waitFor();
}

(async()=>{
  assert.ok(process.env.ATLAS_INTERNET_BINARY,'Для теста укажите ATLAS_INTERNET_BINARY');
  const temp=await fs.realpath(await fs.mkdtemp(path.join(process.env.ATLAS_CHECK_DIR||os.tmpdir(),'atlas-internet-')));
  const errors=[],actions=[],guestDir=path.join(temp,'guest');
  let a,b,browser;
  async function open(who,route,narrow=false){
    const page=await browser.newPage({locale:'ru-RU',colorScheme:who===a?'dark':'light',reducedMotion:'reduce',
      viewport:narrow?{width:390,height:844}:{width:1280,height:840}});
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',req=>{
      if(req.method()!=='POST'||req.url()!==who.origin+'/api/team')return;
      const {action,host,consent}=req.postDataJSON();
      if(['internet_start','internet_stop','join','share'].includes(action))actions.push({action,host,consent});
    });
    await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedLink=text;}}}));
    await page.goto(who.origin+route);
    return page;
  }
  try{
    stage('Запуск владельца и проверка согласия');
    a=await client(path.join(temp,'owner'));
    const id=await createProject(a);
    browser=await pw[engine].launch({headless:true,executablePath:process.env.ATLAS_EXECUTABLE||undefined});
    const owner=await open(a,'/index.html?item='+id);
    const left=connect(owner);
    await owner.locator('#teamInvite').click();
    await left.getByText(/Публичные узлы iroh/).waitFor();
    assert.equal(await left.getByLabel('Служба проекта',{exact:true}).inputValue(),'internet');
    assert.equal((await settings(a)).internet.enabled,false);
    assert.ok(await button(left,'Создать ссылку').isHidden());
    await shot(owner,'owner');
    await owner.evaluate(()=>window.atlasLanguage.set('en'));
    await button(left,'Allow iroh connections').waitFor();
    await left.getByText(/Public iroh nodes/).waitFor();
    await shot(owner,'owner-en');
    await owner.evaluate(()=>window.atlasLanguage.set('ru'));
    await button(left,'Отмена').click();
    assert.deepEqual(actions,[]);
    stage('Запуск локального канала');
    await owner.locator('#teamInvite').click();
    await button(left,'Разрешить связь через iroh').click();
    await button(left,'Создать ссылку').waitFor();
    assert.deepEqual(actions,[{action:'internet_start',consent:true,host:true}]);
    const channel=(await settings(a)).internet;
    assert.ok(channel.running&&channel.enabled&&Number.isInteger(channel.test_port));
    assert.match(channel.url,/^iroh:\/\/[a-f0-9]{64}:\d+$/);
    assert.doesNotMatch(await left.innerText(),/iroh:\/\/|[a-f0-9]{64}/);
    process.env.ATLAS_INTERNET_TEST_PORT=String(channel.test_port);
    stage('Создание и копирование приглашения');
    await button(left,'Создать ссылку').click();
    await button(left,'Скопировать ссылку').click();
    await left.getByText(/Ссылка скопирована/).waitFor();
    const link=await owner.evaluate(()=>window.copiedLink);
    assert.ok(link?.startsWith('atlas://invite#'));
    const board=(await settings(a)).projects.find(p=>p.source===id).board;
    stage('Запуск гостя и открытие библиотеки');
    b=await client(guestDir);
    await require('./clients.cjs').configuredLibrary(b.origin);
    let guest=await open(b,'/library.html',true);
    stage('Предпросмотр приглашения без подключения');
    await preview(guest,link);
    await shot(guest,'guest');
    await guest.evaluate(()=>window.atlasLanguage.set('en'));
    await button(connect(guest),'Allow and connect').waitFor();
    await connect(guest).getByText(/Public iroh nodes/).waitFor();
    await shot(guest,'guest-en');
    await guest.evaluate(()=>window.atlasLanguage.set('ru'));
    await button(connect(guest),'Отклонить').click();
    assert.equal((await settings(b)).internet.enabled,false);
    assert.equal((await settings(b)).servers.length,0);
    assert.equal((await settings(a,board)).room.pending,'');
    stage('Повторный вход и сверка четырёх слов');
    await preview(guest,link);
    await connect(guest).getByLabel('Я согласен на пробную связь через iroh').check();
    assert.deepEqual(actions.map(e=>e.action),['internet_start','share']);
    await button(connect(guest),'Разрешить и подключиться').click();
    await words(guest).first().waitFor();
    assert.equal(actions.at(-1).consent,true);
    assert.equal((await settings(b)).internet.hosting,false);
    assert.equal((await b.api('items')).length,0);
    const guestWords=await words(guest).allTextContents();
    assert.equal(guestWords.length,4);
    await owner.bringToFront();await words(owner).first().waitFor();
    assert.ok(JSON.stringify(await words(owner).allTextContents())===JSON.stringify(guestWords));
    await left.getByLabel('Мы сверили все четыре слова, они совпали').check();
    await button(left,'Разрешить доступ').click();
    await left.getByText('Служба на связи').waitFor();
    await guest.bringToFront();await connect(guest).getByText('Служба на связи').waitFor();
    assert.equal((await b.api('items'))[0].id,board);
    await button(connect(guest),'Через интернет').click();
    await prefs(guest).getByText('Каналы по приглашению').waitFor();
    await shot(guest,'guest-settings');
    stage('Остановка канала и отправка сообщения без связи');
    await button(prefs(guest),'Остановить связь через интернет').click();
    await button(prefs(guest).locator('.ap-question'),'Отмена').click();
    assert.equal((await settings(b)).internet.enabled,true);
    await stopThroughSettings(guest);
    assert.equal((await settings(b)).internet.enabled,false);
    await guest.goto(b.origin+'/index.html?item='+board+'#panel=chat');
    const composer=guest.getByLabel('Сообщение команде');
    await composer.fill('Проверка отложенной доставки');
    await composer.press('Enter');
    await guest.locator('#teamPanel').getByText('Проверка отложенной доставки',{exact:true}).waitFor();
    assert.ok((await settings(b,board)).room.queued>0);
    stage('Перезапуск гостя и доставка очереди');
    await guest.close();await b.stop();b=null;
    b=await client(guestDir);
    guest=await open(b,'/index.html?item='+board);
    await guest.locator('#teamSettings').click();
    await nav(guest,'Через интернет');
    assert.equal((await settings(b)).internet.enabled,false);
    await button(prefs(guest),'Разрешить и возобновить связь').click();
    await prefs(guest).getByText('Пробная связь через интернет разрешена').waitFor();
    assert.deepEqual(actions.at(-1),{action:'internet_start',host:false,consent:true});
    await owner.bringToFront();
    await left.getByRole('link',{name:'Открыть общий проект'}).click();
    await owner.locator('#teamToggle').click();
    await owner.locator('#teamPanel').getByText('Проверка отложенной доставки',{exact:true}).waitFor();
    assert.equal((await a.team('state',{board})).feed.filter(e=>e.text==='Проверка отложенной доставки').length,1);
    stage('Проверка независимой остановки каналов');
    await owner.locator('#teamSettings').click();
    await nav(owner,'Служба обмена');
    assert.doesNotMatch(await prefs(owner).innerText(),/iroh:\/\/|[a-f0-9]{64}/);
    await nav(owner,'Напрямую между Mac');
    assert.equal(await prefs(owner).getByLabel('Сетевой адрес этого Mac').inputValue(),'127.0.0.1');
    await button(prefs(owner),'Запустить прямую связь').click();
    await prefs(owner).getByText('Прямая связь запущена').waitFor();
    await nav(owner,'Через интернет');
    await stopThroughSettings(owner);
    const final=await settings(a);
    assert.ok(!final.internet.enabled&&!final.internet.running&&final.direct.running);
    assert.deepEqual(errors,[]);
  }catch(error){
    reportFailure(error);
    return;
  }finally{
    stage('Закрытие браузера и временных профилей');
    await browser?.close();await b?.stop();await a?.stop();
    await fs.rm(temp,{recursive:true,force:true});
  }
  console.log('PASS',engine,'явное согласие владельца и гостя, четыре слова, повторный вход, очередь и независимая остановка iroh');
})().catch(reportFailure);
