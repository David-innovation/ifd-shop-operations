'use strict';
/* The quote, as the shop's notepad: New quote opens a sheet that takes one room at a time (room, size, floor, accessories,
   fitting), then the next room with the same floor or a different one. The floor list page is still there for browsing.
   Made-up customers on the stand-in Shopify.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/walkin-simple-browser-check.js */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify');
const OUT = process.env.SHOTS || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-walkin-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:1500}}), errors = []; page.on('pageerror', e => errors.push(e.message));
  const shot = async name => { if (OUT) await page.screenshot({path:path.join(OUT, name + '.png')}); };
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const m = page.locator('#modal');

  /* 1. the button says New quote and opens the sheet where you are: no list of stock first */
  assert.equal(await page.locator('#newSaleTop').textContent(), 'New quote'); assert.equal(await page.getByRole('button', {name:'New sale', exact:true}).count(), 0);
  await page.getByRole('button', {name:/^New quote/}).click(); await m.getByLabel('Room name 1').waitFor();   /* the big button on the start screen */
  assert.equal(await page.evaluate(() => location.hash), '#today'); assert.match(await m.innerText(), /^New quote/);
  assert.deepEqual(await m.locator('.walkin-step > h4').allInnerTexts().then(a => a.map(t => t.replace(/\s+/g, ' ').trim())), ['1 ROOM', '2 SIZE', '3 FLOOR', '4 ACCESSORIES', '5 FITTING']);
  /* room: one tap */
  await m.locator('.walkin-picks').getByRole('button', {name:'Bedroom', exact:true}).click(); assert.equal(await m.getByLabel('Room name 1').inputValue(), 'Bedroom');
  await m.locator('.walkin-picks').getByRole('button', {name:'Living room', exact:true}).click();
  /* size: one unit for both, the area in plain figures */
  assert.equal(await m.getByLabel('Width unit for room 1').isVisible(), false);
  await m.getByLabel('Length value for room 1').fill('4.2'); await m.getByLabel('Width value for room 1').fill('3.6');
  await page.waitForFunction(() => document.querySelector('#modal p.banner[role=status]')?.textContent === 'Area: 15.12 m²');
  /* floor: typed inside the sheet */
  assert.equal(await m.getByRole('button', {name:'Different floor', exact:true}).count(), 0, 'nothing to copy yet, so the search is already open');
  await m.getByLabel('Find product for room 1').fill('kens');
  const pick = m.locator('.walkin-catalogue-results').getByRole('button', {name:/^Use Kensington Oak 8mm Laminate/}); await pick.waitFor(); await page.waitForFunction(() => document.querySelectorAll('#modal .walkin-catalogue-results .result').length === 1);   // the list narrows as they type
  await shot('quote-1-floor-search'); await pick.click();
  await page.waitForFunction(() => /Estimated total: £423\.88/.test(document.querySelector('#modal').innerText));
  assert.match(await m.locator('.walkin-room > summary').innerText(), /Living room\s+Kensington Oak 8mm Laminate · 4\.20 × 3\.60 m/);
  /* accessories and fitting are two plain blocks */
  assert.deepEqual(await m.locator('.walkin-step.s4 input[type=checkbox]').evaluateAll(a => a.map(x => x.getAttribute('aria-label'))), ['Underlay required room 1', 'Beading required room 1']);
  assert.deepEqual(await m.locator('.walkin-step.s5 input[type=checkbox]').evaluateAll(a => a.map(x => x.getAttribute('aria-label')).slice(0, 3)), ['Fitting required room 1', 'Uplift and disposal room 1', 'Move furniture room 1']);
  await m.getByLabel('Beading required room 1').check(); await page.waitForFunction(() => /Beading/.test(document.querySelector('#modal .walkin-breakdown').innerText));
  /* one breakdown, the working folded away */
  assert.equal(await m.locator('[aria-label^="Cost breakdown room"]').isVisible(), false);
  const lines = m.locator('.walkin-breakdown .why-line'); assert.equal(await lines.nth(0).locator('p').isVisible(), false);
  await lines.nth(0).locator('summary').click(); assert.match(await lines.nth(0).locator('p').innerText(), /9 packs of 2 m²/); await lines.nth(0).locator('summary').click();
  await shot('quote-2-room-done');

  /* 2. next room: the same floor, or a different one */
  await m.getByRole('button', {name:'Next room', exact:true}).click();
  await page.waitForFunction(() => document.querySelectorAll('#modal .walkin-room').length === 2);
  assert.match(await m.innerText(), /Same floor as Living room, or a different one\?/);
  await m.locator('.walkin-picks').getByRole('button', {name:'Hall', exact:true}).click();
  await m.getByLabel('Length value for room 2').fill('3'); await m.getByLabel('Width value for room 2').fill('1.2');
  await shot('quote-3-next-room');
  await m.getByRole('button', {name:'Different floor', exact:true}).click(); await m.getByLabel('Find product for room 2').fill('royale');
  await m.locator('.walkin-catalogue-results').getByRole('button', {name:/^Use Royale Oak 12mm Herringbone Laminate/}).click();
  await page.waitForFunction(() => /Royale Oak 12mm Herringbone Laminate · 3\.00 × 1\.20 m/.test(document.querySelector('#modal').innerText));
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#modal [aria-label^="Cost breakdown room"]')].map(e => e.hidden)), [false, false]);   // two rooms: each shows its own costs
  await m.getByRole('button', {name:'No more rooms', exact:true}).click();
  assert.equal(await m.getByLabel('Room name 2').isVisible(), false);

  /* 3. save, and the finish leads with what the customer chose */
  await m.getByRole('button', {name:'Agree price / continue', exact:true}).click(); await page.fill('#catalogueCustomer', 'ZZ TEST Sheet'); await page.fill('#cataloguePhone', '07700900555');
  await m.getByRole('button', {name:'Save customer and quote', exact:true}).click();
  await page.waitForFunction(() => /Walk-in quote ready/.test(document.querySelector('#modal').innerText), null, {timeout:20000});
  const saved = app.store.list('jobs').map(d => d.data).find(j => j.customer?.name === 'ZZ TEST Sheet'); assert.ok(saved, 'the quote is saved as a job record');
  assert.deepEqual(Object.values(saved.rooms).map(r => r.name), ['Living room', 'Hall']); assert.equal(new Set(Object.values(saved.rooms).map(r => r.want)).size, 2); assert.equal(saved.rooms.r0.spec.beading, true);
  assert.equal(await m.getByRole('button', {name:'Book fitting', exact:true}).isVisible(), true); assert.equal(await m.getByRole('button', {name:/^Arrange (delivery|collection)$/}).count(), 0);
  await m.getByText('Customer changed their mind?').click(); assert.equal(await m.getByRole('button', {name:'Arrange delivery instead', exact:true}).isVisible(), true);
  await m.getByRole('button', {name:'Close', exact:true}).last().click();

  /* 4. the floor list is still there for browsing, and choosing from it opens the same sheet with that floor in room 1 */
  await page.evaluate(() => { location.hash = '#walkin'; }); await page.waitForSelector('#catalogueList.walkin-simple .catalogue-product');
  assert.equal(await page.evaluate(() => document.body.classList.contains('walkin-page')), true);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#shopSlotEscalation,#shopInboxAlert')].filter(e => e.offsetParent !== null).length), 0);
  const first = page.locator('.catalogue-product').filter({hasText:'Royale Oak 12mm Herringbone Laminate'});
  assert.equal(await first.locator('.tone-tag').innerText(), 'LAMINATE'); assert.match(await first.locator('.catalogue-price').innerText(), /^£10\.99 per m² · £20\.18 a pack \(1\.836 m²\)\s*36 in stock/);
  await page.locator('.walkin-chips').getByRole('button', {name:'Laminate', exact:true}).click();
  await page.waitForFunction(() => document.querySelector('.walkin-chips .cat-laminate').classList.contains('on') && ![...document.querySelectorAll('.catalogue-product')].some(c => /Underlay/.test(c.textContent)));
  await page.locator('.catalogue-product').filter({hasText:'Kensington Oak 8mm Laminate'}).getByRole('button', {name:'Choose this floor', exact:true}).click();
  await m.getByLabel('Room name 1').waitFor(); assert.match(await m.locator('.walkin-chosen').innerText(), /Kensington Oak 8mm Laminate/); assert.ok(await m.getByRole('button', {name:'Change floor for room 1', exact:true}).isVisible());
  /* feet and inches for both in one choice; a different unit for the width when it is asked for */
  await m.getByLabel('Length unit for room 1').selectOption('ftin'); assert.equal(await m.getByLabel('Width unit for room 1').inputValue(), 'ftin');
  await m.getByRole('button', {name:'Width in a different unit'}).click(); await m.getByLabel('Width unit for room 1').selectOption('cm');
  await m.getByLabel('Length value for room 1').fill('12'); await m.getByLabel('Length inches for room 1').fill('6'); await m.getByLabel('Width value for room 1').fill('300');
  await page.waitForFunction(() => document.querySelector('#modal p.banner[role=status]').textContent === '12 ft 6 in × 300 cm = 3.81 × 3.00 m · Area: 11.43 m²');
  await m.getByRole('button', {name:'Cancel', exact:true}).click();
  assert.deepEqual(errors, []);
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('ALL PASS: New quote opens the sheet, five steps per room, floor typed in the sheet, next room same or different floor, saved, floor list still works');
})().catch(e => { console.error('FAILED:', e.message.split('\n').slice(0, 6).join(' | ')); process.exit(1); });
