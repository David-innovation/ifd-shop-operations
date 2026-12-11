'use strict';
/* The walk-in quote, simplified and colour-coded: New sale goes straight to it, one tap per floor type, one row per floor,
   one unit for both sizes, one price breakdown with the working folded away, and a finish screen that leads with what the
   customer chose. Made-up customers on the stand-in Shopify.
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
  const page = await browser.newPage({viewport:{width:1280, height:1400}}), errors = []; page.on('pageerror', e => errors.push(e.message));
  const shot = async name => { if (OUT) await page.screenshot({path:path.join(OUT, name + '.png')}); };
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');

  /* 1. New sale opens the quote itself: no pop-up in between */
  await page.getByRole('button', {name:'New sale', exact:true}).first().click();
  await page.waitForSelector('#catalogueList.walkin-simple .catalogue-product');
  assert.equal(await page.evaluate(() => location.hash), '#walkin'); assert.equal(await page.evaluate(() => document.querySelector('#modal').hidden), true);
  assert.ok(await page.getByRole('button', {name:'Direct sale: customer knows what they need'}).isVisible());
  /* 2. the page is cleared for the job: no banners, no dropdowns, no refresh button */
  assert.equal(await page.evaluate(() => document.body.classList.contains('walkin-page')), true);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#shopSlotEscalation,#shopInboxAlert')].filter(e => e.offsetParent !== null).length), 0);
  assert.equal(await page.getByLabel('Product category').isVisible(), false); assert.equal(await page.getByLabel('Product status').isVisible(), false);
  assert.equal(await page.locator('#view').getByRole('button', {name:'Search / refresh'}).count(), 0);
  /* 3. one row per floor: type tag, price per square metre first, stock badge */
  const first = page.locator('.catalogue-product').filter({hasText:'Royale Oak 12mm Herringbone Laminate'});
  assert.equal(await first.locator('.tone-tag').innerText(), 'LAMINATE'); assert.match(await first.locator('.catalogue-price').innerText(), /^£10\.99 per m² · £20\.18 a pack \(1\.836 m²\)\s*36 in stock/);
  assert.equal(await first.locator('.catalogue-category').count(), 0); assert.doesNotMatch(await first.innerText(), /Staff ordering details|ACTIVE/);
  assert.equal((await first.innerText()).split('Royale Oak 12mm Herringbone Laminate').length - 1, 1, 'the name is shown once');
  assert.match(await page.locator('.catalogue-product').filter({hasText:'Silver twist carpet'}).locator('.tone-tag').innerText(), /CARPET/);
  const underlayRows = () => page.locator('.catalogue-product').filter({hasText:'Underlay'}).count();
  assert.ok(await underlayRows() >= 1, 'underlays are in the full list');
  await shot('walkin-1-floors');
  /* 4. one tap per floor type; underlays stay out of the laminate list */
  await page.locator('.walkin-chips').getByRole('button', {name:'Laminate', exact:true}).click();
  await page.waitForFunction(() => document.querySelector('.walkin-chips .cat-laminate').classList.contains('on') && ![...document.querySelectorAll('.catalogue-product')].some(c => /Underlay/.test(c.textContent)));
  assert.equal(await page.getByLabel('Product category').inputValue(), 'laminate'); assert.equal(await underlayRows(), 0);
  await page.locator('.walkin-chips').getByRole('button', {name:'All floors', exact:true}).click(); await page.waitForFunction(() => document.querySelector('.walkin-chips .cat-all').classList.contains('on'));

  /* 5. the room: one unit for both sizes, the area in plain figures, one breakdown */
  await page.locator('.catalogue-product').filter({hasText:'Kensington Oak 8mm Laminate'}).getByRole('button', {name:'Choose this floor', exact:true}).click();
  const m = page.locator('#modal'); await m.getByLabel('Length value for room 1').waitFor();
  assert.equal(await m.getByLabel('Width unit for room 1').isVisible(), false);
  await m.getByLabel('Length value for room 1').fill('4.2'); await m.getByLabel('Width value for room 1').fill('3.6');
  await page.waitForFunction(() => /Estimated total: £423\.88/.test(document.querySelector('#modal').innerText));
  assert.equal(await m.locator('p.banner[role=status]').innerText(), 'Area: 15.12 m²');
  assert.match(await m.locator('.walkin-room > summary').innerText(), /Kensington Oak 8mm Laminate · 4\.20 × 3\.60 m/);       // the heading keeps up as sizes are typed
  assert.equal(await m.locator('[aria-label^="Cost breakdown room"]').isVisible(), false);                                    // not shown twice
  const lines = m.locator('.walkin-breakdown .why-line'); assert.equal(await lines.count(), 4);
  assert.deepEqual(await lines.locator('summary b').allInnerTexts(), ['Flooring: £225.00', 'Fitting: £151.20', 'Fitting care package: £22.68', 'Delivery: £25.00']);
  assert.equal(await lines.nth(1).locator('p').isVisible(), false);                                                           // the working is folded away
  await lines.nth(1).locator('summary').click(); assert.match(await lines.nth(1).locator('p').innerText(), /15\.12 m² × £10\.00 per m²/);
  await lines.nth(1).locator('summary').click();
  assert.doesNotMatch(await m.innerText(), /Choose fitting, collection or delivery\.|Fitting included at the saved rate/);
  await shot('walkin-2-room');
  /* feet and inches for both in one choice; a different unit for the width when it is asked for */
  await m.getByLabel('Length unit for room 1').selectOption('ftin');
  assert.equal(await m.getByLabel('Width unit for room 1').inputValue(), 'ftin'); assert.equal(await m.getByLabel('Width inches for room 1').isVisible(), true);
  await m.getByRole('button', {name:'Width in a different unit'}).click(); await m.getByLabel('Width unit for room 1').selectOption('cm');
  await m.getByLabel('Length value for room 1').fill('12'); await m.getByLabel('Length inches for room 1').fill('6'); await m.getByLabel('Width value for room 1').fill('300');
  await page.waitForFunction(() => /Area: 11\.43 m²/.test(document.querySelector('#modal p.banner[role=status]').textContent));
  assert.equal(await m.locator('p.banner[role=status]').innerText(), '12 ft 6 in × 300 cm = 3.81 × 3.00 m · Area: 11.43 m²');
  /* a second room brings back each room's own costs */
  await m.getByRole('button', {name:'Add room', exact:true}).click();
  await page.waitForFunction(() => document.querySelectorAll('#modal .walkin-room').length === 2);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#modal [aria-label^="Cost breakdown room"]')].map(e => e.hidden)), [false, false]);
  await m.getByRole('button', {name:'Remove room', exact:true}).click(); await page.waitForFunction(() => document.querySelectorAll('#modal .walkin-room').length === 1);

  /* 6. the finish leads with what the customer chose */
  await m.getByRole('button', {name:'Agree price / continue', exact:true}).click(); await page.fill('#catalogueCustomer', 'ZZ TEST Walkin'); await page.fill('#cataloguePhone', '07700900555');
  await m.getByRole('button', {name:'Save customer and quote', exact:true}).click();
  await page.waitForFunction(() => /Walk-in quote ready/.test(document.querySelector('#modal').innerText), null, {timeout:20000});
  assert.equal(await m.getByRole('button', {name:'Book fitting', exact:true}).isVisible(), true); assert.equal(await m.getByRole('button', {name:'Email quote', exact:true}).isVisible(), true);
  assert.equal(await m.getByRole('button', {name:/^Arrange (delivery|collection)$/}).count(), 0);
  await m.getByText('Customer changed their mind?').click(); assert.equal(await m.getByRole('button', {name:'Arrange delivery instead', exact:true}).isVisible(), true); assert.equal(await m.getByRole('button', {name:'Arrange collection instead', exact:true}).isVisible(), true);
  await shot('walkin-3-finish');
  /* leaving the quote puts the rest of the system back as it was */
  await m.getByRole('button', {name:'Close', exact:true}).last().click(); await page.getByRole('button', {name:'Today', exact:true}).first().click();
  await page.waitForFunction(() => !document.body.classList.contains('walkin-page'));
  assert.deepEqual(errors, []);
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('ALL PASS: New sale straight to the quote, floor type buttons, one row per floor, one unit, one breakdown, matching finish');
})().catch(e => { console.error('FAILED:', e.message.split('\n').slice(0, 6).join(' | ')); process.exit(1); });
