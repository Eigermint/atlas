const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const engine = process.env.ATLAS_ENGINE || 'chromium';
const browserType = require(process.env.ATLAS_PLAYWRIGHT || 'playwright')[engine];
const root = path.resolve(__dirname, '..');

const byRole = (scope,role,name) => scope.getByRole(role,{name,exact:true});
const button = (scope,name) => byRole(scope,'button',name);
const select = (scope,name) => byRole(scope,'combobox',name);
const shot = async (page,label) => {
  if(!process.env.ATLAS_SHOTS)return;
  await page.waitForFunction(()=>!document.documentElement.classList.contains('atlas-loading')&&document.fonts.status==='loaded');
  await page.screenshot({path:path.join(process.env.ATLAS_SHOTS,engine+'-'+label+'.png'),animations:'disabled'});
};
function watch(page){
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push('External request');});
  page.setDefaultTimeout(7500);
  return errors;
}

async function home(browser,web){
  const page=await browser.newPage({locale:'en-US',viewport:{width:1440,height:940},reducedMotion:'reduce'});
  const errors=watch(page);
  await page.goto(pathToFileURL(path.join(web,'library.html')).href);
  await page.locator('#libnew').waitFor();
  await shot(page,'welcome-en');
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await byRole(page,'navigation','Workspace').waitFor();
  await byRole(page,'heading','Test your idea before you change the code').waitFor();
  const bar=page.locator('.libbar');
  await select(bar,'Theme').selectOption('dark');
  await page.locator('html[data-atlas-color=dark]').waitFor();
  const search=byRole(bar,'searchbox','Search by name');
  await search.fill('/create');
  await page.locator('#hub-hits').getByText('Create canvas',{exact:true}).waitFor();
  await select(bar,'Interface language').selectOption('ru');
  await byRole(page,'navigation','Рабочее пространство').waitFor();
  assert.equal(await search.count(),0);
  assert.equal(await page.locator('#libquery').inputValue(),'/create');
  await select(bar,'Язык интерфейса').selectOption('en');
  await search.fill('');
  await page.reload();
  await select(bar,'Interface language').waitFor();
  assert.equal(await select(bar,'Interface language').inputValue(),'en');
  assert.equal(await select(bar,'Theme').inputValue(),'dark');
  for(const width of [760,390,320]){
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'layout '+width);
    for(const control of [select(bar,'Theme'),select(bar,'Interface language'),button(bar,'Create canvas')]){
      const box=await control.boundingBox();
      assert.ok(box && box.x>=0 && box.x+box.width<=width,'toolbar '+width);
    }
    await shot(page,'welcome-en-'+width);
  }
  await select(bar,'Interface language').selectOption('ru');
  await byRole(page,'heading','Проверьте идею до первой правки в коде').waitFor();
  await shot(page,'welcome-ru-320');
  await select(bar,'Язык интерфейса').selectOption('en');
  await page.setViewportSize({width:1280,height:840});
  await button(bar,'Create canvas').click();
  const dialog=page.locator('#libdialog');
  await dialog.getByLabel('Name',{exact:true}).fill('Сохранить');
  await button(dialog,'Create').click();
  await page.locator('#empty').waitFor();
  assert.equal(await page.locator('#projectname').textContent(),'Сохранить');
  await page.locator('#files').setInputFiles({
    name:'one.html',mimeType:'text/html',
    buffer:Buffer.from('<title>Комментарии</title><textarea aria-label="Заметка">Сохранить</textarea>')
  });
  const card=page.locator('.card[data-id="one"]');
  await card.waitFor();
  assert.equal(await card.locator('.handle b').textContent(),'Комментарии');
  await button(page.locator('#nav'),'Комментарии').waitFor();
  await button(page,'Library').click();
  await byRole(page,'link','Continue · Сохранить').waitFor();
  assert.equal(await page.locator('.libmeta strong').filter({hasText:/^Сохранить$/}).count(),1);
  await shot(page,'home-en');
  const shared='shared-'+'a'.repeat(32);
  await page.evaluate(async id=>{
    const pkg={schema:1,key:id,name:'Тест',files:{'one.html':'<p>First</p>'},screens:[{id:'one',file:'one.html'}]};
    await entryIO('put',{id,title:'Тест',count:1,kind:'board',package:pkg,time:Date.now()});
  },shared);
  await page.goto(pathToFileURL(path.join(web,'index.html')).href+'?item='+shared+'#frame=late');
  await page.getByText('Waiting for the linked screen to sync.',{exact:true}).waitFor();
  await page.evaluate(()=>{
    const update=structuredClone(data);
    update.screens.push({id:'late',page:'Second',file:'late.html'});
    update.files['late.html']='<title>Second</title>';
    loadBoard(update,normalize(update));
  });
  await page.waitForFunction(()=>window.atlasCanvas.selection().id==='late');
  assert.equal(await page.evaluate(()=>window.atlasCanvas.selection().page),'Second');
  await page.evaluate(()=>{
    window.atlasCanvas.focus('one');
    loadBoard(data,normalize(data));
  });
  assert.equal(await page.evaluate(()=>window.atlasCanvas.selection().id),'one');
  assert.deepEqual(errors,[]);
  await page.close();
}

