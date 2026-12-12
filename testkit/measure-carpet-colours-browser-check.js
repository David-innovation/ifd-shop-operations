'use strict';
/* Book a measure: a carpet is picked by its colour only. The website lists every colour in every width; the search shows
   one row per colour, both while the whole product list is still being read and once it has been. The widths ride along.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/measure-carpet-colours-browser-check.js [folder for screenshots] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const SHOTS = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-colours-')), texts = [], shop = fake.make();
  shop.state.widthCarpet = true; shop.state.catalogueDelay = 6000;   /* the whole list is slow, as on the real store */
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret', AUTO_ORDERS:'off'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const L = app.rules, day = n => L.addDays(L.todayISO(), n);
  app.ensureUser('Davy Snr', '07700900004', 'estimator');
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1100, height:1200}, deviceScaleFactor:SHOTS ? 1.5 : 1}), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  await page.getByRole('button', {name:/^Book a measure/}).click(); const m = page.locator('#modal'), brief = m.locator('#mBrief'); await brief.waitFor();
  const areas = () => brief.locator('.barea'), rows = async i => (await areas().nth(i).locator('.floor-row.tone-carpet .floor-name').allInnerTexts()).map(t => t.trim());
  const wanted = ['Sirius Deep Frisé Carpet · Linen', 'Sirius Deep Frisé Carpet · Cream', 'Sirius Deep Frisé Carpet · Blanched White'];

  /* 1. straight away, before the whole list has been read: the quick look-up, still one row per colour */
  await brief.locator('#mbQuick button', {hasText:/^\+ Living room$/}).click(); await brief.locator('#mbFind0').fill('sirius');
  await areas().nth(0).locator('.floor-row.tone-carpet').first().waitFor();
  assert.ok(!shop.state.calls.includes('OpsCatalogue') || shop.state.calls.includes('OpsSearch'), 'the quick look-up was used');
  assert.deepEqual(await rows(0), wanted, 'one row for each colour, no widths'); assert.doesNotMatch((await rows(0)).join(' '), /\d\s*m\b/);
  if (SHOTS){ fs.mkdirSync(SHOTS, {recursive:true}); await areas().nth(0).screenshot({path:path.join(SHOTS, 'carpet-colours.png')}); }
  await areas().nth(0).locator('.floor-row', {hasText:'Sirius Deep Frisé Carpet · Cream'}).click();
  assert.match(await areas().nth(0).locator('.bfloor').innerText(), /Sirius Deep Frisé Carpet · Cream/); assert.doesNotMatch(await areas().nth(0).locator('.bfloor').innerText(), /\dm\b/);
  assert.equal((await areas().nth(0).locator('.tick').evaluateAll(ls => ls.filter(l => l.querySelector('input').checked).map(l => l.textContent.trim()))).join('|'), 'Underlay|Grippers', 'it is treated as a carpet');

  /* 2. once the whole list is in, the same search gives the same rows */
  await page.waitForFunction(() => true, null, {timeout:1000}); await page.waitForTimeout(6500);
  await brief.locator('#mbQuick button', {hasText:/^\+ Bedroom$/}).click(); await brief.locator('#mbFind1').fill('sirius linen');
  await areas().nth(1).locator('.floor-row.tone-carpet').first().waitFor();
  assert.deepEqual(await rows(1), ['Sirius Deep Frisé Carpet · Linen'], 'typing the colour narrows it to that colour, once');
  await areas().nth(1).locator('.floor-row', {hasText:'Sirius Deep Frisé Carpet · Linen'}).click();

  /* 3. New build: one tick puts underlay, grippers and door bars on every area; the customer picks the underlay and the bar colour once */
  const ticked = async i => (await areas().nth(i).locator('.tick').evaluateAll(ls => ls.filter(l => l.querySelector('input').checked).map(l => l.textContent.trim()))).join('|');
  const offered = async i => (await areas().nth(i).locator('.tick').evaluateAll(ls => ls.map(l => l.textContent.trim()))).join('|');
  assert.equal(await offered(0), 'Underlay|Grippers|Stair runner|Door bars|Uplift and take away the old flooring|Doors to trim', 'moving furniture is not asked at the booking');
  assert.equal(await brief.locator('#mbNewGrade').count(), 0); await brief.locator('#mbNewBuild').check();
  assert.equal(await ticked(0), 'Underlay|Grippers|Door bars'); assert.equal(await ticked(1), 'Underlay|Grippers|Door bars');
  await brief.locator('#mbNewGrade').selectOption('12'); await brief.locator('#mbNewBar').selectOption({label:'Chrome'});
  for (const i of [0, 1]){ assert.equal(await areas().nth(i).getByLabel('Underlay for area ' + (i + 1)).inputValue(), '12'); assert.equal(await areas().nth(i).getByLabel('Door bar colour for area ' + (i + 1)).inputValue(), 'C'); }
  /* an area added afterwards gets the lot too: a laminate takes beading in place of grippers */
  await brief.locator('#mbQuick button', {hasText:/^\+ Kitchen$/}).click(); await brief.locator('#mbFind2').fill('kens'); await areas().nth(2).locator('.floor-row', {hasText:'Kensington Oak 8mm Laminate'}).first().click();
  assert.equal(await ticked(2), 'Underlay|Beading|Door bars'); assert.equal(await areas().nth(2).getByLabel('Door bar colour for area 3').inputValue(), 'C');
  if (SHOTS){ await page.evaluate(() => { const sc = document.querySelector('#mbNew'); let p = sc; while (p && p !== document.body){ if (p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY)) p.scrollTop = Math.max(0, sc.getBoundingClientRect().top - p.getBoundingClientRect().top + p.scrollTop - 150); p = p.parentElement; } }); await page.waitForTimeout(200); await page.locator('#modal .dlg').screenshot({path:path.join(SHOTS, 'new-build.png')}); }

  /* 4. booked: each colour is one choice carrying the widths it comes in, and no single width is assumed */
  await m.locator('input[name=mWho][value=__other]').check(); await m.locator('#mWhoOther').fill('Davy Snr'); await m.locator('#mPost').fill('G81 5DD'); await m.locator('#mName').fill('Colour Customer'); await m.locator('#mPhone').fill('07700 900778');
  /* measures go in as soon as possible: the soonest days are offered first, and a day too far off is said in red */
  await page.waitForSelector('#asapHead'); assert.equal(await m.locator('#asapHead').innerText(), 'Measures go in as soon as possible'); assert.match(await m.innerText(), /get it done within 3 days\. Soonest days for Davy Snr:/); assert.ok(await m.getByRole('button', {name:'Use this date', exact:true}).count() >= 4);
  assert.doesNotMatch(await m.innerText(), /\bnull\b|undefined/, 'nothing that is not there is printed as a word');
  await page.evaluate(d => { const i = document.querySelector('#mDate'); i.value = d; i.dispatchEvent(new Event('change', {bubbles:true})); }, day(5));
  assert.match(await m.innerText(), /That is 5 days away\. Measures are done within 3 days so the customer is not left waiting and shopping around\. Pick an earlier day, or send someone else\./);
  await page.evaluate(d => { const i = document.querySelector('#mDate'); i.value = d; i.dispatchEvent(new Event('change', {bubbles:true})); }, day(2));
  assert.doesNotMatch(await m.innerText(), /days away\. Measures are done within/);
  await m.locator('#mEmail').fill('colour@example.com').catch(() => {}); assert.match(await m.innerText(), /You stay this customer’s salesperson from the measure to the fitting\./); await m.locator('#mSalesBy').fill('Libby'); await m.getByRole('button', {name:'Book the measure', exact:true}).click(); await page.locator('#mBooked').waitFor({timeout:15000}); const bookedText = await page.locator('#mBooked').innerText();
  if (SHOTS) await page.locator('#modal .dlg').screenshot({path:path.join(SHOTS, 'measure-booked.png')});
  await m.getByRole('button', {name:'Done', exact:true}).click(); await page.waitForFunction(() => document.querySelector('#modal').hidden);
  const job = app.store.list('jobs').find(x => (x.data.customer || {}).name === 'Colour Customer').data, b = job.brief;
  /* whoever booked the measure is this customer's salesperson from here on, and the job says so */
  assert.equal(job.salesperson.name, 'Libby'); assert.equal(app.rules.salesperson(job).name, 'Libby');
  { const jid = app.store.list('jobs').find(x => (x.data.customer || {}).name === 'Colour Customer').id; await page.waitForFunction(i => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:i})); return !document.querySelector('#sheet').hidden; }, jid, {timeout:15000}); await page.waitForSelector('#sheetSales'); assert.equal(await page.locator('#sheetSales').innerText(), 'Libby'); if (SHOTS) await page.screenshot({path:path.join(SHOTS, 'job-salesperson.png')}); await page.keyboard.press('Escape'); await page.locator('#sheet').getByRole('button', {name:'Close', exact:true}).first().click().catch(() => {}); }
  assert.deepEqual(b.choices.map(c => c.title), ['Sirius Deep Frisé Carpet · Cream', 'Sirius Deep Frisé Carpet · Linen', 'Kensington Oak 8mm Laminate']); assert.equal(b.newBuild, true);
  for (const c of b.choices.slice(0, 2)){ assert.deepEqual(Array.from(c.widths), [3, 4, 5]); assert.equal(c.unit, 'm'); assert.equal(c.w, undefined); assert.match(c.variantId, /ProductVariant/); }
  assert.deepEqual(b.rooms.map(r => r.name + ':' + r.also.join('+')), ['Living room:Underlay+Grippers+Door bars', 'Bedroom:Underlay+Grippers+Door bars', 'Kitchen:Underlay+Beading+Door bars']);
  assert.deepEqual(b.rooms.map(r => [r.underlayGrade, r.barColour].join('/')), ['12/C', '12/C', '/C']);
  /* the box that says it is booked: the customer's email was taken, so they get the reminder */
  assert.match(bookedText, /Thank you, that’s booked\./); assert.match(bookedText, /An email straight away to say it is booked, sent to colour@example\.com\./); assert.match(bookedText, /If this is the first email we have sent them, a text to check their inbox and junk folder\./); assert.match(bookedText, /A reminder email the day before the visit\./); assert.match(bookedText, /Davy Snr texts them their time slot/);

  /* 5. the job says it is a new build, and an overdue time slot never pops up on the shop's screens, the owner's included */
  const found = app.store.list('jobs').find(x => (x.data.customer || {}).name === 'Colour Customer'), visit = Object.keys(found.data.pre)[0];
  app.store.updateDoc(docPath('jobs/' + found.id), {pre:{[visit]:{date:day(1)}}});   /* the measure is tomorrow and no slot has been sent: overdue */
  await page.reload(); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  await page.waitForFunction(id => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:id})); return !document.querySelector('#sheet').hidden; }, found.id, {timeout:15000});
  await page.waitForFunction(() => /New build/.test(document.querySelector('#sheet').innerText)); await page.waitForTimeout(400);
  assert.ok(await page.locator('#modal').isHidden(), 'no pop-up over the job'); assert.equal(await page.getByText('Arrival time not confirmed', {exact:true}).count(), 0);
  await page.keyboard.press('Escape'); await page.evaluate(() => { location.hash = '#diary'; }); await page.waitForTimeout(700);
  assert.ok(await page.locator('#modal').isHidden(), 'no pop-up on the diary either');
  assert.deepEqual(errors, [], 'no page errors');
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); console.log('MEASURE CARPET COLOURS BROWSER CHECK: ALL PASS');
})().catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
