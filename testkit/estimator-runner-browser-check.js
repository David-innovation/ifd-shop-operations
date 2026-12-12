'use strict';
/* The estimator's hall, stairs and landing: a classic runner down the middle, 69 cm at most, with stair rods.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/estimator-runner-browser-check.js [screenshot folder] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-runner-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push({to, body}), mailer:{ready:true, from:'sales@innovationflooringdirect.com', send:async () => ({ref:'x'})}, texter:{ready:true, send:async (to, body) => { texts.push({to, body}); return {ref:'t'}; }}});
  const L = app.rules, today = L.todayISO();
  app.store.setDoc(docPath('settings/main'), {fitters:['Gary'], estimators:['Davy Snr'], msgs:{testOnly:false, allow:[]}});
  app.store.setDoc(docPath('jobs/m'), {id:'m', v:1, ref:'M-RUN1', status:'open', type:'Fitting', date:'', diary:false, customer:{name:'Runner Test', phone:'07700 900555', postcode:'G81 1AA'},
    rooms:{}, quotes:{}, lines:{}, brief:{choices:[{k:'c', title:'Test carpet', unit:'m', w:4}], rooms:[{name:'Hall, stairs and landing', want:'c', also:['Stair runner']}], also:[]}, pre:{m:{kind:'measure', date:today, who:'Davy Snr', status:'booked'}}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1100, height:1600}}), errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
    await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1).body)[1]); await page.click('#b2'); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
    await page.waitForFunction(i => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:i})); return !document.querySelector('#sheet').hidden; }, 'm', {timeout:15000});
    await page.locator('#sheet').getByRole('button', {name:'Submit findings'}).first().click();
    await page.waitForSelector('#fr0Hsl');
    await page.fill('#fr0StepCount', '13'); await page.fill('#fr0StepWid', '86'); await page.fill('#fr0StepTread', '25'); await page.fill('#fr0StepRiser', '20');
    await page.locator('#fr0Runner').check(); await page.fill('#fr0RunnerWid', '72');
    assert.match(await page.locator('#fr0Need').innerText(), /the runner width, 69 cm at most/, 'a runner wider than 69 cm is caught');
    await page.fill('#fr0RunnerWid', '69'); await page.selectOption('#fr0RunnerFinish', 'whipping'); await page.selectOption('#fr0Rods', 'Gold');
    assert.equal(await page.locator('#fr0RodN').inputValue(), '13', 'rods default to one a step');
    assert.doesNotMatch(await page.locator('#fr0Need').innerText(), /runner width|stair rods/);
    assert.match(await page.locator('#fr0Hsl').innerText(), /real solid metal/i);
    if (OUT) await page.locator('#fr0Hsl').screenshot({path:path.join(OUT, 'estimator-runner.png')});
    await page.locator('#fr0Runner').uncheck(); assert.equal(await page.locator('#fr0RunnerWid').count(), 0, 'untick and it is full width again');
    assert.deepEqual(errors, []);
    console.log('ESTIMATOR RUNNER BROWSER CHECK: PASS');
  } catch (e){ console.log('FAIL: ' + e.message); process.exitCode = 1; }
  finally { await browser.close(); app.server.close(); fs.rmSync(dir, {recursive:true, force:true}); process.exit(process.exitCode || 0); }
})();
