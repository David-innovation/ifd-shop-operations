'use strict';
/* Changing a customer's details on the job: a measure booked without an email gets one added, the change is written in
   the history, and the booking email and the junk-folder text then go to the customer on their own.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/edit-customer-browser-check.js [screenshot folder] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-editc-')), texts = [], mails = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push({to, body}), mailer:{ready:true, from:'sales@innovationflooringdirect.com', send:async m => { mails.push(m); return {ref:'test-mail'}; }}, texter:{ready:true, send:async (to, body) => { texts.push({to, body}); return {ref:'TEST' + texts.length}; }}, log:() => {}});
  app.store.setDoc(docPath('settings/main'), {estimators:['Davy Snr'], msgs:{testOnly:false, allow:[]}});
  const L = app.rules, now = new Date().toISOString(), D = L.addDays(L.todayISO(), 2);
  app.store.setDoc(docPath('jobs/g'), {id:'g', v:1, ref:'M-GEMMA', status:'open', type:'Fitting', sizeCheck:'estimator', customer:{name:'Gemma Lynch', phone:'07557 505162', email:'', address:'', postcode:''},
    rooms:{}, lines:{}, quotes:{}, salesperson:{name:'Libby', at:now}, pre:{v1:{n:1, kind:'measure', who:'Davy Snr', date:D, slot:'AM', status:'booked', at:now, arrangedAt:now}}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:1100}}), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1).body)[1]); await page.click('#b2'); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  await page.waitForFunction(i => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:i})); return !document.querySelector('#sheet').hidden; }, 'g', {timeout:15000}); await page.waitForFunction(() => /Gemma Lynch/.test(document.querySelector('#sheet').innerText));
  assert.equal(mails.length, 0, 'no email: nothing went at booking');
  await page.click('#editCust'); await page.waitForSelector('#editCustForm');
  assert.equal(await page.inputValue('#ecName'), 'Gemma Lynch'); assert.equal(await page.inputValue('#ecPhone'), '07557 505162');
  await page.fill('#ecEmail', 'gemma.lynch@example'); await page.locator('#modal').getByRole('button', {name:'Save details', exact:true}).click();
  await page.waitForFunction(() => /does not look right/.test(document.querySelector('#modal').innerText));
  await page.fill('#ecEmail', 'Gemma.Lynch@Example.com'); await page.fill('#ecAddress', '4 Second Avenue, Clydebank'); await page.locator('#modal').getByRole('button', {name:'Save details', exact:true}).click();
  await page.waitForSelector('#editCustDone'); const done = await page.locator('#modal').innerText();
  assert.match(done, /Email added: gemma\.lynch@example\.com; address added: 4 Second Avenue, Clydebank\./); assert.match(done, /booking email/);
  if (OUT) await page.locator('#modal .dialog, #modal > *').first().screenshot({path:path.join(OUT, 'edit-customer-saved.png')});
  const j = app.store.getDoc('jobs/g').data; assert.equal(j.customer.email, 'gemma.lynch@example.com'); assert.equal(j.customer.phone, '07557 505162'); assert.equal(j.customer.address, '4 Second Avenue, Clydebank');
  assert.ok(Object.values(j.log || {}).some(l => /Customer details: email added: gemma\.lynch@example\.com; address added: 4 Second Avenue, Clydebank\. By David\./.test(l.text)), 'the change is in the history');
  /* the booking email goes on its own now there is an address, then the junk-folder text */
  for (let i = 0; i < 50 && !mails.length; i++) await new Promise(r => setTimeout(r, 200));
  /* the text follows on Floor Pilot's next regular check, once the email shows as sent */
  for (let i = 0; i < 20 && !texts.some(t => /junk/i.test(t.body)); i++){ await app.commands.poll().catch(() => {}); await new Promise(r => setTimeout(r, 200)); }
  assert.equal(mails.length, 1); assert.equal(mails[0].to, 'gemma.lynch@example.com'); assert.match(mails[0].subject, /Your measure is booked/);
  assert.ok(texts.some(t => /junk/i.test(t.body)), 'the junk-folder text went too: '+JSON.stringify(Object.values(app.store.getDoc('jobs/g').data.msgs||{}).map(m=>[m.channel,m.state,m.err,m.rev]))+' texts '+JSON.stringify(texts.map(t=>t.body.slice(0,40))));
  assert.deepEqual(errors, []); await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('PASS edit customer: details changed on the job, history kept, booking email and text sent once an email is added');
})().catch(e => { console.error(e); process.exit(1); });
