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
  assert.match(t, /Move the measure/); assert.match(t, /Booked for .* AM with Davy Snr\. Pick the new day/); assert.match(t, /no email address for this customer, so ring or text them/); await shot('2b-move', '#modal .dialog, #modal > *');
  await page.evaluate(v => { const el = document.querySelector('#preDate'); el.value = v; el.dispatchEvent(new Event('change', {bubbles:true})); }, D2);
  await modal.getByRole('button', {name:'Save the move', exact:true}).click(); await closed();
  let v = get('one').pre.v1; assert.equal(v.date, D2); assert.equal(v.movedFrom, D); assert.ok(v.movedAt); assert.equal(v.status, 'booked'); assert.equal(v.who, 'Davy Snr');
  assert.equal(get('two').pre.v1.movedAt, undefined);

  /* 3. cancel the afternoon measure from the day: two presses, and with nothing else on it the job closes */
  await diary('Davy Snr'); await page.locator('.dayopen[data-day="' + D + '"]').click();
  const cancel = modal.locator('.dayentry[data-job=two]').getByRole('button', {name:'Cancel the measure', exact:true}); await cancel.click();
  assert.equal(get('two').pre.v1.status, 'booked');                                                 // one press does nothing yet
  await modal.locator('.dayentry[data-job=two]').getByRole('button', {name:'Yes, cancel it', exact:true}).click();
  await page.waitForFunction(() => /has nothing booked/.test(document.querySelector('#modal').innerText), null, {timeout:15000});
  assert.equal(get('two').pre.v1.status, 'cancelled'); assert.equal(get('two').status, 'cancelled');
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
  await sheetEl.getByRole('button', {name:'Show everything on this job', exact:true}).click();
  await page.waitForFunction(() => /Installation: when and who/.test(document.querySelector('#sheet').innerText));
  await sheetEl.getByRole('button', {name:'Show only what this job needs now', exact:true}).click();
  await page.waitForFunction(() => !/Installation: when and who/.test(document.querySelector('#sheet').innerText));

  assert.deepEqual(errors, []);
  await browser.close(); await new Promise(r => app.server.close(r));
  console.log('PASS diary day and measure-only job screen');
})().catch(e => { console.error(e); process.exit(1); });
