'use strict';
/* A job sent back short on materials: the shop says why, whether the stock is in or when it arrives, picks a day no
   earlier than that, and the customer gets the apology with the new day.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/short-materials-browser-check.js [screenshot folder] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-short-')), texts = [], mails = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push({to, body}), mailer:{ready:true, from:'sales@innovationflooringdirect.com', send:async m => { mails.push(m); return {ref:'test-mail'}; }}, texter:{ready:true, send:async (to, body) => { texts.push({to, body}); return {ref:'T'}; }}, log:() => {}});
  const L = app.rules, today = L.todayISO(), now = new Date().toISOString(), plus = n => L.addDays(today, n);
  app.store.setDoc(docPath('settings/main'), {fitters:['Gary'], msgs:{testOnly:false, allow:[]}});
  app.store.setDoc(docPath('jobs/s'), {id:'s', v:1, ref:'M-SHORT', status:'open', type:'Fitting', date:today, fitter:'Gary', diary:false, customer:{name:'Lisa Kennedy', phone:'07700 900555', email:'lisa@example.com', postcode:'G81 1AA'},
    rooms:{}, quotes:{}, salesperson:{name:'Libby', at:now}, lines:{}, backs:{b1:{k:'b1', on:true, reason:'short', note:'2 boxes short in the kitchen', fitter:'Gary', at:now, date:today}}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1100, height:1400}}), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1).body)[1]); await page.click('#b2'); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const modal = page.locator('#modal'), save = () => modal.getByRole('button', {name:'Save', exact:true}).click(), said = re => page.waitForFunction(r => new RegExp(r).test(document.querySelector('#modal').innerText), re.source, {timeout:8000});
  await page.waitForFunction(i => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:i})); return !document.querySelector('#sheet').hidden; }, 's', {timeout:15000});
  await page.waitForSelector('#backCard'); assert.match(await page.locator('#backCard').innerText(), /Short on materials\. 2 boxes short in the kitchen/);
  await page.locator('#backCard').getByRole('button', {name:'Deal with it and rebook'}).click(); await page.waitForSelector('#shortBox');
  await page.fill('#backDone', 'Ordered two more boxes.');
  await save(); await said(/Say why it was short/);
  await page.selectOption('#shortWhy', 'came'); await save(); await said(/Say whether the stock is here/);
  await page.locator('#shortStock').getByRole('button', {name:'Not ordered yet', exact:true}).click(); await save(); await said(/Order the materials first/);
  await page.locator('#shortStock').getByRole('button', {name:'Ordered', exact:true}).click(); await save(); await said(/Put in the day the materials arrive/);
  await page.fill('#shortArrives', plus(3));
  /* a day before the stock arrives is refused */
  await page.evaluate(d => { const i = document.querySelector('#backDate'); i.value = d; i.dispatchEvent(new Event('change')); }, plus(2)); await save(); await said(/before the materials arrive/);
  await page.evaluate(d => { const i = document.querySelector('#backDate'); i.value = d; i.dispatchEvent(new Event('change')); }, plus(3));
  if (OUT) await modal.locator('.dialog, > *').first().screenshot({path:path.join(OUT, 'short-rebook.png')});
  await save(); await page.waitForFunction(() => document.querySelector('#modal').hidden, null, {timeout:8000});
  const j = app.store.getDoc('jobs/s').data, b = j.backs.b1; assert.equal(j.date, plus(3)); assert.equal(b.on, false); assert.equal(b.shortWhy, 'came'); assert.equal(b.stock, 'ordered'); assert.equal(b.arrives, plus(3));
  assert.ok(Object.values(j.moves || {}).some(m => m.short === true && m.to === plus(3)), 'the move is marked as a short-materials return');
  assert.ok(Object.values(j.log || {}).some(l => /Short on materials: Came in short from the supplier\. Arriving/.test(l.text)), 'the history keeps why');
  /* the apology goes on its own */
  for (let i = 0; i < 40 && !(mails.length && texts.some(t => /couldn't finish your floor/.test(t.body))); i++){ await app.commands.movedNotices('s'); await new Promise(r => setTimeout(r, 200)); }
  assert.equal(mails.length, 1); assert.equal(mails[0].to, 'lisa@example.com'); assert.match(mails[0].subject, /^Finishing your floor · M-SHORT/);
  assert.match(mails[0].text, /I'm sorry we weren't able to finish your floor today, as more materials were needed/); assert.doesNotMatch(mails[0].text, /supplier|came in short|pay/i);
  assert.ok(texts.some(t => /sorry we couldn't finish your floor\. Your fitter is booked back on/.test(t.body)));
  assert.deepEqual(errors, []); await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('PASS short on materials: why kept for the shop, stock checked, no day before it arrives, apology email and text sent');
})().catch(e => { console.error(e); process.exit(1); });
