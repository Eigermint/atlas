const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const browserType = require(process.env.ATLAS_PLAYWRIGHT || 'playwright')[process.env.ATLAS_ENGINE || 'chromium'];

(async () => {
  const browser = await browserType.launch({executablePath:process.env.ATLAS_EXECUTABLE});
  try {
    const page = await browser.newPage({locale:'ru-RU',viewport:{width:1440,height:940},colorScheme:'light'});
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const shots = process.env.ATLAS_SHOTS;
    const capture = async name => {if (shots) await page.screenshot({path:path.join(shots,name+'.png')});};
    const home = process.argv[2] || pathToFileURL(path.resolve(__dirname,'../library.html')).href;
    await page.goto(home);
    const button = name => page.getByRole('button',{name,exact:true});
    const nav = page.getByRole('navigation',{name:'Рабочее пространство'});
    await nav.waitFor();
    await page.getByRole('heading',{name:'Проверьте идею до первой правки в коде'}).waitFor();
    await capture('welcome');
    await button('Создать холст').click();
    const name = 'Рабочий проект с длинным именем для проверки раскладки';
    await page.locator('#libdialog input').fill(name);
    await page.locator('#libdialog .primary').click();
    await page.locator('#empty').waitFor();
    await page.locator('#files').setInputFiles({name:'one.html',mimeType:'text/html',buffer:Buffer.from('<title>Регистрация инвестора</title><h1>Профиль</h1>')});
    await page.locator('.card').waitFor();
    await page.locator('#libraryHome').click();
    await page.getByRole('heading',{name:'Рабочий стол'}).waitFor();
    await page.getByRole('link',{name:'Продолжить · '+name,exact:true}).waitFor();
    await page.locator('.libentry').filter({hasText:name}).locator('summary').click();
    await button('Закрепить').click();
    await nav.getByText(name,{exact:true}).waitFor();
    await nav.getByText('Главная',{exact:true}).click();
    await page.keyboard.press('Meta+k');
    await page.locator('#libquery').fill('инвестора');
    const hit = page.locator('#hub-hits').getByText('Регистрация инвестора',{exact:true});
    await hit.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#libquery').inputValue(),'');
    await page.getByRole('combobox',{name:'Тема интерфейса'}).selectOption('dark');
    await page.locator('html[data-atlas-color=dark]:not(.atlas-theme-change)').waitFor();
    await page.reload();
    await nav.waitFor();
    await page.locator('html[data-atlas-color=dark]').waitFor();
    await nav.getByText(name,{exact:true}).waitFor();
    await capture('home-dark');
    await page.getByRole('combobox',{name:'Тема интерфейса'}).selectOption('light');
    await page.locator('html[data-atlas-color=light]:not(.atlas-theme-change)').waitFor();
    await capture('home-light');
    await page.emulateMedia({reducedMotion:'reduce'});
    for (const width of [1024,760,390]) {
      await page.setViewportSize({width,height:844});
      await page.locator('#libnew').waitFor();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth), true, 'overflow '+width);
      for(const field of ['#libnew','#hub-files summary','.libappearance select']) {
        const rect=await page.locator(field).boundingBox();
        assert(rect && rect.x>=0 && rect.x+rect.width<=width,'outside: '+field+' @ '+width);
      }
      if(width<=760) {
        const menu=button('Меню рабочего пространства');
        await menu.click();await nav.waitFor();await page.keyboard.press('Escape');
        await nav.waitFor({state:'hidden'});
      }
      await capture('home-'+width);
    }
    await button('Настроить вид').click();
    const view = page.getByRole('dialog',{name:'Настроить рабочий стол'});
    await view.getByLabel('Скрывать содержание превью').check();
    await view.getByRole('button',{name:'Готово'}).click();
    await page.reload();
    await page.locator('.libcard').first().waitFor();
    assert.equal(await page.locator('.libcover iframe').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS hub: onboarding, return, pin, screen search, theme, privacy and small screens');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
