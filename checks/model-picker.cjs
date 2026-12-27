// Delayed catalogs must not overwrite the user's current endpoint, selection, or credential.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const {once}=require('node:events');
const path=require('node:path');
const {client,configuredLibrary}=require('./clients.cjs');
const pw=require(process.env.ATLAS_PLAYWRIGHT||'playwright');
const engine=process.env.ATLAS_ENGINE||'chromium';

async function run(){
  const temp=await fs.mkdtemp(path.join(process.env.ATLAS_CHECK_DIR||os.tmpdir(),'atlas-picker-'));
  let browser,app,release,started,refreshing,resume,refreshCount=0;
  const waiting=new Promise(done=>{refreshing=done;});
  const pause=new Promise(done=>{resume=done;});
  const slow=new Promise(done=>{started=done;});
  const block=new Promise(done=>{release=done;});
  const requests=[],errors=[];
  const provider=http.createServer(async(req,res)=>{
    requests.push({method:req.method,url:req.url,secret:!!req.headers.authorization});
    if(req.url==='/old/models'){started();await block;}
    if(req.url==='/new/models'&&!req.headers.authorization){
      refreshCount++;
      if(refreshCount===2){refreshing();await pause;}
      if(refreshCount===3){res.writeHead(503);res.end();return;}
    }
    res.writeHead(200,{'Content-Type':'application/json'});
    const ids=req.url==='/old/models'?['stale']:req.url==='/empty/models'?[]:['chat/one','chat/two','chat/two','bad id'];
    res.end(JSON.stringify({data:ids.map(id=>({id}))}));
  });
  try{
    provider.listen(0,'127.0.0.1');await once(provider,'listening');
    const base='http://127.0.0.1:'+provider.address().port;
    app=await client(temp);
    await configuredLibrary(app.origin);
    browser=await pw[engine].launch({headless:true,executablePath:process.env.ATLAS_EXECUTABLE||undefined});
    const page=await browser.newPage({locale:'ru-RU',viewport:{width:1180,height:730},colorScheme:'dark'});
    page.setDefaultTimeout(7500);page.on('pageerror',err=>errors.push(err.message));
    await page.goto(app.origin+'/library.html');
    await page.locator('#hub-tools').getByRole('button',{name:'Помощники'}).click();
    const modal=page.locator('#atlasPreferences');
    await modal.getByRole('button',{name:'Добавить помощника',exact:true}).click();
    await modal.getByRole('button',{name:/Внешний API/}).click();
    const input=name=>modal.getByLabel(name,{exact:true});
    const address=input('Адрес сервиса'),model=modal.getByRole('combobox',{name:'Модель',exact:true}),secret=input('Секретный ключ на этом Mac');
    await input('Имя в обсуждениях').fill('Локальный редактор');
    await address.fill(base+'/old');
    await slow;
    await address.fill(base+'/new');
    await modal.getByText('Доступно моделей: 2',{exact:true}).waitFor();
    await model.selectOption('chat/two');
    release();
    const refresh=modal.getByRole('button',{name:'Обновить список'});
    await refresh.click();
    await waiting;
    await model.selectOption('chat/one');resume();
    await modal.getByText('Доступно моделей: 2',{exact:true}).waitFor();
    assert.equal(await model.inputValue(),'chat/one');
    await refresh.click();
    await modal.locator('.ap-model-status.ap-problem').waitFor();
    assert.equal(await model.inputValue(),'chat/one');
    assert.deepEqual(await model.locator('option').evaluateAll(rows=>rows.map(r=>r.value)),['','chat/one','chat/two']);
    await secret.fill('temporary-key');
    await model.selectOption('chat/one');
    await address.fill(base+'/empty');
    await modal.getByText('Сервис не вернул список моделей.',{exact:true}).waitFor();
    assert.equal(await secret.inputValue(),'');
    assert.equal(await model.inputValue(),'');
    assert.ok(await model.isDisabled());
    await address.fill(base+'/restored');
    await model.selectOption('chat/two');
    await modal.getByRole('button',{name:'Добавить помощника',exact:true}).click();
    await modal.getByText('Подключение сохранено',{exact:true}).waitFor();
    const saved=(await app.team('settings')).models;
    assert.equal(saved.length,1);assert.equal(saved[0].model,'chat/two');assert.equal(saved[0].url,base+'/restored');
    assert.equal(saved[0].has_secret,false);
    assert.ok(requests.every(e=>e.method==='GET'&&e.url.endsWith('/models')));
    assert.ok(requests.some(r=>r.secret&&r.url==='/new/models'));
    assert.ok(!requests.some(r=>r.secret&&r.url!=='/new/models'));
    assert.deepEqual(errors,[]);
    console.log('PASS',engine,'model list, delayed response, refresh, key isolation, empty catalog and recovery');
  }finally{
    release();resume();
    await browser?.close();
    await app?.stop();
    provider.closeAllConnections();provider.close();
    await fs.rm(temp,{recursive:true,force:true});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