async function canvas(browser,web){
  const page=await browser.newPage({locale:'ru-RU',reducedMotion:'reduce',viewport:{width:1280,height:840}});
  const errors=watch(page);
  const local=pathToFileURL(path.join(web,'examples/live.html')).href;
  await page.goto(local+'#frame=estimate');
  await page.waitForFunction(()=>window.atlasCanvas?.selection().id==='estimate');
  const menu=page.locator('.menu');
  await menu.locator('summary').click();
  await select(menu,'Язык интерфейса').selectOption('en');
  await select(menu,'Interface language').waitFor();
  if(await menu.evaluate(n=>n.open))await menu.locator('summary').click();
  const card=page.locator('.card[data-id="estimate"]');
  await card.locator('.run-inline').click();
  const live=card.frameLocator('iframe.live-frame');
  const qty=live.getByLabel('Количество');
  await qty.fill('9');
  assert.equal(await qty.evaluate(node=>{try{void node.ownerDocument.defaultView.parent.atlasLanguage;return true;}catch{return false;}}),false);
  await page.evaluate(()=>{
    window.beforeLocale={frame:document.querySelector('iframe.live-frame'),view:document.querySelector('#world').style.transform};
    window.changes=[];
    window.addEventListener('atlas-language',event=>window.changes.push(event.detail));
  });
  await card.locator('.expand').click();
  await button(page,'Back to canvas').waitFor();
  await page.evaluate(()=>window.atlasLanguage.set('ru'));
  await button(page,'На холст').waitFor();
  assert.equal(await qty.inputValue(),'9');
  await page.evaluate(()=>window.atlasLanguage.set('en'));
  await button(page,'Back to canvas').click();
  assert.equal(await qty.inputValue(),'9');
  assert.equal(await page.evaluate(()=>window.beforeLocale.frame===document.querySelector('iframe.live-frame')&&window.beforeLocale.view===document.querySelector('#world').style.transform),true);
  assert.deepEqual(await page.evaluate(()=>window.changes),[{mode:'ru',lang:'ru'},{mode:'en',lang:'en'}]);
  await shot(page,'canvas-en');
  await page.goto(local+'#frame=note');
  const note=page.locator('.card[data-id="note"]');
  await note.locator('.run-inline').click();
  const notebook=note.frameLocator('iframe.live-frame');
  const draft=notebook.getByLabel('Текст заметки');
  await draft.fill('Сохранить · Комментарии');
  await notebook.getByText('Saved',{exact:true}).waitFor();
  await page.evaluate(()=>window.atlasLanguage.set('ru'));
  await notebook.getByText('Сохранено',{exact:true}).waitFor();
  assert.equal(await draft.inputValue(),'Сохранить · Комментарии');
  await page.evaluate(()=>window.atlasLanguage.set('en'));
  await menu.locator('summary').click();
  const download=page.waitForEvent('download');
  await button(menu,'Download HTML for presentation').click();
  const copy=path.join(web,'standalone.html');
  await (await download).saveAs(copy);
  await page.goto(pathToFileURL(copy).href);
  await page.locator('.card[data-id="estimate"]').waitFor();
  assert.equal(await page.locator('#libraryHome').count(),0);
  assert.equal(await page.locator('script[src]').count(),0);
  await page.evaluate(()=>window.atlasLanguage.set('en'));
  await button(page,'Add screens').waitFor();
  await page.evaluate(()=>window.atlasLanguage.set('system'));
  await button(page,'Добавить экраны').waitFor();
  const compare=encodeURIComponent(JSON.stringify(['note','estimate']));
  await page.goto(local+'#compare='+compare);
  const panes=page.locator('#comparePanes select');
  await page.locator('#compareView[open]').waitFor();
  assert.deepEqual(await panes.evaluateAll(nodes=>nodes.map(n=>n.value)),['note','estimate']);
  await page.evaluate(()=>window.atlasLanguage.set('en'));
  await select(page.locator('#compareView'),'Right · screen').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#compareView').waitFor({state:'hidden'});
  await page.goto(local+'#frame=watch');
  await page.waitForFunction(()=>window.atlasCanvas.selection().id==='watch');
  assert.deepEqual(errors,[]);
  await page.close();
}

(async()=>{
  const web=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'atlas-locale-')));
  let browser;
  try{
    for(const file of ['index.html','examples','ui','library.html','library.css','library.js','catalog.py']){
      await fs.cp(path.join(root,file),path.join(web,file),{recursive:true});
    }
    const words=JSON.parse(await fs.readFile(path.join(web,'ui/english.json'),'utf8'));
    const runtime=await fs.readFile(path.join(web,'ui/locale.js'),'utf8');
    for(const file of ['index.html','examples/live.html']){
      const content=await fs.readFile(path.join(web,file),'utf8');
      const embedded=content.split('<script id="atlas-english" type="application/json">')[1].split('</script>')[0];
      assert.deepEqual(JSON.parse(embedded),words,'Regenerate '+file+' with ui/locale.py and bridge.py pack');
      assert.ok(content.includes('<script id="atlas-language">'+runtime+'</script>'));
    }
    execFileSync(process.env.ATLAS_PYTHON||'python3',['-B',path.join(web,'catalog.py')]);
    browser=await browserType.launch({headless:true,executablePath:process.env.ATLAS_EXECUTABLE||undefined});
    await home(browser,web);
    await canvas(browser,web);
    console.log('PASS Atlas locales, isolated content, theme, links and standalone HTML ('+engine+')');
  } finally {
    await browser?.close();
    await fs.rm(web,{recursive:true,force:true});
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
