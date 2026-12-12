'use strict';
/* A sold delivery: the warehouse shelves it and records where, then on the day it is dropped off, a photo is taken, the
   customer prints their name and signs, the job is completed and the customer gets a thank-you email.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/delivery-signoff-browser-check.js [screenshot folder] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || '';
/* a tiny red picture to stand in for the camera */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-dlv-')), texts = [], mails = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push({to, body}), mailer:{ready:true, from:'sales@innovationflooringdirect.com', send:async m => { mails.push(m); return {ref:'test-mail'}; }}, texter:{ready:true, send:async (to, body) => { texts.push({to, body}); return {ref:'T'}; }}, log:() => {}});
  app.store.setDoc(docPath('settings/main'), {msgs:{testOnly:false, allow:[]}});
  const L = app.rules, today = L.todayISO(), now = new Date().toISOString();
  app.store.setDoc(docPath('jobs/d'), {id:'d', v:1, ref:'D-RHONA', status:'open', type:'Delivery', date:today, diary:true, customer:{name:'Rhona Delivery', phone:'07700 900777', email:'rhona@example.com', address:'1 Main St', postcode:'G81 1AA'},
    rooms:{}, quotes:{}, salesperson:{name:'Libby', at:now}, sizeCheck:'none', lines:{l1:{n:1, title:'Underlay roll', qty:1, unit:'items', price:40, hold:'pick', state:'allocated', bay:'W4-02', picked:true, checked:true}}, pays:{p1:{amount:40, at:now, method:'Card'}}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const ctx = await browser.newContext({viewport:{width:1100, height:1300}}), page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1).body)[1]); await page.click('#b2'); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const modal = page.locator('#modal'), open = async () => { await page.waitForFunction(i => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:i})); return !document.querySelector('#sheet').hidden; }, 'd', {timeout:15000}); await page.waitForSelector('#shelfCard, #deliveryProof'); };
  await open(); assert.match(await page.locator('#shelfNow').innerText(), /Not shelved yet/);
  /* 1. shelved in warehouse 8, C3 */
  await page.click('#shelveBtn'); await page.waitForSelector('#shelfForm'); await page.selectOption('#shelfPlace', 'Warehouse 8'); await page.fill('#shelfShelf', 'C3'); await modal.getByRole('button', {name:'Save', exact:true}).click();
  await page.waitForFunction(() => /Warehouse 8, C3\. Shelved by David/.test(document.querySelector('#shelfNow')?.innerText || ''), null, {timeout:15000});
  assert.equal(app.store.getDoc('jobs/d').data.shelved.place, 'Warehouse 8');
  /* the warehouse page lists it too */
  const wh = await ctx.newPage(); await wh.goto(base + '/goods-in'); await wh.waitForSelector('#shelf-d'); assert.match(await wh.locator('#shelf-d').innerText(), /Rhona Delivery, D-RHONA · Delivery[\s\S]*Shelved: Warehouse 8, C3 by David/); await wh.close();
  /* 2. the plain route cannot mark a delivery done without its proof */
  const r = await page.request.post(base + '/api/db/update', {headers:{'x-ifd':'1'}, data:{path:'jobs/d', data:{status:'done'}}}); assert.equal(r.status(), 409);
  /* 3. delivered: photo, name, signature */
  await page.getByRole('button', {name:'Mark as delivered', exact:true}).click(); await page.waitForSelector('#deliveryForm', {timeout:5000}).catch(async () => { throw Error('NO FORM: ' + await modal.innerText() + ' | toast: ' + await page.evaluate(() => document.body.innerText.slice(-300))); });
  await modal.getByRole('button', {name:'Complete the delivery', exact:true}).click(); await page.waitForFunction(() => /Take at least one photo/.test(document.querySelector('#modal').innerText));
  await page.setInputFiles('#deliveryPhotoInput', {name:'drop.png', mimeType:'image/png', buffer:PNG}); await page.waitForSelector('#deliveryPhotos img');
  await page.fill('#deliveryName', 'Rhona Delivery'); await modal.getByRole('button', {name:'Complete the delivery', exact:true}).click(); await page.waitForFunction(() => /The customer signs in the box/.test(document.querySelector('#modal').innerText));
  const box = await page.locator('#deliverySign').boundingBox(); await page.mouse.move(box.x + 40, box.y + 60); await page.mouse.down(); await page.mouse.move(box.x + 200, box.y + 90, {steps:8}); await page.mouse.move(box.x + 320, box.y + 40, {steps:8}); await page.mouse.up();
  await page.fill('#deliveryNote', 'Left in the hall'); if (OUT) await modal.locator('.dialog, > *').first().screenshot({path:path.join(OUT, 'delivery-signoff.png')});
  await modal.getByRole('button', {name:'Complete the delivery', exact:true}).click(); await page.waitForSelector('#deliveryDone', {timeout:15000});
  assert.match(await modal.innerText(), /Delivery complete\. Signed for by Rhona Delivery\.[\s\S]*thank-you email/);
  const j = app.store.getDoc('jobs/d').data; assert.equal(j.status, 'done'); assert.equal(j.deliveryProof.name, 'Rhona Delivery'); assert.equal(j.deliveryProof.photos.length, 1); assert.equal(j.deliveryProof.note, 'Left in the hall');
  assert.equal(mails.length, 1); assert.equal(mails[0].to, 'rhona@example.com'); assert.match(mails[0].subject, /Thank you from Innovation Flooring Direct · D-RHONA/); assert.match(mails[0].text, /Your delivery arrived today and was signed for by Rhona Delivery/);
  await page.evaluate(() => { document.querySelector('#modal').hidden = true; }); await open(); await page.waitForSelector('#deliveryProof');
  assert.match(await page.locator('#deliveryProof').innerText(), /Signed for by Rhona Delivery\. Recorded by David\. Note: Left in the hall/); if (OUT) await page.locator('#deliveryProof').screenshot({path:path.join(OUT, 'delivery-proof.png')});
  /* signed proof cannot be changed */
  assert.equal((await page.request.post(base + '/api/db/update', {headers:{'x-ifd':'1'}, data:{path:'jobs/d', data:{deliveryProof:{name:'Someone else'}}}})).status(), 409);
  assert.deepEqual(errors, []); await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('PASS delivery sign-off: shelved and listed for the warehouse, photo, name and signature, completed, thank-you email sent, proof kept');
})().catch(e => { console.error(e); process.exit(1); });
