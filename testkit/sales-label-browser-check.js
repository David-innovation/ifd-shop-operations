'use strict';
/* Sales labels from stock search: the shop is told a product's price, RRP and saving, makes an A5 sales label from
   them, and types in a roll end label. Run with:
   PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/sales-label-browser-check.js [screenshot folder]
   Made-up stock only; the stand-in Shopify is used so nothing real is touched. Prices come from the real price list. */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || process.env.SHOTS || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-labels-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  app.store.setDoc(docPath('settings/main'), {fitters:['Tess'], bays:['W4-01']});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const ctx = await browser.newContext({viewport:{width:1280, height:1100}, deviceScaleFactor:OUT ? 2 : 1}), page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  /* nobody signed in can see a label */
  assert.notEqual((await page.request.get(base + '/sales-label?kind=product&name=Sirius&price=10', {maxRedirects:0}).catch(e => ({status:() => 0}))).status(), 200);
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const modal = page.locator('#modal'), said = re => page.waitForFunction(r => new RegExp(r).test(document.querySelector('#modal').innerText), re.source, {timeout:10000});
  const popup = async click => { const [p] = await Promise.all([ctx.waitForEvent('page'), click()]); await p.waitForSelector('#label'); await p.evaluate(() => document.fonts.ready); return p; };

  /* 1. stock search tells the shop about the product: its price, the RRP and the saving */
  await page.evaluate(() => { location.hash = '#stock'; }); await page.waitForSelector('#stockSearch');
  await page.fill('#stockSearch', 'sirius'); await page.press('#stockSearch', 'Enter');
  await page.locator('button.row', {hasText:'Sirius'}).first().click();
  await page.waitForSelector('#labelFigs'); let t = await page.locator('#labelPanel').innerText();
  /* the stand-in Shopify prices this carpet itself, at £20.00 a square metre with no RRP */
  assert.match(t, /£20\.00\s+our price per m²/i); assert.match(t, /The product’s own price\. No RRP is on file, so its label shows the price without a saving\./); assert.doesNotMatch(t, /RRP per m²/);
  assert.match(await page.locator('#labelAbout').innerText(), /Deep frisé carpet\. \d+ colours\. 3, 4 and 5 m wide\./);


  /* 2. the sales label: the words can be changed, the price cannot */
  await modal.getByRole('button', {name:'Make a sales label', exact:true}).click(); await page.waitForSelector('#salesLabelForm');
  assert.equal(await page.inputValue('#labelName'), 'Sirius'); assert.match(await modal.innerText(), /The price and RRP come from what David has uploaded and cannot be changed here/);
  assert.equal(await modal.locator('#salesLabelForm input[type=number]').count(), 0, 'no price box to type in');
  await page.fill('#labelLine', 'Thick, warm and you can clean it with bleach');
  await page.fill('#labelDetails', 'Deep frisé carpet with an 18 mm pile. 20 year stain and wear warranty. 12 colours, 3, 4 and 5 m wide.');
  let label = await popup(() => modal.getByRole('button', {name:'Make the label', exact:true}).click());
  t = await label.locator('#label').innerText();
  for (const want of [/SIRIUS/i, /THICK, WARM AND YOU CAN CLEAN IT WITH BLEACH/i, /18 mm pile/, /Our price/, /£20\s*\.00/, /per square metre/, /What it costs in your home/, /Bedroom\s+3 m × 4 m\s+£240\.00/i, /INNOVATION FLOORING DIRECT/i]) assert.match(t, want);
  assert.doesNotMatch(t, /RRP|save/i);
  const box = await label.locator('#label').boundingBox(), foot = await label.locator('#label .foot').boundingBox(), rooms = await label.locator('#label .rooms').boundingBox();
  assert.ok(Math.abs(box.width / box.height - 148 / 210) < 0.01, 'the label is A5'); assert.ok(rooms.y + rooms.height <= foot.y + 1, 'nothing runs into the footer');
  assert.match(await label.locator('.tools').innerText(), /Print the label/);
  await label.close();
  await modal.getByRole('button', {name:'Not now', exact:true}).click();

  /* 3. a roll end label is typed in: what it is, colour, size, RRP and price now */
  await page.getByRole('button', {name:'Roll end label', exact:true}).first().click(); await page.waitForSelector('#rollEndForm');
  await page.fill('#reName', 'Sirius'); await page.fill('#reColour', 'Linen'); await page.fill('#reLen', '2.3'); await page.fill('#reWid', '4');
  await page.fill('#reRrp', '100'); await page.fill('#rePrice', '150'); await modal.getByRole('button', {name:'Make the label', exact:true}).click(); await said(/The RRP has to be more than the price now/);
  await page.fill('#reRrp', '367.90'); assert.match(await page.locator('#reSum').innerText(), /2\.30 × 4\.00 m is 9\.20 m²\. The customer saves £217\.90, 59% off\./);
  label = await popup(() => modal.getByRole('button', {name:'Make the label', exact:true}).click());
  t = await label.locator('#label').innerText();
  for (const want of [/ROLL END/i, /SIRIUS, LINEN/i, /One piece only\. Take it away today\./, /2\.30 M × 4\.00 M/i, /9\.20\s+square metres/i, /RRP £367\.90/, /Now\s+£150\s*\.00\s+for the whole piece/i, /You save\s+£217\.90\s+59% off/i, /Sold as seen/]) assert.match(t, want);
  if (OUT) await label.locator('#label').screenshot({path:path.join(OUT, '3-roll-end-label.png')});
  await label.close();

  /* 4. with an RRP on file, as Sirius has in the real price list, the label shows the saving and the room examples */
  const q = o => base + '/sales-label?' + Object.entries(o).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const plain = await ctx.newPage(); await plain.goto(q({kind:'product', name:'Sirius', line:'Thick, warm and you can clean it with bleach', details:'Deep frisé carpet with an 18 mm pile. 20 year stain and wear warranty. 12 colours, 3, 4 and 5 m wide.', price:23.43, rrp:39.99})); await plain.evaluate(() => document.fonts.ready); t = await plain.locator('#label').innerText();
  for (const want of [/RRP £39\.99 per m²/, /£23\s*\.43/, /You save\s+£16\.56\s+a square metre/i, /What that saves in your home/, /Bedroom\s+3 m × 4 m\s+RRP £479\.88\s+£281\.16\s+SAVE £198\.72/i, /Whole upstairs\s+50 m²\s+RRP £1,999\.50\s+£1,171\.50\s+SAVE £828\.00/i]) assert.match(t, want);
  if (OUT) await plain.locator('#label').screenshot({path:path.join(OUT, '2-sales-label.png')});
  await plain.goto(q({kind:'product', name:'Riverstone Oak', line:'Waterproof floor', details:'6.5 mm SPC click flooring. Underlay already attached.', price:24.99})); await plain.evaluate(() => document.fonts.ready); t = await plain.locator('#label').innerText();
  assert.match(t, /WATERPROOF FLOOR/i); assert.match(t, /What it costs in your home/); assert.doesNotMatch(t, /RRP|save/i); assert.match(t, /Living room\s+4 m × 5 m\s+£499\.80/);
  if (OUT) await plain.locator('#label').screenshot({path:path.join(OUT, '4-label-no-rrp.png')});
  assert.equal((await plain.request.get(base + '/sales-label?kind=rollend&name=X&len=2&wid=4&rrp=10&price=20')).status(), 400);
  await plain.close();

  assert.deepEqual(errors, []);
  await browser.close(); await new Promise(r => app.server.close(r));
  console.log('PASS sales labels: price, RRP and saving in stock search, an A5 sales label, a typed roll end label');
})().catch(e => { console.error(e); process.exit(1); });
