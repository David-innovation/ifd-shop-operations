'use strict';
/* The owner can take Shopify's figures as the opening stock without counting bay by bay. Nothing in Shopify changes;
   the decision is recorded, and the "Awaiting opening stocktake" warnings stop.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/stocktake-accept-browser-check.js */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-take-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:1000}}), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  await page.waitForFunction(() => /Awaiting opening stocktake/.test(document.body.innerText));
  const before = shop.state.calls.length;
  await page.evaluate(() => { location.hash = '#stocktake'; });
  const use = page.getByRole('button', {name:'Use Shopify’s figures as the opening stock', exact:true}); await use.waitFor();
  assert.equal(await page.getByRole('button', {name:'Start the opening stocktake', exact:true}).isVisible(), true, 'counting bay by bay is still offered');
  await use.click(); const m = page.locator('#modal'); assert.match(await m.innerText(), /Nothing in Shopify is changed\./);
  await m.getByRole('button', {name:'Cancel', exact:true}).click(); assert.equal(app.store.getDoc('stocktake/main').exists, false, 'cancel changes nothing');
  await use.click(); await m.getByRole('button', {name:'Yes, Shopify is the opening stock', exact:true}).click();
  await page.waitForFunction(() => /Shopify’s figures were taken as the opening stock/.test(document.querySelector('#view').innerText));
  const take = app.store.getDoc('stocktake/main').data; assert.equal(take.status, 'done'); assert.equal(take.source, 'shopify'); assert.ok(take.doneAt && take.doneBy);
  assert.deepEqual(shop.state.calls.slice(before).filter(c => /Adjust|Set|Draft|Create|Delete/.test(c)), [], 'no stock figure in Shopify was written');
  assert.equal(await page.getByRole('button', {name:'Use Shopify’s figures as the opening stock', exact:true}).count(), 0);
  await page.evaluate(() => { location.hash = '#today'; }); await page.waitForTimeout(600);
  assert.doesNotMatch(await page.locator('body').innerText(), /Awaiting opening stocktake/);
  await page.reload(); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live'); await page.waitForTimeout(600);
  assert.doesNotMatch(await page.locator('body').innerText(), /Awaiting opening stocktake/, 'it stays done after a refresh');
  assert.deepEqual(errors, []);
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('ALL PASS: owner takes Shopify’s figures as the opening stock, nothing written to Shopify, warnings gone');
})().catch(e => { console.error('FAILED:', e.message.split('\n').slice(0, 5).join(' | ')); process.exit(1); });
