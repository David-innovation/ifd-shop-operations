'use strict';
/* Where stock is: any product or roll can be moved between the two warehouses and the shop floor, with a bay if it has
   one, and every move is kept with who did it.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/stock-move-browser-check.js [screenshot folder] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-move-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'}, fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  app.store.setDoc(docPath('settings/main'), {bays:['W1-01', 'W2-04']});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:1100}}), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2'); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const modal = page.locator('#modal');
  const openItem = async (q, name) => { await page.evaluate(() => { document.querySelector('#modal').hidden = true; location.hash = '#stock'; }); await page.waitForSelector('#stockSearch'); await page.fill('#stockSearch', q); await page.press('#stockSearch', 'Enter'); await page.locator('button.row', {hasText:name}).first().click(); await modal.getByRole('button', {name:'Move', exact:true}).first().waitFor(); };
  const move = async (place, bay) => { await modal.getByRole('button', {name:'Move', exact:true}).first().click(); await page.waitForSelector('#moveStockForm'); await page.selectOption('#movePlace', place); if (bay !== undefined) await page.selectOption('#moveBay', bay);
    await modal.getByRole('button', {name:'Move it', exact:true}).click(); await page.waitForSelector('#moveDone'); return modal.innerText(); };
  /* a pack product: not recorded, then into Warehouse 4 bay W1-01, then out to the shop floor */
  await openItem('kensington', 'Kensington'); assert.match(await modal.innerText(), /Where it is not recorded/);
  assert.match(await move('Warehouse 4', 'W1-01'), /is now in Warehouse 4, W1-01\./);
  await openItem('kensington', 'Kensington'); assert.match(await modal.innerText(), /Warehouse 4, W1-01/);
  await modal.getByRole('button', {name:'Move', exact:true}).first().click(); await page.waitForSelector('#moveStockForm'); assert.match(await page.locator('#moveNow').innerText(), /Now: Warehouse 4, W1-01/);
  await page.selectOption('#movePlace', 'Shop floor'); await page.selectOption('#moveBay', ''); if (OUT) await modal.locator('.dialog, > *').first().screenshot({path:path.join(OUT, 'move-stock.png')});
  await modal.getByRole('button', {name:'Move it', exact:true}).click(); await page.waitForSelector('#moveDone'); assert.match(await modal.innerText(), /is now in Shop floor\./);
  const rec = Object.values(Object.fromEntries(app.store.list('bays').map(r => [r.id, r.data])))[0]; assert.equal(rec.place, 'Shop floor'); assert.equal(rec.moves.length, 2); assert.equal(rec.moves[1].from, 'Warehouse 4, W1-01'); assert.equal(rec.moves[1].to, 'Shop floor'); assert.equal(rec.moves[1].byName, 'David');
  await openItem('kensington', 'Kensington'); await modal.getByRole('button', {name:'Move', exact:true}).first().click(); await page.waitForSelector('#moveHistory'); assert.match(await page.locator('#moveHistory').innerText(), /Warehouse 4, W1-01 to Shop floor, by David/);
  /* a carpet roll can be moved too */
  await openItem('sirius', 'Sirius'); assert.match(await move('Warehouse 8', 'W2-04'), /is now in Warehouse 8, W2-04\./);
  assert.deepEqual(errors, []); await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('PASS stock move: products and rolls moved between the warehouses and the shop floor, with bay and history');
})().catch(e => { console.error(e); process.exit(1); });
