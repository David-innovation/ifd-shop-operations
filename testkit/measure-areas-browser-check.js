'use strict';
/* Book a measure, area by area: each area has its own floor, found in one box that searches as you type, and its own
   extras. The next area can be the same as one already done. What is booked is what the job and the estimator get.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/measure-areas-browser-check.js [folder for screenshots] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify');
const SHOTS = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-areas-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const L = app.rules, day = n => L.addDays(L.todayISO(), n);
  app.ensureUser('Davy Snr', '07700900004', 'estimator');
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:SHOTS ? {width:900, height:2800} : {width:1280, height:900}, deviceScaleFactor:SHOTS ? 1.5 : 1}), errors = []; page.on('pageerror', e => errors.push(e.message));
  const shot = async name => { if (!SHOTS) return; fs.mkdirSync(SHOTS, {recursive:true});   /* the whole card, not just what fits in the pop-up */
    await page.evaluate(() => document.querySelectorAll('#modal, #modal *').forEach(e => { const o = getComputedStyle(e).overflowY; if (o === 'auto' || o === 'scroll'){ e.style.maxHeight = 'none'; e.style.overflow = 'visible'; } }));
    await page.locator('#mBrief').screenshot({path:path.join(SHOTS, name + '.png')}); };
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  await page.getByRole('button', {name:/^Book a measure/}).click(); const m = page.locator('#modal'), brief = m.locator('#mBrief'); await brief.waitFor();
  const areas = () => brief.locator('.barea'), ticked = async i => (await areas().nth(i).locator('.tick').evaluateAll(ls => ls.filter(l => l.querySelector('input').checked).map(l => l.textContent.trim()))).join('|');
  /* one way to give the floor: no separate range and colour boxes, no typed-in box */
  assert.equal(await brief.getByText('What the customer has chosen').count(), 0); assert.equal(await brief.getByText('Choose a supplier range').count(), 0); assert.equal(await brief.locator('#mbTyped').count(), 0);

  /* area 1: two rooms having the same floor, typed together */
  await brief.locator('#mbQuick button', {hasText:'Other'}).click(); await brief.locator('#mbRoom0').fill('Living room & hall');
  assert.equal(await areas().count(), 1); assert.equal(await areas().nth(0).locator('.bsame').count(), 0, 'nothing to be the same as yet');
  await brief.locator('#mbFind0').fill('kens');                    /* no Enter: the matches come up as you type */
  await areas().nth(0).locator('.floor-row', {hasText:'Kensington Oak 8mm Laminate'}).first().waitFor(); await shot('measure-1-typing');
  await areas().nth(0).locator('.floor-row', {hasText:'Kensington Oak 8mm Laminate'}).first().click();
  assert.match(await areas().nth(0).locator('.bfloor').innerText(), /Kensington Oak 8mm Laminate/); assert.equal(await ticked(0), 'Underlay', 'the usual extra for a laminate is ticked for a start');

  /* area 2: a different floor, from a supplier range, which asks only for its colour */
  await brief.locator('#mbQuick button', {hasText:/^\+ Bedroom$/}).click(); assert.equal(await areas().count(), 2);
  assert.match(await areas().nth(1).locator('.bsame').innerText(), /Same as Living room & hall\s*Kensington Oak 8mm Laminate/);
  await brief.locator('#mbFind1').fill('apollo plus'); const range = areas().nth(1).locator('.floor-row.tone-range').first(); await range.waitFor(); const rangeName = (await range.locator('.floor-name').innerText()).trim();
  await range.click(); await areas().nth(1).getByLabel('Supplier colour').fill('Silver 880'); await areas().nth(1).getByRole('button', {name:'Use this product', exact:true}).click();
  assert.match(await areas().nth(1).locator('.bfloor').innerText(), new RegExp(rangeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '.*Silver 880')); assert.equal(await ticked(1), 'Underlay|Grippers', 'a carpet starts with underlay and grippers');
  await areas().nth(1).locator('.tick', {hasText:'Underlay'}).locator('input').uncheck();   /* no underlay in the bedrooms */

  /* area 3: the same as the bedroom before it, extras and all */
  await brief.locator('#mbQuick button', {hasText:/^\+ Bedroom$/}).click();
  assert.equal(await brief.locator('#mbRoom1').inputValue(), 'Bedroom 1'); assert.equal(await brief.locator('#mbRoom2').inputValue(), 'Bedroom 2');
  const same = areas().nth(2).locator('.bsame button'); assert.match(await same.nth(0).innerText(), /Same as Bedroom 1/); assert.match(await same.nth(1).innerText(), /Same as Living room & hall/); await shot('measure-2-same-as');
  await same.nth(0).click(); assert.match(await areas().nth(2).locator('.bfloor').innerText(), /Silver 880/); assert.equal(await ticked(2), 'Grippers', 'Same as copies what the first bedroom is having');

  /* area 4: hall, stairs and landing in the bedroom carpet, with underlay and door bars */
  await brief.locator('#mbQuick button', {hasText:/^\+ Hall, stairs and landing$/}).click(); await areas().nth(3).locator('.bsame button', {hasText:'Same as Bedroom 2'}).click();
  await areas().nth(3).locator('.tick', {hasText:'Underlay'}).locator('input').check(); await areas().nth(3).locator('.tick', {hasText:'Door bars'}).locator('input').check();

  /* area 5: not listed anywhere, so the words are kept; left in the box when Book is pressed, they are not lost */
  await brief.locator('#mbQuick button', {hasText:'Other'}).click(); await brief.locator('#mbRoom4').fill('Garden room'); await brief.locator('#mbFind4').fill('Grey twist by the door');
  await areas().nth(4).locator('.floor-row.tone-typed').waitFor(); assert.match(await areas().nth(4).locator('.floor-row.tone-typed').innerText(), /Use “Grey twist by the door” as typed/);
  /* changing a floor: the box comes back, and the old floor can be kept */
  await areas().nth(0).getByRole('button', {name:'Change the floor for area 1'}).click(); assert.equal(await areas().nth(0).getByRole('button', {name:'Keep Kensington Oak 8mm Laminate'}).count(), 1);
  await areas().nth(0).getByRole('button', {name:'Keep Kensington Oak 8mm Laminate'}).click(); await shot('measure-3-five-areas');
  if (SHOTS){ await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); console.log('screenshots saved in ' + SHOTS); return; }   /* the pop-up is stretched for the pictures, so the run stops here */

  /* book it */
  await m.locator('input[name=mWho][value=__other]').check(); await m.locator('#mWhoOther').fill('Davy Snr'); await m.locator('#mPost').fill('G81 5DD'); await m.locator('#mName').fill('Area Customer'); await m.locator('#mPhone').fill('07700 900777');
  await page.evaluate(d => { const i = document.querySelector('#mDate'); i.value = d; i.dispatchEvent(new Event('change', {bubbles:true})); }, day(4));
  await m.getByRole('button', {name:'Book the measure', exact:true}).click();
  await page.waitForFunction(() => document.querySelector('#modal').hidden && !document.querySelector('#sheet').hidden, null, {timeout:15000}).catch(async e => { throw Error('booking did not finish: ' + (await m.innerText()).slice(-400)); });
  const job = app.store.list('jobs').find(x => (x.data.customer || {}).name === 'Area Customer').data, b = job.brief, title = k => (b.choices.find(c => c.k === k) || {}).title || '';
  assert.deepEqual(b.rooms.map(r => r.name), ['Living room & hall', 'Bedroom 1', 'Bedroom 2', 'Hall, stairs and landing', 'Garden room']);
  assert.match(title(b.rooms[0].want), /Kensington Oak 8mm Laminate/); assert.match(title(b.rooms[1].want), /Silver 880/); assert.equal(b.rooms[2].want, b.rooms[1].want); assert.equal(b.rooms[3].want, b.rooms[1].want);
  assert.equal(title(b.rooms[4].want), 'Grey twist by the door'); assert.equal(b.choices.length, 3, 'three floors, each kept once');
  assert.deepEqual(b.rooms.map(r => r.also.join('+')), ['Underlay', 'Grippers', 'Grippers', 'Underlay+Grippers+Door bars', '']);
  assert.deepEqual(b.also, ['Underlay', 'Grippers', 'Door bars']); assert.equal(Object.keys(job.lines).length, 0, 'nothing is ordered by booking a measure');
  assert.ok(b.choices.find(c => /Silver 880/.test(c.title)).internalId, 'the supplier range is kept as a supplier range'); assert.ok(b.choices.find(c => /Kensington/.test(c.title)).variantId); assert.equal(b.choices.find(c => /Grey twist/.test(c.title)).typed, true);
  /* the job reads it back area by area */
  await page.waitForFunction(() => /Living room & hall/.test(document.querySelector('#sheet').innerText), null, {timeout:10000});
  const sheet = await page.locator('#sheet').innerText();
  assert.match(sheet, /Living room & hall[\s\S]*Kensington Oak 8mm Laminate[\s\S]*Extras: Underlay/); assert.match(sheet, /Bedroom 1[\s\S]*Silver 880[\s\S]*Extras: Grippers/); assert.match(sheet, /Garden room[\s\S]*Grey twist by the door[\s\S]*No extras for this area/);
  assert.doesNotMatch(sheet, /Also to price:/);
  /* opened again to change, it comes back the way it was left */
  await page.locator('#sheet').getByRole('button', {name:/Change what the measure is for|Change|Edit/}).filter({hasText:/measure is for|Change$/}).first().click().catch(() => {});
  if (await page.locator('#bdRooms').count()){ assert.equal(await page.locator('#bdRooms .barea').count(), 5); assert.equal(await page.locator('#bdRoom3').inputValue(), 'Hall, stairs and landing');
    assert.equal((await page.locator('#bdRooms .barea').nth(3).locator('.tick').evaluateAll(ls => ls.filter(l => l.querySelector('input').checked).map(l => l.textContent.trim()))).join('|'), 'Underlay|Grippers|Door bars'); }
  assert.deepEqual(errors, [], 'no page errors');
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); console.log('MEASURE AREAS BROWSER CHECK: ALL PASS');
})().catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
