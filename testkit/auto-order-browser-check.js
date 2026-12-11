'use strict';
/* A sale leaves something to order in. The supplier order makes itself, the shop checks it and emails it to the supplier
   in two presses, the supplier's reply comes back with an allocation number and a date for the shop to confirm, and a job
   three days from its fitting with stock not in is at the top of the start screen with a to-do.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/auto-order-browser-check.js [folder for screenshots] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const shots = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-auto-order-')), texts = [], mails = [], shop = fake.make(), V701 = 'gid://shopify/ProductVariant/701';
  shop.state.suppliers = {[V701]:'Acme Floors'}; shop.state.orderNames = {[V701]:'Royal Oak HB 12mm'};
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret', AUTO_ORDERS:'off'},   /* the two-minute check is run by hand here, so the order of events is fixed */
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), mailer:{ready:true, from:'sales@innovationflooringdirect.com', send:async m => { mails.push(m); return {ref:'test-mail'}; }}, log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const L = app.rules, day = n => L.addDays(L.todayISO(), n), ago = n => new Date(Date.now() - n * 86400000).toISOString();
  app.store.setDoc(docPath('settings/main'), {bays:['W4-01', 'W4-02', 'GOODS-IN'], msgs:{testOnly:true, allow:['orders@acme.example']}});
  app.store.setDoc(docPath('settings/supplierContacts'), {rows:{a:{id:'a', name:'Acme Floors', email:'orders@acme.example', phone:''}}});
  app.store.setDoc(docPath('stocktake/main'), {status:'done', source:'shopify', doneAt:ago(0), startedAt:ago(0), applied:{}});
  /* the sale as the shop screens save it: a floor to be ordered in, supplier not typed, fitting the day after tomorrow */
  app.store.setDoc(docPath('jobs/reid'), {id:'reid', v:1, ref:'M-REID', source:'shop', status:'open', type:'Fitting', sizeCheck:'verified', fitter:'', date:day(2), slot:'', diary:true, shopifyClosed:false, total:600, fitterDue:150, pay:{p1:{amount:600, method:'card', at:ago(0)}}, notes:'', quote:[], drafts:{}, log:{}, createdAt:ago(0),
    customer:{name:'Mr Reid', phone:'07700 900555', email:'customer@example.test', address:'1 Sample Street', postcode:'G81 1XP'}, pre:{},
    lines:{l1:{n:1, variantId:V701, title:'Royale Oak 12mm Herringbone Laminate', sub:'1.836 m² per pack', unit:'packs', qty:12, price:240, hold:'supplier', holdRef:'', supplier:'', due:'', state:'todo', picked:false, checked:false}},
    rooms:{r1:{n:1, name:'Lounge', len:3, wid:3.8, area:11.4, source:'shop', status:'verified', verBy:'Shop', verRole:'shop', verOn:L.todayISO()}}});
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']}), errors = [];
  const ctx = await browser.newContext({viewport:{width:1280, height:900}, deviceScaleFactor:shots ? 2 : 1}), page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/operations-inbox/status', r => r.fulfill({json:{pending:0, enabled:true, accounts:[]}}));
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2'); await page.waitForSelector('#stockPanel');
  const snap = async (name, sel) => { if (!shots) return; fs.mkdirSync(shots, {recursive:true}); await page.waitForTimeout(300); if (sel) await page.locator(sel).screenshot({path:path.join(shots, name + '.png')}); else await page.screenshot({path:path.join(shots, name + '.png')}); };
  const flat = async sel => (await page.locator(sel).innerText()).replace(/\s*\n\s*/g, ' | '), orders = () => app.store.list('deliveries').map(r => Object.assign({id:r.id}, r.data)), job = () => app.store.getDoc('jobs/reid').data;
  const todoRow = tag => page.locator('.dz-row:not(#stockPanel .dz-row)').filter({has:page.locator('.tc-tag', {hasText:new RegExp('^' + tag + '$', 'i')})});

  /* ----- nothing ordered yet: the stock panel says so ----- */
  assert.match(await flat('#stockWaiting'), /^STILL TO COME · 1 \| Job at risk \| Royale Oak 12mm Herringbone Laminate \| 12 packs still to come for Mr Reid, M-REID · the fitting is on .+ · not ordered/i);
  assert.equal(orders().length, 0);

  /* ----- the sale is saved: the supplier order makes itself, addressed to the supplier's saved email ----- */
  await page.evaluate(() => fetch('/api/db/update', {method:'POST', headers:{'x-ifd':'1', 'content-type':'application/json'}, body:JSON.stringify({path:'jobs/reid', data:{notes:'Customer wants a morning fit'}})}));   /* the same save the screens make */
  await todoRow('Send order').waitFor(); await app.autoOrders.idle();
  const made = orders(); assert.equal(made.length, 1); assert.deepEqual([made[0].supplier, made[0].supplierEmail, made[0].auto, made[0].status, !!made[0].placedAt], ['Acme Floors', 'orders@acme.example', true, 'open', false]);
  assert.deepEqual([job().lines.l1.state, job().lines.l1.supplier, job().lines.l1.deliveryId, job().lines.l1.autoOrder], ['ordered', 'Acme Floors', made[0].id, true]);
  assert.match(await flat('.dz-todo'), /Stock not in \| Mr Reid, M-REID \| The fitting is on .+\. Check with the supplier, the job may need moved/i);
  assert.match((await todoRow('Send order').innerText()).replace(/\s*\n\s*/g, ' | '), /^Send order \| Order for Acme Floors \| 1 item for Mr Reid\. Not sent to the supplier yet/i);
  assert.match(await flat('#stockWaiting'), /Job at risk \| Royale Oak 12mm Herringbone Laminate \| 12 packs still to come for Mr Reid, M-REID · Acme Floors · the fitting is on .+ · order not sent to the supplier yet/i);
  const peek = await page.evaluate(() => fetch('/api/goods-in').then(r => r.json())); assert.equal(peek.expected.length, 0, 'an order nobody has sent is not on the warehouse list');
  await snap('1-start-screen');

  /* ----- two presses: check it, send it ----- */
  await todoRow('Send order').click(); await page.waitForFunction(() => /made automatically when the sale was saved/.test(document.querySelector('#sheet')?.innerText || ''));
  assert.match(await page.locator('#sheet').innerText(), /It has not been sent\. Press Order now to check it and email it to Acme Floors at orders@acme\.example\./);
  await snap('2-order-made');
  await page.locator('#sheet').getByRole('button', {name:'Order now', exact:true}).click(); const modal = page.locator('#modal');
  await page.waitForFunction(() => document.querySelector('#modal input[type=email]')?.value === 'orders@acme.example');
  assert.equal(await modal.getByLabel('Supplier product name for Royale Oak 12mm Herringbone Laminate').inputValue(), 'Royal Oak HB 12mm', 'the supplier’s own name for the product is filled in');
  await modal.getByLabel('Your staff name').fill('Trish'); await modal.getByRole('button', {name:'Preview order email', exact:true}).click();
  await page.waitForFunction(() => /Review supplier order/.test(document.querySelector('#modal')?.innerText || ''));
  assert.match(await modal.innerText(), /orders@acme\.example · Supplier order IFD-PO-[0-9A-F]{10}[\s\S]*12 packs — Royal Oak HB 12mm — job M-REID/);
  await snap('3-email-preview');
  await modal.getByRole('button', {name:'Order now — send email', exact:true}).click(); await page.waitForFunction(() => document.querySelector('#modal').hidden);
  assert.equal(mails.length, 1); assert.deepEqual([mails[0].to, mails[0].subject], ['orders@acme.example', 'Supplier order ' + made[0].orderRef]); assert.match(mails[0].text, /12 packs — Royal Oak HB 12mm — job M-REID/);
  assert.ok(orders()[0].placedAt, 'sending the email is placing the order'); await page.locator('#sheet').getByRole('button', {name:'Close', exact:true}).click();
  await page.waitForFunction(() => !/Send order/.test(document.querySelector('#view').innerText)); assert.equal(await todoRow('Send order').count(), 0);
  assert.match(await flat('#stockWaiting'), /Job at risk \| Royale Oak 12mm Herringbone Laminate \| 12 packs still to come for Mr Reid, M-REID · Acme Floors · the fitting is on .+ · ordered, waiting for the supplier’s date/i);
  const after = await page.evaluate(() => fetch('/api/goods-in').then(r => r.json())); assert.equal(after.expected.length, 1, 'once sent, the warehouse can book it in when it comes');

  /* ----- the supplier replies in their own words: the number and date are offered, the shop confirms ----- */
  const when = day(1), said = new Date(when + 'T12:00:00Z').toLocaleDateString('en-GB', {day:'numeric', month:'long', timeZone:'UTC'});
  app.supplierMail.ingest({key:'reply1', orderId:made[0].id, from:'orders@acme.example', subject:'RE: Supplier order ' + made[0].orderRef, authenticated:true, text:'Hi, thanks for the order. Allocation number AL-448213. Delivering ' + said + '.\nRegards, Acme'});
  await page.evaluate(() => { location.hash = '#deliveries'; }); await page.locator('#view .row', {hasText:'Supplier reply needs review'}).click(); await page.waitForFunction(() => /The supplier has replied/.test(document.querySelector('#sheet')?.innerText || ''));
  assert.match(await page.locator('#sheet').innerText(), /Allocation number AL-448213/); assert.equal(orders()[0].expected, '', 'nothing is applied until someone confirms it');
  await page.locator('#sheet').getByRole('button', {name:'Save the supplier’s number and date', exact:true}).click();
  await page.waitForFunction(() => /Filled in from the supplier’s reply: number AL-448213/.test(document.querySelector('#modal')?.innerText || ''));
  assert.equal(await modal.getByLabel('Supplier reference').inputValue(), 'AL-448213'); assert.equal(await modal.locator('input[type=date]').inputValue(), when);
  await snap('4-supplier-reply');
  await modal.getByLabel('Staff name').fill('Trish'); await modal.getByRole('button', {name:'Save', exact:true}).click(); await page.waitForFunction(() => document.querySelector('#modal').hidden);
  assert.deepEqual([orders()[0].ref, orders()[0].expected, orders()[0].replyNeedsReview], ['AL-448213', when, false]); assert.deepEqual([job().lines.l1.due, job().lines.l1.supplierReference], [when, 'AL-448213']);
  await page.locator('#sheet').getByRole('button', {name:'Close', exact:true}).click(); await page.evaluate(() => { location.hash = '#today'; }); await page.waitForSelector('#stockWaiting');
  await page.waitForFunction(() => /due /.test(document.querySelector('#stockWaiting').innerText)); assert.match(await flat('#stockWaiting'), /Job at risk \| Royale Oak 12mm Herringbone Laminate \| 12 packs still to come for Mr Reid, M-REID · Acme Floors · the fitting is on .+ · due /i);

  /* ----- three days to go and not in: a to-do for the shop, and the red row opens its section ----- */
  await app.autoOrders.sweep(); const tasks = app.store.list('tasks').map(t => t.data); assert.equal(tasks.length, 1); assert.match(tasks[0].text, /^Stock not in for Mr Reid M-REID\. The fitting is on .+\. Still to come: 12 packs of Royale Oak 12mm Herringbone Laminate \(Acme Floors\)\. Check with the supplier today\. The job may need moved\.$/);
  await page.getByRole('button', {name:/^Tasks due/}).waitFor(); await snap('5-start-screen-after');
  await todoRow('Stock not in').click(); await page.waitForSelector('#stockAlarmSec'); assert.match(await flat('#stockAlarmSec'), /Stock not in — job due within 3 days · 1[\s\S]*Check with the supplier today\. The job may need moved\.[\s\S]*12 packs of Royale Oak 12mm Herringbone Laminate still to come from Acme Floors/i);
  /* the job sheet carries the same warning */
  await page.locator('#stockAlarmSec button.row').first().click(); await page.waitForFunction(() => /Stock is not in and the fitting is on/.test(document.querySelector('#sheet')?.innerText || ''));
  assert.deepEqual(errors, [], 'no page errors');
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); console.log('AUTO ORDER BROWSER CHECK: ALL PASS');
})().catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
