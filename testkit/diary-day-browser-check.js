'use strict';
/* Moving a booking when a customer rings: a whole day opened in the diary, a measure moved and cancelled from there,
   and the job screen for a measure showing only the customer, the visit and what it is for.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/diary-day-browser-check.js [screenshot folder]
   Made-up customers only; the stand-in Shopify is used so nothing real is touched. */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || process.env.SHOTS || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-dday-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  app.ensureUser('Davy Snr', '07700900004', 'estimator'); app.ensureUser('Tess', '07700900005', 'fitter');
  app.store.setDoc(docPath('settings/main'), {fitters:['Tess'], estimators:['Davy Snr'], bays:['W4-01']});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:1100}}), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const L = app.rules, get = id => app.store.getDoc('jobs/' + id).data, day = n => L.addDays(L.todayISO(), n), now = new Date().toISOString();
  const shot = async (name, sel) => { if (!OUT) return; if (sel) await page.locator(sel).screenshot({path:path.join(OUT, name + '.png')}); else await page.screenshot({path:path.join(OUT, name + '.png'), fullPage:true}); };
  const brief = {choices:[{k:'c', title:'Sirius · Silver Grey', type:'Carpet roll', unit:'m', w:4}], rooms:[{n:1, name:'Living room', want:'c'}, {n:2, name:'Stairs and landing', want:'c'}]};
  const seed = (id, name, extra) => app.store.setDoc(docPath('jobs/' + id), Object.assign({id, v:1, ref:'M-' + id.toUpperCase(), status:'open', type:'Fitting', sizeCheck:'estimator',
    customer:{name, phone:'07700 900555', email:'', address:'12 Kilbowie Road, Clydebank', postcode:'G81 1TH'}, brief, rooms:{}, lines:{}, quotes:{}, pre:{}, salesperson:{name:'Libby', at:now}, notes:'Dog in the house. Ring the bell twice.'}, extra));
  const D = day(2), D2 = day(3);
  seed('one', 'ZZ Mrs Anderson', {pre:{v1:{n:1, kind:'measure', who:'Davy Snr', date:D, slot:'AM', status:'booked', at:now, arrangedAt:now}}});
  seed('two', 'ZZ Mr Baird', {pre:{v1:{n:1, kind:'measure', who:'Davy Snr', date:D, slot:'PM', status:'booked', at:now, arrangedAt:now}}});
  seed('fit', 'ZZ Ms Carroll', {fitter:'Tess', date:D, slot:'AM', diary:true, accepted:{at:now, byName:'Libby', q:'q1'},
    lines:{l1:{n:1, title:'Sirius · Silver Grey 4m', qty:12.8, unit:'m', kind:'stock', hold:'reserved'}}});
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const modal = page.locator('#modal'), sheetEl = page.locator('#sheet');
  const closed = () => page.waitForFunction(() => document.querySelector('#modal').hidden, null, {timeout:15000}).catch(async () => { throw Error(await modal.innerText()); });
  const diary = async who => { await page.evaluate(() => { location.hash = '#diary'; }); await page.waitForSelector('#diaryFitter'); await page.selectOption('#diaryFitter', who);
    for (let i = 0; i < 2 && !(await page.locator('.dayopen[data-day="' + D + '"]').count()); i++) await page.getByRole('button', {name:'On a week', exact:true}).click(); };   /* the day may fall in next week */

  /* 1. Davy Snr's diary: the day's heading opens the whole day, with everything needed to ring the customer */
  await diary('Davy Snr');
  const head = page.locator('.dayopen[data-day="' + D + '"]'); assert.equal(await head.count(), 1); assert.match(await head.innerText(), /2 visits/); assert.match(await head.innerText(), /Open day/);
  await shot('1-diary-week'); await head.click();
  let t = await modal.innerText();
  assert.match(t, new RegExp(L.fmtDay(D).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' · Davy Snr'));
  for (const want of [/ZZ Mrs Anderson\s+M-ONE/, /ZZ Mr Baird\s+M-TWO/, /07700 900555/, /12 Kilbowie Road, Clydebank, G81 1TH/, /Going for/, /Sirius/, /Salesperson\s+Libby/, /Dog in the house/]) assert.match(t, want);
  assert.doesNotMatch(t, /ZZ Ms Carroll/);                                                          // the fitter's job is not Davy's day
  assert.ok(t.indexOf('ZZ Mrs Anderson') < t.indexOf('ZZ Mr Baird'));                              // morning before afternoon
  assert.equal(await modal.locator('a[href="tel:07700900555"]').count(), 2);
  assert.equal(await modal.getByRole('button', {name:'Move to another day or person', exact:true}).count(), 2);
  assert.equal(await modal.getByRole('button', {name:'Cancel the measure', exact:true}).count(), 2);
  await shot('2-day-open', '#modal .dialog, #modal > *');

  /* 2. move the morning measure to the next day, from the day itself */
  await modal.locator('.dayentry[data-job=one]').getByRole('button', {name:'Move to another day or person', exact:true}).click();
  await page.waitForSelector('#preDate', {state:'attached'}); t = await modal.innerText();
  assert.match(t, /Move the measure/); assert.match(t, /Booked for .* AM with Davy Snr\. Pick the new day/); assert.match(t, /The customer is texted the new day straight away\. There is no email address on the job/); await shot('2b-move', '#modal .dialog, #modal > *');
  await page.evaluate(v => { const el = document.querySelector('#preDate'); el.value = v; el.dispatchEvent(new Event('change', {bubbles:true})); }, D2);
  /* nothing moves without a reason: who asked, a typed reason when it was not the customer, and a name */
  const said = re => page.waitForFunction(r => new RegExp(r).test(document.querySelector('#modal').innerText), re.source, {timeout:10000});
  await modal.getByRole('button', {name:'Save the move', exact:true}).click(); await said(/Say why: the customer asked, or another reason/); assert.equal(get('one').pre.v1.date, D);
  await modal.locator('#moveAskShop').click(); await modal.getByRole('button', {name:'Save the move', exact:true}).click(); await said(/Type the reason\. A few words is enough, but it has to be written down/); assert.equal(get('one').pre.v1.date, D);
  await modal.locator('#moveWhy').fill('Davy double booked that morning'); await modal.locator('#moveBy').fill(''); await modal.getByRole('button', {name:'Save the move', exact:true}).click(); await said(/Put your name in/);
  await modal.locator('#moveBy').fill('Libby'); await shot('2c-move-reason', '#moveReason'); await modal.getByRole('button', {name:'Save the move', exact:true}).click(); await closed();
  let v = get('one').pre.v1; assert.equal(v.date, D2); assert.equal(v.movedFrom, D); assert.ok(v.movedAt); assert.equal(v.status, 'booked'); assert.equal(v.who, 'Davy Snr');
  assert.equal(get('two').pre.v1.movedAt, undefined);
  let moves = Object.values(get('one').moves || {}); assert.equal(moves.length, 1);
  assert.deepEqual({kind:moves[0].kind, asked:moves[0].asked, reason:moves[0].reason, byName:moves[0].byName, from:moves[0].from, to:moves[0].to, visitId:moves[0].visitId, auto:moves[0].auto}, {kind:'move', asked:'shop', reason:'Davy double booked that morning', byName:'Libby', from:D, to:D2, visitId:'v1', auto:undefined});
  const line = Object.values(get('one').log).find(x => x.kind === 'move'); assert.equal(line.asked, 'shop'); assert.match(line.text, /^Measure moved from .* to .*\. Not the customer\. Reason: Davy double booked that morning\. Done by Libby\./);

  /* 3. cancel the afternoon measure from the day: two presses, and with nothing else on it the job closes */
  await diary('Davy Snr'); await page.locator('.dayopen[data-day="' + D + '"]').click();
  await modal.locator('.dayentry[data-job=two]').getByRole('button', {name:'Cancel the measure', exact:true}).click();
  await page.waitForSelector('#cancelVisit'); assert.match(await modal.innerText(), /Nothing else is on this job, so the job is closed with it/);
  await modal.getByRole('button', {name:'Cancel the measure', exact:true}).click(); await said(/Say why: the customer asked, or another reason/);
  assert.equal(get('two').pre.v1.status, 'booked');                                                 // nothing is cancelled without a reason
  await modal.locator('#moveAskCustomer').click(); await modal.locator('#moveWhy').fill('Going with someone else'); assert.equal(await modal.locator('#moveBy').inputValue(), 'Libby', 'the name is remembered');
  await modal.getByRole('button', {name:'Cancel the measure', exact:true}).click();
  await page.waitForFunction(() => /has nothing booked/.test(document.querySelector('#modal').innerText), null, {timeout:15000});
  assert.equal(get('two').pre.v1.status, 'cancelled'); assert.equal(get('two').status, 'cancelled');
  moves = Object.values(get('two').moves || {}); assert.equal(moves.length, 1); assert.equal(moves[0].kind, 'cancel'); assert.equal(moves[0].asked, 'customer'); assert.equal(moves[0].reason, 'Going with someone else');
  await modal.getByRole('button', {name:'Close', exact:true}).last().click();

  /* 4. everyone's day: grouped by person, the fitting can be moved too */
  await diary(''); await page.locator('.dayopen[data-day="' + D + '"]').click(); t = await modal.innerText();
  assert.match(t, /· everyone/); assert.match(t, /Tess/); assert.match(t, /ZZ Ms Carroll\s+M-FIT/); assert.match(t, /Sirius · Silver Grey 4m/);
  assert.equal(await modal.locator('.dayentry[data-job=fit]').getByRole('button', {name:'Move to another day', exact:true}).count(), 1);
  assert.equal(await modal.locator('.dayentry[data-job=fit]').getByRole('button', {name:/Cancel/}).count(), 0);   // a sold job is cancelled on the job, with its stock and money, not here
  await shot('3-day-everyone', '#modal .dialog, #modal > *');
  await modal.locator('.dayentry[data-job=fit]').getByRole('button', {name:'Open the job', exact:true}).click(); await closed();
  await page.waitForFunction(() => /ZZ Ms Carroll/.test(document.querySelector('#sheet').innerText));
  t = await sheetEl.innerText(); assert.match(t, /Installation: when and who/); assert.equal(await page.locator('#measureCard').count(), 0); assert.equal(await page.locator('#sheetMore').count(), 0);   // a sold job is unchanged
  await sheetEl.getByRole('button', {name:'Close', exact:true}).first().click();

  /* 5. the job screen for a measure: the customer, the visit and what it is for. Nothing about installation. */
  await diary('Davy Snr'); await page.locator('.dj.pre', {hasText:'ZZ Mrs Anderson'}).click();
  await page.waitForSelector('#measureCard'); t = await sheetEl.innerText();
  assert.match(t, new RegExp(L.fmtDay(D2).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' · AM')); assert.match(t, /With Davy Snr/);
  for (const want of [/Customer/, /07700 900555/, /12 Kilbowie Road/, /Libby/, /Sirius/, /Show everything on this job/]) assert.match(t, want);
  for (const not of [/Installation: when and who/, /Mark as done/, /Finish/, /Money/i, /Checks before/i]) assert.doesNotMatch(t, not);
  assert.equal(await sheetEl.getByRole('button', {name:'Move to another day or person', exact:true}).count(), 1);
  assert.equal(await sheetEl.getByRole('button', {name:'Cancel the measure', exact:true}).count(), 1);
  await shot('4-measure-job', '#sheet');
  /* the job says it has moved, and the history shows it in colour with the reason */
  assert.match(await page.locator('#measureMoved').innerText(), /Moved once\. Last time: Measure moved from .* Not the customer\. Reason: Davy double booked that morning\. Done by Libby\./);
  assert.match(await page.locator('#custMoves').innerText(), /Moved once/); assert.match(await page.locator('#custMoves').innerText(), /1 by the shop/);
  const row = page.locator('#historyCard .hrow[data-kind="move-shop"]'); assert.equal(await row.count(), 1); assert.match(await row.innerText(), /SHOP MOVED/i); assert.match(await row.getAttribute('class'), /tone-red/);
  /* the customer then moves it twice: it adds up, and the next person to move it is told */
  for (const [n, to, why] of [[1, day(4), 'Working that day'], [2, day(5), '']]){
    await sheetEl.getByRole('button', {name:'Move to another day or person', exact:true}).click(); await page.waitForSelector('#preDate', {state:'attached'});
    assert.match(await modal.locator('#movedBefore').innerText(), n === 1 ? /already been moved once: 1 by the shop/ : /already been moved 2 times: 1 by the customer, 1 by the shop/);
    await page.evaluate(v => { const el = document.querySelector('#preDate'); el.value = v; el.dispatchEvent(new Event('change', {bubbles:true})); }, to);
    await modal.locator('#moveAskCustomer').click(); if (why) await modal.locator('#moveWhy').fill(why);
    if (n === 2) await shot('2d-moved-before', '#moveReason');
    await modal.getByRole('button', {name:'Save the move', exact:true}).click(); await closed();
  }
  await page.waitForFunction(() => /Moved 3 times/.test(document.querySelector('#custMoves')?.innerText || ''));
  t = await page.locator('#custMoves').innerText(); assert.match(t, /Moved 3 times/); assert.match(t, /2 by the customer/); assert.match(t, /1 by the shop/);
  assert.equal(await page.locator('#historyCard .hrow[data-kind="move-customer"]').count(), 2); assert.match(await page.locator('#historyCard').innerText(), /The customer asked: Working that day\. Done by Libby\./);
  assert.deepEqual(JSON.parse(JSON.stringify(L.moveCounts(get('one')))), {moves:3, customer:2, shop:1, none:0, cancels:0, cancelsCustomer:0});
  await shot('5-history', '#historyCard');
  await page.locator('#histMoves').click(); await page.waitForFunction(() => document.querySelectorAll('#historyCard .hrow').length === 3);
  await shot('6-history-moves-only', '#historyCard');
  /* the Activity screen adds the moves up and can show only them */
  await sheetEl.getByRole('button', {name:'Close', exact:true}).first().click(); await page.evaluate(() => { location.hash = '#activity'; }); await page.waitForSelector('#moveTotals');
  t = await page.locator('#moveTotals').innerText(); assert.match(t, /4 in all/); assert.match(t, /3 because the customer asked/); assert.match(t, /1 for the shop’s own reasons/); assert.match(t, /by who did the move: Libby 1\./);
  await page.locator('#actMoves').click(); await page.waitForFunction(() => document.querySelectorAll('.arow').length === 4); await shot('7-activity-moves');
  await diary('Davy Snr'); await page.locator('.dj.pre', {hasText:'ZZ Mrs Anderson'}).click(); await page.waitForSelector('#measureCard');
  await sheetEl.getByRole('button', {name:'Show everything on this job', exact:true}).click();
  await page.waitForFunction(() => /Installation: when and who/.test(document.querySelector('#sheet').innerText));
  await sheetEl.getByRole('button', {name:'Show only what this job needs now', exact:true}).click();
  await page.waitForFunction(() => !/Installation: when and who/.test(document.querySelector('#sheet').innerText));

  assert.deepEqual(errors, []);
  await browser.close(); await new Promise(r => app.server.close(r));
  console.log('PASS diary day and measure-only job screen');
})().catch(e => { console.error(e); process.exit(1); });
