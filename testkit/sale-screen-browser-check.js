'use strict';
/* The customer said yes: the sale screen on the shop's real screens with the stand-in Shopify.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/sale-screen-browser-check.js [folder for pictures]
   Made-up customers only. It checks that the screen asks the customer two things and nothing else, that goods the shop
   does not hold are ordered in without a question, that glue goes on the order with engineered wood, and that saving
   shows a booked-in box instead of the screen just closing. */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const SHOTS = process.argv[2] || process.env.SHOTS || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-sale-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret', AUTO_ORDERS:'off'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1100, height:1000}, deviceScaleFactor:SHOTS ? 1.5 : 1}), errors = []; page.on('pageerror', e => errors.push(e.message));
  const V701 = 'gid://shopify/ProductVariant/701', V702 = 'gid://shopify/ProductVariant/702', UND = 'gid://shopify/ProductVariant/9101';
  const get = id => app.store.getDoc('jobs/' + id).data, L = app.rules, live = j => L.linesOf(j), m = page.locator('#modal');
  const shot = async name => { if (!SHOTS) return; fs.mkdirSync(SHOTS, {recursive:true}); await page.screenshot({path:path.join(SHOTS, name + '.png')}); };
  const scrollTo = async sel => { await page.evaluate(s => { const b = document.querySelector(s); if (!b) return; let p = b.parentElement; while (p && p !== document.body){ if (p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY)){ p.scrollTop += b.getBoundingClientRect().top - p.getBoundingClientRect().top - 20; break; } p = p.parentElement; } }, sel); await page.waitForTimeout(150); };
  const seed = (id, choice, extra = {}) => { const job = Object.assign({id, v:1, ref:'ZZ-' + id, source:'catalogue', status:'open', type:'Fitting', sizeCheck:'verified', customer:{name:'ZZ TEST ' + id, phone:'07700900555', email:'zz-' + id + '@example.test', address:'1 Test Street', postcode:'G81 1XP'},
      brief:{choices:[choice]}, rooms:{}, lines:{}, quotes:{}, pre:{}}, extra);
    [[4, 3], [4, 2]].forEach((v, i) => job.rooms['r' + i] = {n:i + 1, name:'Room ' + (i + 1), len:v[0], wid:v[1], area:v[0] * v[1], want:'c', status:'verified', source:'estimator', verBy:'Test', spec:{floor:'flooring', underlay:choice.variantId === V701, beading:true}});
    app.store.setDoc(docPath('jobs/' + id), job); };
  app.store.setDoc(docPath('settings/main'), {fitters:['Tess'], bays:['W4-01']});
  seed('lam', {k:'c', title:'Royale Oak 12mm Laminate', unit:'packs', variantId:V701});
  seed('wood', {k:'c', title:'Harbour Engineered Oak Plank', type:'Real Wood Flooring', unit:'packs', variantId:V702});
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const open = async id => { await page.waitForFunction(i => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:i})); return !document.querySelector('#sheet').hidden; }, id, {timeout:15000}); };
  async function toSale(id, underlay){
    await open(id); await page.locator('#sheet').getByRole('button', {name:'Price it', exact:true}).click();
    await page.waitForFunction(() => document.querySelector('#qcat0')?.textContent.includes('packs'));
    if (underlay) await page.selectOption('select[id^=qundf]', UND);
    await page.fill('#quoteBy', 'David Test'); await page.getByRole('button', {name:'Save the quote', exact:true}).click(); await page.waitForSelector('#msgBody');
    await m.getByRole('button', {name:'Done', exact:true}).click(); await page.locator('#sheet').getByRole('button', {name:'Customer said yes', exact:true}).click();
    await page.waitForSelector('#acceptForm');
    await page.locator('#accType').getByRole('button', {name:'Fitting', exact:true}).click(); await page.selectOption('#accFitter', 'Tess');
  }

  /* 1. laminate we hold: two questions for the customer, nothing about picking, and the price follows the answers */
  await toSale('lam', true);
  await page.waitForFunction(() => /packs available/.test(document.querySelector('#accSt0')?.textContent));
  let form = await m.locator('#acceptForm').innerText();
  assert.doesNotMatch(form, /What else has to be got ready|Where it comes from|To be picked and checked|A service: no stock needed|Choose where it is coming from/);
  assert.equal(await page.locator('#accNeeds').count(), 0, 'the picking questions are not on the screen');
  assert.match(form, /Two things to ask the customer/); assert.match(form, /lift and take away the old flooring\?/); assert.match(form, /move furniture\?/);
  assert.doesNotMatch(form, /\bnull\b|undefined|\[object/);
  assert.equal(await page.locator('#accUpliftNo.on').count(), 1); assert.equal(await page.locator('#accFurnNo.on').count(), 1);
  assert.equal(await page.locator('#accSeg0').isVisible(), true, 'with stock on the shelf the shop can still choose to order it in');
  const before = Number((await page.locator('#accTotal').innerText()).replace(/[^\d.]/g, ''));
  await page.click('#accUpliftYes'); assert.match(await page.locator('#accUpliftNote').innerText(), /Adds £80\.00 to the price/);
  await page.click('#accFurnYes'); assert.match(await page.locator('#accFurnNote').innerText(), /Adds £60\.00 to the price/);
  assert.equal(Number((await page.locator('#accTotal').innerText()).replace(/[^\d.]/g, '')), L.round2(before + 140));
  await page.click('#accFurnNo'); assert.equal(await page.locator('#accFurnNote').count(), 0);
  assert.equal(Number((await page.locator('#accTotal').innerText()).replace(/[^\d.]/g, '')), L.round2(before + 80));
  assert.match(await page.locator('#accPay').innerText(), /Uplift and disposal/);
  await scrollTo('#accAsk'); await shot('sale-two-questions');
  await m.getByRole('button', {name:'Later', exact:true}).click().catch(() => {}); await page.locator('#modal .dstrip button:enabled').first().click(); await page.fill('#accBy', 'David Test');
  await page.getByRole('button', {name:'Save: the customer said yes', exact:true}).click();
  await page.waitForSelector('#saleBooked', {timeout:15000}).catch(async () => { throw Error(await m.innerText()); });
  let box = await page.locator('#saleBooked').innerText();
  assert.match(box, /Thank you, that’s booked in\./); assert.match(box, /ZZ TEST lam/); assert.match(box, /Fitting with Tess on /);
  assert.match(box, /An email straight away to say their order is booked in, sent to zz-lam@example\.test/); assert.match(box, /If this is the first email we have sent them, a text to check their inbox and junk folder/);
  assert.match(box, /Reserved from our stock and on the preparation lists/); assert.match(box, /test mode/);
  await shot('sale-booked-in');
  await m.getByRole('button', {name:'Done', exact:true}).click(); await page.waitForFunction(() => document.querySelector('#modal').hidden);
  let j = get('lam'), q = L.quoteOf(j);
  assert.equal(j.total, L.round2(before + 80)); assert.equal(j.accepted.total, j.total); assert.equal(q.atSale, true); assert.equal(j.accepted.q, q.k); assert.equal(L.quotesOf(j).length, 2, 'the quote they were given is kept, and the agreed price is saved as its own');
  assert.equal(L.quoteLines(q).find(l => l.key === 'uplift').price, 80); assert.equal(Object.values(j.rooms).every(r => r.spec.old === true && r.spec.uplift === true && !r.spec.furniture), true);
  assert.equal(live(j).some(l => /Uplift and disposal/.test(l.title) && l.price === 80 && l.hold === 'none'), true);
  assert.equal(live(j).find(l => l.variantId === V701).hold, 'draft'); assert.equal(live(j).find(l => l.variantId === UND).hold, 'draft', 'the underlay chosen on the quote is reserved with no question asked');
  assert.equal(live(j).some(l => /Beading/.test(l.title) && l.hold === 'pick'), true, 'beading is simply picked');
  await page.keyboard.press('Escape');

  /* 2. engineered wood we do not hold: ordered in with no question, and its glue goes on the order with it */
  shop.state.woodAvail = 0;
  await toSale('wood', false);
  await page.waitForFunction(() => /ordered in with this sale/.test(document.querySelector('#accSt0')?.textContent));
  form = await m.locator('#acceptForm').innerText();
  assert.doesNotMatch(form, /What else has to be got ready|Where it comes from|Choose where it is coming from|Say whether/);
  assert.equal(await page.locator('#accSeg0').isVisible(), false, 'nothing to choose: the shop does not hold it');
  assert.match(form, /Two things to ask the customer/);
  await scrollTo('#accItems'); await shot('sale-engineered-wood');
  await page.fill('#accBy', 'David Test'); await page.getByRole('button', {name:'Save: the customer said yes', exact:true}).click();
  await page.waitForSelector('#saleBooked', {timeout:15000}).catch(async () => { throw Error(await m.innerText()); });
  box = await page.locator('#saleBooked').innerText();
  assert.match(box, /Fitting with Tess, day still to be picked/); assert.match(box, /To be ordered in: \d+ packs of Harbour Engineered Oak Plank/); assert.match(box, /Pick the fitting day once the arrival date is in/);
  await m.getByRole('button', {name:'Done', exact:true}).click();
  j = get('wood');
  const woodLine = live(j).find(l => l.variantId === V702), glue = live(j).find(l => /glue/i.test(l.title));
  assert.equal(woodLine.hold, 'supplier'); assert.match(woodLine.sub, /plus full-spread glue for 20(\.00)? m², ordered with it/);
  assert.equal(glue.hold, 'none', 'the glue is not a picking job for the warehouse'); assert.match(glue.sub, /Ordered with Harbour Engineered Oak Plank/); assert.ok(glue.price > 0);
  assert.equal(live(j).some(l => l.hold === 'pick' && /glue/i.test(l.title)), false);
  assert.equal(L.quotesOf(j).length, 1, 'nothing changed at the counter, so the quote stands as it was');
  /* floor preparation: the shop's materials are picked from stock by the bag, and the labour goes to the fitter with the fitting */
  const mat = live(j).find(l => /Floor preparation materials/.test(l.title)), lab = live(j).find(l => /Floor preparation labour/.test(l.title));
  assert.equal(mat.hold, 'pick'); assert.equal(mat.qty, 3); assert.equal(mat.unit, 'bags'); assert.equal(mat.price, 180); assert.equal(lab.hold, 'none'); assert.equal(lab.price, 100);
  assert.equal(j.fitterDue, 540, 'fitting £440 plus preparation labour £100 is what the customer pays the fitter'); assert.equal(L.shopTotal(j), L.round2(j.total - 540));
  assert.deepEqual(errors, []);
  console.log('PASS sale screen: two questions, no picking questions, glue ordered with engineered wood, booked-in box');
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
})().catch(e => { console.error('FAIL', e); process.exit(1); });
