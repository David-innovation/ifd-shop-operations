'use strict';
/* Low stock. Boxed flooring at 10 boxes or fewer gets a pallet reordered, the start screen says how many products are
   low, and the Low stock page lets the shop name a supplier, mark a product discontinued and bring it back.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/low-stock-browser-check.js [folder for screenshots] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const shots = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-low-stock-')), texts = [], shop = fake.make(), V701 = 'gid://shopify/ProductVariant/701', V703 = 'gid://shopify/ProductVariant/703';
  shop.state.avail = 6; shop.state.avail2 = 8;                                   /* Royale Oak: 6 boxes, nobody knows the supplier. Kensington Oak: 8 boxes, from Kellars */
  shop.state.suppliers = {[V703]:'Kellars'}; shop.state.orderNames = {[V703]:'Kellars StepClick Smooth 8mm, Kensington'};
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret', AUTO_ORDERS:'off'},   /* the hourly check is run by hand here */
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), mailer:{ready:true, from:'sales@innovationflooringdirect.com', send:async () => ({ref:'test-mail'})}, lowStockPauseMs:0, log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port, L = app.rules, ago = n => new Date(Date.now() - n * 86400000).toISOString();
  app.store.setDoc(docPath('settings/main'), {bays:['W4-01', 'W4-02', 'GOODS-IN'], msgs:{testOnly:true, allow:['orders@kellars.example']}});
  app.store.setDoc(docPath('settings/supplierContacts'), {rows:{k:{id:'k', name:'Kellars', email:'orders@kellars.example', phone:''}}});
  app.store.setDoc(docPath('stocktake/main'), {status:'done', source:'shopify', doneAt:ago(0), startedAt:ago(0), applied:{}});
  assert.deepEqual(await app.lowStock.scan(), {ok:true, low:2});
  const orders = () => app.store.list('deliveries').map(r => Object.assign({id:r.id}, r.data)), linesOf = () => orders().flatMap(o => Array.from(L.dLines(o)).map(l => o.supplier + ': ' + L.fmtQty(l.qty, l.unit) + ' of ' + l.title));
  assert.deepEqual(linesOf(), ['Kellars: 1 pallet of Kensington Oak 8mm Laminate']);
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']}), errors = [];
  const ctx = await browser.newContext({viewport:{width:1280, height:900}, deviceScaleFactor:shots ? 2 : 1}), page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/operations-inbox/status', r => r.fulfill({json:{pending:0, enabled:true, accounts:[]}}));
  await page.route('**/api/goods-in/search**', r => r.fulfill({json:{products:[{id:'gid://shopify/ProductVariant/702', productId:'gid://shopify/Product/72', title:'Harbour Oak Engineered Wood', unit:'packs', locations:[]}]}}));
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2'); await page.waitForSelector('#stockPanel');
  const snap = async name => { if (!shots) return; fs.mkdirSync(shots, {recursive:true}); await page.waitForTimeout(300); await page.screenshot({path:path.join(shots, name + '.png'), fullPage:true}); };
  const flat = async sel => (await page.locator(sel).innerText()).replace(/\s*\n\s*/g, ' | '), said = () => page.locator('#message').innerText();

  /* ----- the start screen says two products are low, quietly, and the red list is not touched ----- */
  const low = page.getByRole('button', {name:/^Low stock: 2$/}); await low.waitFor();
  assert.equal(await page.locator('.dz-row:not(#stockPanel .dz-row) .tc-tag', {hasText:/^Send order$/i}).count(), 0, 'a reorder for the shop’s own stock is not a red row');
  await low.click(); await page.waitForURL(/\/low-stock$/); await page.getByRole('heading', {name:'Low stock', exact:true}).waitFor(); await page.waitForSelector('#need:not([hidden])');
  assert.match(await flat('.rule'), /Boxed flooring is reordered when 10 boxes or fewer are left: one full pallet\. \| Carpet and vinyl rolls are reordered when the last 5 m is left: one new roll\./);
  assert.match(await flat('#need'), /^1 \| Low, and no supplier saved \|.*\| Royale Oak 12mm Herringbone Laminate \| Boxed flooring \| 6 boxes \| left/);
  assert.match(await flat('#send'), /^1 \| Low, on an order ready to send \|.*\| Kensington Oak 8mm Laminate \| Boxed flooring · Kellars · 1 pallet on order IFD-PO-[0-9A-F]{10} \| 8 boxes \| left/);
  await snap('1-low-stock');

  /* ----- name the supplier and the pallet goes on their order ----- */
  await page.locator('#need button', {hasText:'Save and order'}).click(); assert.equal(await said(), 'Type the supplier for Royale Oak 12mm Herringbone Laminate.');
  await page.getByLabel('Supplier for Royale Oak 12mm Herringbone Laminate').fill('Acme Floors'); await page.getByLabel('Supplier’s product name for Royale Oak 12mm Herringbone Laminate').fill('Royal Oak HB 12mm');
  await page.locator('#need button', {hasText:'Save and order'}).click(); await page.waitForFunction(() => /supplier saved/.test(document.querySelector('#message').textContent));
  assert.equal(await said(), 'Royale Oak 12mm Herringbone Laminate: supplier saved. One pallet is on the order for Acme Floors, ready to check and send.');
  assert.deepEqual(linesOf().sort(), ['Acme Floors: 1 pallet of Royale Oak 12mm Herringbone Laminate', 'Kellars: 1 pallet of Kensington Oak 8mm Laminate']);
  assert.equal(await page.locator('#need').isHidden(), true); assert.match(await flat('#send'), /^2 \| Low, on an order ready to send/);

  /* ----- discontinued: its pallet comes off the order and it is never reordered; it can be brought back ----- */
  await page.locator('#send .row', {hasText:'Kensington Oak'}).getByRole('button', {name:'Discontinued', exact:true}).click(); await page.waitForFunction(() => /marked discontinued/.test(document.querySelector('#message').textContent));
  assert.deepEqual(linesOf(), ['Acme Floors: 1 pallet of Royale Oak 12mm Herringbone Laminate'], 'the unsent Kellars order had nothing else on it, so it is gone');
  assert.match(await flat('#disc'), /^1 \| Discontinued \| Kensington Oak 8mm Laminate \| 8 boxes left · not reordered \| Bring back$/);
  await app.lowStock.scan(); assert.equal(linesOf().length, 1, 'the next hourly check leaves it alone');
  /* any product can be discontinued, low or not */
  await page.fill('#find', 'harbour'); await page.locator('#findList button', {hasText:'Mark discontinued'}).click(); await page.waitForFunction(() => /Harbour Oak Engineered Wood is marked discontinued/.test(document.querySelector('#message').textContent));
  assert.match(await flat('#disc'), /^2 \| Discontinued \|.*Harbour Oak Engineered Wood \| Not reordered \| Bring back/);
  await snap('2-discontinued');
  await page.locator('#disc .row', {hasText:'Kensington Oak'}).getByRole('button', {name:'Bring back', exact:true}).click(); await page.waitForFunction(() => /back on the reorder list/.test(document.querySelector('#message').textContent));
  assert.deepEqual(linesOf().sort(), ['Acme Floors: 1 pallet of Royale Oak 12mm Herringbone Laminate', 'Kellars: 1 pallet of Kensington Oak 8mm Laminate']);

  /* ----- the order itself: nobody can book a pallet in as "1", and the email reads as an order for stock ----- */
  await page.goto(base + '/#deliveries'); await page.locator('#view .row', {hasText:'Kellars'}).click(); await page.waitForFunction(() => /Low-stock reorder for the shop/.test(document.querySelector('#sheet')?.innerText || ''));
  const sheet = await page.locator('#sheet').innerText(); assert.match(sheet, /Ordered 1 pallet\. Arrived 0 pallets\. Still to come 1 pallet\./); assert.doesNotMatch(sheet, /Arrived, usable/i);
  await page.locator('#sheet').getByRole('button', {name:'Order now', exact:true}).click(); const modal = page.locator('#modal');
  await page.waitForFunction(() => document.querySelector('#modal input[type=email]')?.value === 'orders@kellars.example');
  await modal.getByLabel('Your staff name').fill('Trish'); await modal.getByRole('button', {name:'Preview order email', exact:true}).click(); await page.waitForFunction(() => /Review supplier order/.test(document.querySelector('#modal')?.innerText || ''));
  assert.match(await modal.innerText(), /1 pallet — Kellars StepClick Smooth 8mm, Kensington — for our stock/); await snap('3-reorder-email');
  await modal.getByRole('button', {name:'Cancel', exact:true}).click();
  assert.deepEqual(errors, [], 'no page errors');
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); console.log('LOW STOCK BROWSER CHECK: ALL PASS');
})().catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
