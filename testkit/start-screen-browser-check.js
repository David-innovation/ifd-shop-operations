'use strict';
/* The start screen: four big buttons, one Needs doing list, the diary for today and tomorrow, and Find a customer over
   every saved quote and job. The owner keeps a strip of his own links and sees overdue time slots; the shop sees neither.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/start-screen-browser-check.js */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-start-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const L = app.rules, day = n => L.addDays(L.todayISO(), n), ago = n => new Date(Date.now() - n * 86400000).toISOString();
  app.ensureUser('Sonnie', '07700900002', 'fitter'); app.ensureUser('Trish', '07700900003', 'shop');
  app.store.setDoc(docPath('stocktake/main'), {status:'done', source:'shopify', doneAt:ago(0), startedAt:ago(0), applied:{}});
  const mk = (id, name, extra) => app.store.setDoc(docPath('jobs/' + id), Object.assign({id, v:1, ref:'M-' + id.toUpperCase(), source:'shop', status:'open', type:'Fitting', sizeCheck:'verified', fitter:'', date:'', slot:'', diary:false, shopifyClosed:false, total:0, fitterDue:0, pay:{}, notes:'', quote:[], drafts:{}, log:{}, createdAt:ago(30),
    customer:{name, phone:'07700 900555', email:'customer@example.test', address:'1 Sample Street', postcode:'G81 1XP'}, pre:{}, lines:{}, rooms:{}}, extra));
  /* a quote given three weeks ago and never taken up: the customer this screen has to find again */
  mk('old1', 'Mrs Jean McAllister', {type:'Quote', walkin:true, source:'catalogue', customer:{name:'Mrs Jean McAllister', phone:'07700 900777', email:'jean@example.test', address:'', postcode:'G83 0AA'}, brief:{choices:[{k:'c1', title:'Velvet Dreams Carpet Silver', unit:'m'}]},
    quotes:{q1:{at:ago(21), n:1, lines:[{label:'Carpet', price:940}, {label:'Fitting', price:180}]}}, msgs:{m1:{kind:'quote', rev:'q1', channel:'email', state:'sent', at:ago(21), sentAt:ago(21)}}});
  mk('new1', 'Mr Sinclair', {type:'Quote', quotes:{q1:{at:ago(0.1), n:1, lines:[{label:'Laminate flooring', price:512.2}, {label:'Fitting', price:150}]}}});
  mk('tp1', 'Mrs Paterson', {pre:{v1:{kind:'measure', status:'done', date:day(-1), who:'Davy Snr', doneAt:ago(1)}}, rooms:{r1:{n:1, name:'Living room', len:4, wid:3.5, area:14, source:'estimator', status:'verified', spec:{floor:'carpet'}}}});
  /* a fitting tomorrow with no time slot sent: the fitter's job to send, the owner's to know about */
  mk('fit1', 'Mrs Campbell', {fitter:'Sonnie', date:day(1), diary:true, total:420, fitterDue:150, pay:{p1:{amount:270, method:'card', at:ago(3)}},
    lines:{l1:{n:1, title:'Kensington Oak 8mm Laminate', sub:'', unit:'packs', qty:8, hold:'draft', holdRef:'#D1', state:'allocated', bay:'W4-01', picked:true, checked:true, price:200}},
    rooms:{r1:{n:1, name:'Lounge', len:3, wid:3.8, area:11.4, source:'shop', status:'verified', verBy:'Shop', verRole:'shop', verOn:L.todayISO()}}});
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']}), errors = [];
  const signIn = async mobile => { const ctx = await browser.newContext({viewport:{width:1280, height:900}}), page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/operations-inbox/status', r => r.fulfill({json:{pending:12, enabled:true, accounts:[{label:'help@', configured:true, ok:true, at:new Date().toISOString()}]}}));
    await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', mobile); await page.click('#b1'); await page.waitForSelector('#code:visible');
    await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
    await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live'); await page.getByRole('heading', {name:'What do you need?', exact:true}).waitFor(); return page; };
  const shown = (page, sel) => page.evaluate(s => [...document.querySelectorAll(s)].filter(e => e.offsetParent !== null).length, sel);

  /* ----- the owner ----- */
  const page = await signIn('07700900001'), modal = page.locator('#modal');
  assert.deepEqual(await page.locator('.dz-tile b').allTextContents(), ['New quote', 'Book a measure', 'Find stock', 'Find a customer']);
  assert.equal(await shown(page, '#quickStockTop,#newMeasureTop,#newSaleTop'), 0, 'the top bar buttons rest while the four big ones are on screen');
  assert.equal(await page.locator('#dashboardStockSearch').count(), 0, 'no stock search block on the start screen');
  assert.equal(await shown(page, '#sectionLinks,[data-fitting-teams]'), 0);
  await page.waitForFunction(() => /Shop inbox/.test(document.querySelector('.dz-quiet')?.textContent || ''));
  assert.equal(await shown(page, '#shopInboxAlert'), 0, 'the shop inbox is one quiet row, not a banner');
  assert.match(await page.locator('.dz-quiet').innerText(), /Shop inbox\s*12/);
  const rows = await page.locator('.dz-row').allInnerTexts(); assert.ok(rows.length >= 3 && rows.length <= 6, 'a short list: ' + rows.length);
  assert.ok(rows.some(r => /TO PRICE/i.test(r) && /Mrs Paterson/.test(r)), 'the measured job is waiting for a price');
  assert.ok(rows.some(r => /Mrs Jean McAllister/.test(r)), 'the quote nobody answered is on the list');
  assert.match(await page.locator('.dz-diary').innerText(), /TOMORROW[\s\S]*Fitting[\s\S]*Mrs Campbell/i);
  /* the full list keeps every section and its buttons */
  await page.getByRole('button', {name:/^Show all \d+$/}).click(); await page.locator('#workList').waitFor();
  const heads = (await page.locator('#workList .sec h2').allInnerTexts()).join(' | ');
  assert.match(heads, /Measured jobs to price · 1/); assert.match(heads, /Quotes to send · 1/); assert.match(heads, /Time slots overdue: chase the fitter or estimator · 1/);
  assert.match(await page.locator('#ringSec').innerText(), /Sonnie has not sent the customer a time slot/);
  assert.equal(await page.locator('#ringSec').getByRole('button', {name:'Record agreed time'}).count(), 0, 'nobody in the shop is asked to give the time slot');
  await page.getByRole('button', {name:'Close list', exact:true}).click(); assert.equal(await page.locator('#workList').count(), 0);
  /* Find a customer: three weeks on, by name, mobile, postcode, quote number or the floor */
  await page.getByRole('button', {name:/^Find a customer/}).click(); await page.locator('#findCustomer').waitFor();
  for (const term of ['mcallister', 'jean mcallister', 'mcallister jean', '07700 900777', 'g830aa', 'M-OLD1-Q1', 'velvet dreams']) {
    await page.fill('#findCustomer', term); await page.waitForFunction(() => /^1 match$/.test(document.querySelector('.finder-note').textContent)).catch(() => {});
    assert.equal(await page.locator('.finder-note').innerText(), '1 match', 'found by "' + term + '"'); assert.match(await page.locator('.finder-list .row').first().innerText(), /Mrs Jean McAllister/); }
  assert.match(await page.locator('.finder-list .row').first().innerText(), /Quote £1,120\.00 given [A-Z][a-z]{2} \d+ [A-Z][a-z]{2}[\s\S]*Velvet Dreams Carpet Silver/);
  await page.fill('#findCustomer', 'nobody at all'); assert.match(await page.locator('.finder-note').innerText(), /Nothing found/);
  await page.fill('#findCustomer', 'mcallister'); await page.locator('.finder-list .row').first().click();
  await page.waitForFunction(() => !document.querySelector('#sheet').hidden && document.querySelector('#modal').hidden); assert.match(await page.locator('#sheet').innerText(), /Mrs Jean McAllister/);
  await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#sheet').hidden);
  /* the other three buttons */
  await page.getByRole('button', {name:/^New quote/}).click(); assert.match(await modal.locator('h2,h1').first().innerText(), /New quote/); await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#modal').hidden);
  await page.getByRole('button', {name:/^Book a measure/}).click(); await page.waitForFunction(() => !document.querySelector('#modal').hidden); assert.match(await modal.innerText(), /measure/i); await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('#modal').hidden);
  await page.getByRole('button', {name:/^Find stock/}).click(); await page.waitForFunction(() => location.hash === '#stock');
  assert.equal(await shown(page, '#quickStockTop,#newMeasureTop,#newSaleTop'), 3, 'the top bar buttons are back on every other page');
  await page.evaluate(() => { location.hash = '#today'; }); await page.getByRole('heading', {name:'What do you need?', exact:true}).waitFor();
  assert.match(await page.locator('.dz-owner').innerText(), /OWNER[\s\S]*Overview[\s\S]*Backups[\s\S]*Shop password[\s\S]*Show test jobs/i);

  /* ----- shop staff ----- */
  const staff = await signIn('07700900003');
  /* stock for customers' jobs is on the start screen for the shop as well as the owner; nothing is on order here */
  await staff.waitForSelector('#stockPanel'); assert.match((await staff.locator('#stockPanel').innerText()).replace(/\s*\n\s*/g, ' | '), /^stock for customers’ jobs \| open deliveries \| still to come · 0 \| Nothing outstanding\. Every job has its stock\. \| arrived in the last week · 0 \| Nothing booked in for a customer this week\.$/i);
  assert.deepEqual(await staff.locator('.dz-tile b').allTextContents(), ['New quote', 'Book a measure', 'Find stock', 'Find a customer']);
  assert.equal(await staff.locator('.dz-owner').count(), 0, 'the owner’s strip is only the owner’s');
  assert.equal(await shown(staff, '#shopSlotEscalation'), 0, 'no time slot banner for the shop');
  assert.doesNotMatch(await staff.locator('.dz-todo').innerText(), /time slot/i);
  await staff.getByRole('button', {name:/^Show all \d+$/}).click(); await staff.locator('#workList').waitFor();
  assert.equal(await staff.locator('#ringSec').count(), 0, 'the shop is not asked about time slots'); assert.doesNotMatch(await staff.locator('#workList').innerText(), /Time slots overdue/);
  await staff.getByRole('button', {name:/^Find a customer/}).click(); await staff.fill('#findCustomer', 'velvet'); assert.equal(await staff.locator('.finder-note').innerText(), '1 match');

  /* time slots on the job itself: the shop can see where things stand, and is not asked to ring or send */
  await staff.keyboard.press('Escape'); await staff.waitForFunction(() => document.querySelector('#modal').hidden);
  await staff.evaluate(() => { location.hash = '#jobs'; }); await staff.locator('#view .row').filter({hasText:'Mrs Campbell'}).first().click();
  await staff.waitForFunction(() => !document.querySelector('#sheet').hidden); await staff.waitForTimeout(300);
  assert.equal(await staff.evaluate(() => document.querySelector('#modal').hidden), true, 'no "ring the customer" pop-up for the shop');
  const staffSheet = await staff.locator('#sheet').innerText();
  assert.match(staffSheet, /Arrival time\s*Not sent yet/i); assert.match(staffSheet, /Sonnie texts the customer their time slot before the visit\. The shop does not give arrival times\./);
  assert.doesNotMatch(staffSheet, /Send time slot|Could not reach them|Ring the customer|Arrival time not confirmed/);
  /* the owner can still step in */
  await page.evaluate(() => { location.hash = '#jobs'; }); await page.locator('#view .row').filter({hasText:'Mrs Campbell'}).first().click();
  /* ...from the job itself: the "ring the customer" pop-up belongs on the fitter's or estimator's own page and never comes up on the shop's screens, the owner's included */
  await page.waitForFunction(() => !document.querySelector('#sheet').hidden && /Mrs Campbell/.test(document.querySelector('#sheet').innerText)); await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.querySelector('#modal').hidden), true, 'no pop-up for the owner either'); assert.equal(await page.locator('#sheet').getByRole('button', {name:'Send time slot', exact:true}).count(), 1);
  assert.deepEqual(errors, [], 'no page errors');
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); console.log('START SCREEN BROWSER CHECK: ALL PASS (start screen, Find a customer, time slots off the shop sign-in)');
})().catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
