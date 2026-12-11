'use strict';
/* Herringbone: floor preparation is on the price as standard, comes off with one press when the floor is already prepared,
   nobody is asked to assign an inspection at the measure, and the estimator is told what to say to the customer.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/herringbone-prep-browser-check.js [folder for screenshots] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const SHOTS = process.argv[2] || '', V701 = 'gid://shopify/ProductVariant/701';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-hbprep-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret', AUTO_ORDERS:'off'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}, pollMs:3600000});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const L = app.rules, day = n => L.addDays(L.todayISO(), n), get = id => app.store.getDoc('jobs/' + id).data;
  app.ensureUser('Davy Snr', '07700900004', 'estimator');
  /* a herringbone laminate job: measured and ready to price (two rooms, 20 m²); and one still at the measure */
  const measured = {v:1, ref:'ZZ-HB1', source:'catalogue', status:'open', type:'Fitting', sizeCheck:'verified', customer:{name:'ZZ TEST herringbone', phone:'07700900555', address:'1 Test Street', postcode:'G81 1XP'},
    brief:{choices:[{k:'c', title:'Royale Oak 12mm Herringbone Laminate', unit:'packs', variantId:V701}]}, rooms:{}, lines:{}, quotes:{}, pre:{}};
  [[4, 3], [4, 2]].forEach((v, i) => measured.rooms['r' + i] = {n:i + 1, name:'Room ' + (i + 1), len:v[0], wid:v[1], area:v[0] * v[1], want:'c', status:'verified', source:'estimator', verBy:'Test', spec:{floor:'flooring', underlay:true, beading:true}});
  app.store.setDoc(docPath('jobs/hb1'), measured);
  app.store.setDoc(docPath('jobs/hb2'), {v:1, ref:'ZZ-HB2', status:'open', type:'Fitting', diary:false, date:'', fitter:'', sizeCheck:'estimator', customer:{name:'ZZ TEST at the measure', phone:'07700900556', postcode:'G81 1XP'}, rooms:{}, lines:{}, quotes:{},
    brief:{rooms:[{name:'Hall', want:'c', also:['Underlay', 'Beading']}], choices:[{k:'c', title:'Royale Oak 12mm Herringbone Laminate', unit:'packs', variantId:V701}], also:['Underlay', 'Beading']},
    pre:{m:{n:1, kind:'measure', status:'booked', who:'Davy Snr', date:day(0), at:new Date().toISOString()}}});
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:1000}, deviceScaleFactor:SHOTS ? 1.5 : 1}), errors = []; page.on('pageerror', e => errors.push(e.message));
  const shot = async (loc, name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, {recursive:true}); await loc.screenshot({path:path.join(SHOTS, name + '.png')}); };
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const open = async id => { await page.waitForFunction(i => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:i})); return !document.querySelector('#sheet').hidden; }, id, {timeout:15000}); };
  const m = page.locator('#modal'), sheet = page.locator('#sheet');

  /* 1. at the measure: the job says what happens with herringbone and asks nobody to assign an inspection */
  await open('hb2'); await page.waitForFunction(() => !!document.querySelector('#hbNote'));
  const note = await sheet.locator('#hbNote').innerText();
  assert.match(note, /floor preparation goes on the quote as standard/i); assert.match(note, /fitting team inspects the subfloor once the customer has accepted/i);
  assert.equal(await sheet.getByRole('button', {name:'Assign fitter for inspection', exact:true}).count(), 0); assert.doesNotMatch(await sheet.innerText(), /Mandatory herringbone inspection|assign the fitter to arrange/i);
  await shot(sheet.locator('#hbNote'), 'herringbone-at-the-measure');
  await page.keyboard.press('Escape');

  /* 2. pricing a measured herringbone job: preparation is on the price by itself, at the rate per m² */
  await open('hb1'); await sheet.getByRole('button', {name:'Price it', exact:true}).click();
  await page.waitForFunction(() => document.querySelector('#qcat0')?.textContent.includes('packs'));
  const prepRow = () => m.locator('.qrow, .qline, tr, .ln').filter({hasText:'Floor preparation'});
  await page.waitForFunction(() => /Floor preparation/.test(document.querySelector('#quoteForm').innerText) && /herringbone × £9\.00/.test(document.querySelector('#quoteForm').innerText));
  const form1 = await m.locator('#quoteForm').innerText();
  assert.match(form1, /20(\.00)? m² herringbone × £9\.00/); assert.match(form1, /3 bags of screed/); assert.match(form1, /20(\.00)? m² herringbone × £5\.00/); assert.match(form1, /paid to the fitter/i); assert.match(form1, /Floor preparation is included as standard with every herringbone floor/);
  const prepValue = async () => page.evaluate(() => { const rows = Array.from(document.querySelectorAll('#quoteForm input')); const i = rows.findIndex(x => /Floor preparation/.test(x.value || '') || /Floor preparation/.test(x.getAttribute('aria-label') || '')); const all = Array.from(document.querySelectorAll('#quoteForm input')).map(x => x.value); return (all.includes('180.00') || all.includes('180')) && (all.includes('100.00') || all.includes('100')); });
  assert.equal(await prepValue(), true, 'the preparation prices are filled in: 20 m² at £9 materials and £5 labour');
  if (SHOTS){ await m.locator('#qprepOff').scrollIntoViewIfNeeded(); await page.evaluate(() => { const b = document.querySelector('#qprepOff'); let p = b.parentElement; while (p && p !== document.body){ if (p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY)){ p.scrollTop += b.getBoundingClientRect().top - p.getBoundingClientRect().top - p.clientHeight / 2; break; } p = p.parentElement; } }); await page.waitForTimeout(200); fs.mkdirSync(SHOTS, {recursive:true}); await page.screenshot({path:path.join(SHOTS, 'herringbone-price-with-prep.png')}); }

  /* 3. one press takes it off when the floor is already prepared, and one puts it back */
  await m.locator('#qprepOff').click(); await page.waitForFunction(() => !!document.querySelector('#qprepWaived'));
  assert.equal(get('hb1').noPrep, true); assert.equal(await prepValue(), false, 'no preparation on the price now');
  const form2 = await m.locator('#quoteForm').innerText(); assert.match(form2, /Floor preparation is off this quote: the floor has already been prepared/); assert.doesNotMatch(form2, /herringbone × £9\.00|herringbone × £5\.00|Floor preparation labour/); assert.doesNotMatch(form2, /included as standard with every herringbone floor/);
  if (SHOTS){ await m.locator('#qprepWaived').scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await page.screenshot({path:path.join(SHOTS, 'herringbone-prep-taken-off.png')}); }
  await m.locator('#qprepOn').click(); await page.waitForFunction(() => !document.querySelector('#qprepWaived') && /herringbone × £9\.00/.test(document.querySelector('#quoteForm').innerText));
  assert.equal(get('hb1').noPrep, false); await page.waitForFunction(() => Array.from(document.querySelectorAll('#quoteForm input')).some(x => x.value === '180.00' || x.value === '180'));
  await m.getByRole('button', {name:'Cancel', exact:true}).click().catch(() => page.keyboard.press('Escape'));

  /* 4. the estimator is told what to say, as a pop-up the first time and a note that stays; he is asked to assign nothing */
  const phone = await browser.newPage({viewport:{width:390, height:844}}); phone.on('pageerror', e => errors.push(e.message));
  await phone.goto(base + '/login'); await phone.locator('#chooseText').click({timeout:3000}).catch(() => {}); await phone.fill('#mobile', '07700900004'); await phone.click('#b1'); await phone.waitForSelector('#code:visible');
  await phone.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await phone.click('#b2');
  await phone.getByText('ZZ TEST at the measure').first().waitFor({timeout:15000}); await phone.waitForTimeout(600);
  assert.equal(await phone.locator('#herringbonePop').count(), 0, 'no pop-up just for loading his list of visits');
  await phone.getByText('Open job ›').first().click({timeout:15000}).catch(async e => { throw Error('estimator page: ' + (await phone.locator('body').innerText()).slice(0, 900)); });
  await phone.locator('#herringbonePop').waitFor({timeout:6000}).catch(async () => { await phone.getByText('Full job details', {exact:true}).first().click({timeout:5000}).catch(() => {}); await phone.getByText('Shop booking & customer choices').first().scrollIntoViewIfNeeded().catch(() => {}); });
  await phone.locator('#herringbonePop').waitFor({timeout:20000});
  const pop = await phone.locator('#herringbonePop').innerText();
  assert.match(pop, /Herringbone: tell the customer/); assert.match(pop, /joined at an angle/); assert.match(pop, /can void the manufacturer’s warranty/); assert.match(pop, /included as standard in your price/); assert.doesNotMatch(pop, /off your bill/); assert.match(pop, /carries the preparation out as part of the fitting/); assert.match(pop, /choose Further assessment and the fitting team will inspect it/);
  if (SHOTS) await phone.screenshot({path:path.join(SHOTS, 'herringbone-estimator-popup.png')});
  await phone.locator('#herringbonePop').getByRole('button', {name:'Got it', exact:true}).click(); assert.equal(await phone.locator('#herringbonePop').count(), 0);
  assert.match(await phone.locator('#herringboneSay').innerText(), /joined at an angle/);
  assert.doesNotMatch(await phone.locator('body').innerText(), /assign the fitter|Assign fitter for inspection|Mandatory herringbone inspection/i);

  assert.deepEqual(errors, [], 'no page errors');
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); console.log('HERRINGBONE PREP BROWSER CHECK: ALL PASS');
})().catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
