'use strict';
/* Sales labels from stock search: the shop is told a product's price, RRP and saving, makes an A5 sales label from
   them, and types in a roll end label. A roll end goes on shop stock with a code, is found by that code or its name
   when selling, and comes off stock when the sale is saved. Run with:
   PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/sales-label-browser-check.js [screenshot folder]
   Made-up stock only; the stand-in Shopify is used so nothing real is touched. Prices come from the real price list. */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || process.env.SHOTS || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-labels-')), texts = [], mails = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), mailer:{ready:true, from:'sales@innovationflooringdirect.com', send:async m => { mails.push(m); return {ref:'test-mail'}; }}, log:() => {}});
  app.store.setDoc(docPath('settings/main'), {fitters:['Tess'], bays:['W4-01']});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const ctx = await browser.newContext({viewport:{width:1280, height:1100}, deviceScaleFactor:OUT ? 2 : 1}), page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  /* nobody signed in can see a label */
  assert.notEqual((await page.request.get(base + '/sales-label?kind=product&name=Sirius&price=10', {maxRedirects:0}).catch(e => ({status:() => 0}))).status(), 200);
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const modal = page.locator('#modal'), said = re => page.waitForFunction(r => new RegExp(r).test(document.querySelector('#modal').innerText), re.source, {timeout:10000});
  const popup = async click => { const [p] = await Promise.all([ctx.waitForEvent('page'), click()]); await p.waitForSelector('#label'); await p.evaluate(() => document.fonts.ready); return p; };

  /* 1. stock search tells the shop about the product: its price, the RRP and the saving */
  await page.evaluate(() => { location.hash = '#stock'; }); await page.waitForSelector('#stockSearch');
  await page.fill('#stockSearch', 'sirius'); await page.press('#stockSearch', 'Enter');
  await page.locator('button.row', {hasText:'Sirius'}).first().click();
  await page.waitForSelector('#labelFigs'); let t = await page.locator('#labelPanel').innerText();
  /* the stand-in Shopify prices this carpet itself, at £20.00 a square metre with no RRP */
  assert.match(t, /£20\.00\s+our price per m²/i); assert.match(t, /The product’s own price\. No RRP is on file, so its label shows the price without a saving\./); assert.doesNotMatch(t, /RRP per m²/);
  assert.match(await page.locator('#labelAbout').innerText(), /Deep frisé carpet\. \d+ colours\. 3, 4 and 5 m wide\./);


  /* 2. the sales label: the words can be changed, the price cannot */
  await modal.getByRole('button', {name:'Make a sales label', exact:true}).click(); await page.waitForSelector('#salesLabelForm');
  assert.equal(await page.inputValue('#labelName'), 'Sirius'); assert.match(await modal.innerText(), /The price and RRP come from what David has uploaded and cannot be changed here/);
  assert.equal(await modal.locator('#salesLabelForm input[type=number]').count(), 0, 'no price box to type in');
  /* the box shows how the label will look, and the preview follows what is typed */
  { const f = page.frameLocator('#labelPreview'); await f.locator('#label').waitFor(); assert.match(await f.locator('#label').innerText(), /SIRIUS/i); assert.equal(await f.locator('.tools').count(), 0, 'no print bar in the preview');
    await page.fill('#labelLine', 'Soft as you like'); await page.waitForFunction(() => /Soft/.test(document.querySelector('#labelPreview').src)); await f.locator('#line', {hasText:'Soft as you like'}).waitFor({timeout:10000});
    if (OUT){ await page.waitForTimeout(1200); await modal.locator('.dialog, > *').first().screenshot({path:path.join(OUT, '0-label-box-preview.png')}); } await page.fill('#labelLine', 'You can clean it with bleach'); }
  await page.fill('#labelLine', 'Thick, warm and you can clean it with bleach');
  await page.fill('#labelDetails', 'Deep frisé carpet with an 18 mm pile. 20 year stain and wear warranty. 12 colours, 3, 4 and 5 m wide.');
  let label = await popup(() => modal.getByRole('button', {name:'Make the label', exact:true}).click());
  t = await label.locator('#label').innerText();
  for (const want of [/SIRIUS/i, /THICK, WARM AND YOU CAN CLEAN IT WITH BLEACH/i, /18 mm pile/, /Our price/, /£20\s*\.00/, /per square metre/, /What it costs in your home/, /Bedroom\s+3 m × 4 m\s+£240\.00/i, /INNOVATION FLOORING DIRECT/i]) assert.match(t, want);
  assert.doesNotMatch(t, /RRP|save/i);
  const box = await label.locator('#label').boundingBox(), foot = await label.locator('#label .foot').boundingBox(), rooms = await label.locator('#label .rooms').boundingBox();
  assert.ok(Math.abs(box.width / box.height - 148 / 210) < 0.01, 'the label is A5'); assert.ok(rooms.y + rooms.height <= foot.y + 1, 'nothing runs into the footer');
  assert.match(await label.locator('.tools').innerText(), /Print the label/);
  await label.close();
  await modal.getByRole('button', {name:'Not now', exact:true}).click();

  /* 3. a roll end label is typed in: what it is, colour, size, RRP and price now. Making it puts the piece on shop stock with a code */
  const owner = {role:'owner', name:'David', id:'o1'};
  await page.getByRole('button', {name:'Roll end label', exact:true}).first().click(); await page.waitForSelector('#rollEndForm');
  await page.fill('#reName', 'Sirius'); await page.fill('#reColour', 'Linen'); await page.fill('#reLen', '2.3'); await page.fill('#reWid', '4');
  await page.fill('#reRrp', '100'); await page.fill('#rePrice', '150'); await modal.getByRole('button', {name:'Make the label', exact:true}).click(); await said(/The RRP has to be more than the price now/);
  assert.equal(app.rollEnds.find(owner, '').length, 0, 'nothing goes on stock until the label is right');
  await page.fill('#reRrp', '367.90'); t = await page.locator('#reSum').innerText(); assert.match(t, /The piece is 2\.30 × 4\.00 m\. The customer saves £217\.90, 59% off\./); assert.doesNotMatch(t, /m²/);
  await modal.getByRole('button', {name:'Make the label', exact:true}).click(); await page.waitForSelector('#rollEndMade');
  { const f = page.frameLocator('#labelPreview'); await f.locator('#code').waitFor(); assert.equal(await f.locator('#code').innerText(), 'RE-000001'); if (OUT){ await page.waitForTimeout(1200); await modal.locator('.dialog, > *').first().screenshot({path:path.join(OUT, '5b-roll-end-box-preview.png')}); } }
  assert.equal(await page.locator('#rollEndCode').innerText(), 'RE-000001'); t = await modal.innerText();
  for (const want of [/Roll end RE-000001 is on shop stock/, /Sirius, Linen · 2\.30 m × 4\.00 m/, /£150\.00\s+price now/i, /To sell it, search RE-000001 or its name in a sale\. Saving that sale takes it off shop stock/]) assert.match(t, want);
  if (OUT) await modal.locator('.dlg').screenshot({path:path.join(OUT, '5-roll-end-on-stock.png')});
  label = await popup(() => modal.getByRole('link', {name:'Print the label', exact:true}).click());
  t = await label.locator('#label').innerText();
  for (const want of [/ROLL END/i, /SIRIUS, LINEN/i, /One piece only/i, /Take it away today\./, /2\.30 M × 4\.00 M/i, /Stock code\s+RE-000001/i, /Was £367\.90/, /£150\s*\.00\s+the whole piece/i, /You save\s+£217\.90\s+59% off/i, /Sold as seen/]) assert.match(t, want);
  assert.doesNotMatch(t, /square metre|m²|9\.20/i, 'a roll end label gives the size, not square metres');
  { const box = await label.locator('#label').boundingBox(), code = await label.locator('#code').boundingBox(), size = await label.locator('#size').boundingBox(); assert.ok(size.x + size.width < code.x, 'the size and the code do not run into each other'); assert.ok(code.x + code.width <= box.x + box.width, 'the code is inside the label'); }
  if (OUT) await label.locator('#label').screenshot({path:path.join(OUT, '3-roll-end-label.png')});
  await label.close(); await modal.getByRole('button', {name:'Close', exact:true}).last().click();
  assert.deepEqual(app.rollEnds.find(owner, '', true).map(r => [r.code, r.name, r.colour, r.length, r.width, r.rrp, r.price, r.status]), [['RE-000001', 'Sirius', 'Linen', 2.3, 4, 367.9, 150, 'stock']]);

  /* 4. stock search finds the roll end by its code and by its name */
  await page.fill('#stockSearch', 'RE-000001'); await page.press('#stockSearch', 'Enter'); await page.waitForSelector('#rollEndStock'); t = await page.locator('#rollEndStock').innerText();
  for (const want of [/Roll ends · 1/, /RE-000001 · Sirius, Linen/, /2\.30 m × 4\.00 m · £150\.00 the piece · RRP £367\.90/, /In stock/i, /Print label/]) assert.match(t, want);
  await page.fill('#stockSearch', 'sirius'); await page.press('#stockSearch', 'Enter'); await page.waitForSelector('#rollEndStock'); await page.locator('button.row', {hasText:'Sirius'}).first().waitFor();
  if (OUT) await page.screenshot({path:path.join(OUT, '6-stock-search-roll-end.png')});

  /* 5. a walk-in: the roll end comes up in New quote's floor search, and is sold on a direct sale at its label price */
  await page.evaluate(() => { location.hash = '#today'; }); await page.getByRole('button', {name:/^New quote/}).first().click(); await modal.getByLabel('Room name 1').waitFor();
  await modal.getByLabel('Find product for room 1').fill('sirius'); await modal.locator('.result.tone-rollend button').waitFor();
  assert.match(await modal.locator('.result.tone-rollend').innerText(), /Roll end RE-000001 · Sirius, Linen · 2\.30 m × 4\.00 m · £150\.00 the piece/);
  /* an ordinary floor search is unchanged: products, no roll end */
  await modal.getByLabel('Find product for room 1').fill('kens'); await modal.locator('.walkin-catalogue-results .result button', {hasText:'Kensington'}).first().waitFor(); assert.equal(await modal.locator('.result.tone-rollend').count(), 0);
  await modal.getByLabel('Find product for room 1').fill('re1'); await page.waitForFunction(() => document.querySelectorAll('#modal .walkin-catalogue-results .result').length === 1 && !!document.querySelector('#modal .result.tone-rollend'));
  await modal.locator('.result.tone-rollend button').click(); await page.waitForSelector('#walkinRollEnd');
  assert.match(await page.locator('#walkinRollEnd').innerText(), /Roll end RE-000001 is one piece at £150\.00\./);
  if (OUT) await modal.locator('.walkin-picker').screenshot({path:path.join(OUT, '7-walk-in-roll-end.png')});
  await modal.getByRole('button', {name:'Sell RE-000001 on a direct sale', exact:true}).click(); await page.waitForSelector('#ln-re-RE-000001');
  t = await page.locator('#ln-re-RE-000001').innerText();
  for (const want of [/Roll end RE-000001: Sirius, Linen/, /2\.30 m × 4\.00 m\. One piece, sold as seen\./, /£150\.00\s+for the whole piece, the price on its label/, /Saving this sale takes RE-000001 off shop stock/]) assert.match(t, want);
  assert.equal(await page.locator('#ln-re-RE-000001 input').count(), 0, 'the price of a roll end is not typed in on the sale');
  /* it is one piece: searching again does not offer it a second time on the same sale */
  await page.fill('#saleProduct', 'RE-000001'); await page.press('#saleProduct', 'Enter'); await said(/Nothing found/); assert.equal(await modal.locator('.rollend-pick').count(), 0);
  await page.fill('#saleName', 'Rhona Rollend'); await page.fill('#salePhone', '07700 900555');
  await modal.locator('.seg button', {hasText:'Collection'}).click();
  const today = await page.evaluate(() => window.IFDLogic.todayISO()); await page.evaluate(d => { const e = document.querySelector('#saleDate'); e.value = d; e.dispatchEvent(new Event('change', {bubbles:true})); }, today);
  await modal.locator('.radio', {hasText:'Supply only'}).locator('input').check(); await page.fill('#salePaid', '150');
  if (OUT) await modal.locator('.dlg').screenshot({path:path.join(OUT, '8-direct-sale-roll-end.png')});
  await modal.getByRole('button', {name:'Save the sale', exact:true}).click();
  await page.waitForFunction(() => !document.querySelector('#saleProduct'), null, {timeout:15000});
  const sold = app.store.list('jobs').map(j => j.data).find(j => Object.values(j.lines || {}).some(l => l.rollEnd === 'RE-000001')); assert.ok(sold, 'the sale is saved as a job');
  const line = Object.values(sold.lines).find(l => l.rollEnd); assert.equal(line.hold, 'pick'); assert.equal(line.price, 150); assert.equal(line.qty, 1); assert.equal(sold.total, 150); assert.equal(sold.customer.name, 'Rhona Rollend');
  /* saving the sale took it off shop stock */
  assert.deepEqual(app.rollEnds.find(owner, '', true), []); assert.equal(app.rollEnds.find(owner, 'RE-000001')[0].status, 'sold'); assert.equal(app.rollEnds.find(owner, 'RE-000001')[0].sold.customer, 'Rhona Rollend');
  await page.evaluate(() => { document.querySelector('#modal').hidden = true; document.querySelector('#modal').replaceChildren(); location.hash = '#stock'; }); await page.waitForSelector('#stockSearch');
  await page.fill('#stockSearch', 'RE-000001'); await page.press('#stockSearch', 'Enter'); await page.waitForSelector('#rollEndStock'); t = await page.locator('#rollEndStock').innerText();
  assert.match(t, /Sold on \S+ · Rhona Rollend/); assert.doesNotMatch(t, /Print label|In stock/i);

  /* 6. the Roll ends page: what is in shop stock and what it comes to; a piece comes off without a sale only with a reason */
  app.rollEnds.createPiece(owner, {key:'check-piece-0002', name:'Apollo Plus', colour:'Dove', length:3, width:5, rrp:300, price:120});
  const ends = await ctx.newPage(); ends.on('pageerror', e => errors.push(e.message)); await ends.goto(base + '/roll-ends'); await ends.waitForSelector('#piece-RE-000002');
  assert.match(await ends.locator('#summary').innerText(), /1 roll end piece in shop stock · £120\.00 at their price now/);
  assert.match(await ends.locator('#piece-RE-000001').innerText(), /Sold[\s\S]*Rhona Rollend/); assert.equal(await ends.locator('#piece-RE-000001 button').count(), 0);
  t = await ends.locator('#piece-RE-000002').innerText(); for (const want of [/RE-000002/, /In shop stock/, /Apollo Plus, Dove/, /3\.00 × 5\.00 m · one piece/, /£120\.00 the piece · RRP £300\.00/, /Print the sale label/]) assert.match(t, want);
  if (OUT) await ends.screenshot({path:path.join(OUT, '9-roll-ends-page.png'), fullPage:true});
  /* the owner's stock value counts roll ends: at cost where the price list knows the range, and at their label prices */
  const office = await ctx.newPage(); office.on('pageerror', e => errors.push(e.message)); await office.goto(base + '/goods-in-office'); await office.locator('#value').click();
  await office.waitForFunction(() => /Roll ends:/.test(document.querySelector('#valueText').textContent), null, {timeout:15000}); t = await office.locator('#valueText').innerText();
  assert.match(t, /Roll ends: 1 piece in stock, 15\.00 m²\. £142\.20 of the value above is roll ends at cost\. At the prices on their labels they come to £120\.00 including VAT \(RRP £300\.00\)\./);
  if (OUT) await office.locator('#officeSummary').screenshot({path:path.join(OUT, '10-stock-value.png')});
  await office.close();
  await ends.locator('#piece-RE-000002').getByRole('button', {name:'More for RE-000002'}).click(); await ends.locator('#piece-RE-000002').getByRole('button', {name:'Take off stock (damaged or binned)', exact:true}).click(); await ends.locator('#piece-RE-000002').getByRole('button', {name:'Take RE-000002 off stock', exact:true}).click();
  await ends.waitForFunction(() => /Say why it is coming off stock/.test(document.querySelector('#message').textContent));
  await ends.locator('#piece-RE-000002 input').fill('Water damaged, binned'); await ends.locator('#piece-RE-000002').getByRole('button', {name:'Take RE-000002 off stock', exact:true}).click();
  await ends.waitForFunction(() => /RE-000002 is off shop stock/.test(document.querySelector('#message').textContent));
  assert.match(await ends.locator('#summary').innerText(), /0 roll end pieces in shop stock/); assert.match(await ends.locator('#piece-RE-000002').innerText(), /Off stock[\s\S]*Taken off stock by David: Water damaged, binned/);
  /* the … menu: move a piece, send it back to the supplier with the email when collected, delete it with the owner's code */
  app.store.setDoc(docPath('settings/supplierContacts'), {rows:{c:{name:'Cormar', email:'orders@cormar.example'}}});
  app.rollEnds.createPiece(owner, {key:'check-piece-0003', name:'Orion', colour:'Slate', length:2, width:4, rrp:250, price:100});
  app.rollEnds.createPiece(owner, {key:'check-piece-0004', name:'Trial piece', colour:'', length:1, width:4, rrp:100, price:50});
  await ends.reload(); await ends.waitForSelector('#piece-RE-000003'); const p3 = ends.locator('#piece-RE-000003'), p4 = ends.locator('#piece-RE-000004'), msg = re => ends.waitForFunction(r => new RegExp(r).test(document.querySelector('#message').textContent), re.source, {timeout:15000});
  await p3.getByRole('button', {name:'More for RE-000003'}).click(); await p3.getByRole('button', {name:'Delete for good', exact:true}).click(); await p3.getByRole('button', {name:'Back to the choices', exact:true}).click(); await p3.getByRole('button', {name:'Move it', exact:true}).click(); await p3.locator('input').fill('Shop floor'); await p3.getByRole('button', {name:'Move RE-000003', exact:true}).click();
  await msg(/RE-000003 moved to Shop floor/); assert.match(await ends.locator('#piece-RE-000003').innerText(), /Where: Shop floor/);
  await p3.getByRole('button', {name:'More for RE-000003'}).click(); await p3.getByRole('button', {name:'Send back to supplier (faulty)', exact:true}).click();
  await p3.locator('select').first().selectOption('Cormar'); await p3.locator('input').fill('Pile crushed down the middle'); await p3.locator('select').nth(1).selectOption('refund'); await p3.getByRole('button', {name:'Send RE-000003 back', exact:true}).click();
  await msg(/RE-000003 is waiting for Cormar to collect it/); assert.match(await ends.locator('#piece-RE-000003').innerText(), /Going back to supplier[\s\S]*Going back to Cormar for a refund\. Fault: Pile crushed down the middle/);
  await p3.getByRole('button', {name:'More for RE-000003'}).click(); await p3.getByRole('button', {name:'Collected by the supplier', exact:true}).click();
  await p3.locator('textarea').evaluate(t => new Promise(r => { const go = () => t.value ? r() : setTimeout(go, 100); go(); })); assert.match(await p3.locator('textarea').inputValue(), /Please arrange a refund/);
  assert.equal(mails.filter(m => m.to === 'orders@cormar.example').length, 0, 'nothing goes until Send is pressed');
  if (OUT) await p3.screenshot({path:path.join(OUT, '11-collected-email.png')});
  await p3.getByRole('button', {name:'Send the email to the supplier', exact:true}).click(); await msg(/Email sent to orders@cormar\.example\. RE-000003 is marked as collected/);
  assert.equal(mails.filter(m => m.to === 'orders@cormar.example').length, 1); assert.match(await ends.locator('#piece-RE-000003').innerText(), /Collected by supplier/);
  /* delete needs the management code */
  await p4.getByRole('button', {name:'More for RE-000004'}).click(); await p4.getByRole('button', {name:'Delete for good', exact:true}).click(); assert.match(await p4.innerText(), /No management code has been set yet/);
  assert.equal((await ends.request.post(base + '/api/management-code', {headers:{'x-ifd':'1'}, data:{code:'482915'}})).status(), 200);
  await ends.reload(); await ends.waitForSelector('#piece-RE-000004');
  await p4.getByRole('button', {name:'More for RE-000004'}).click(); await p4.getByRole('button', {name:'Delete for good', exact:true}).click();
  await p4.locator('input').fill('111222'); await p4.getByRole('button', {name:'Delete RE-000004', exact:true}).click(); await msg(/not right\. Nothing was deleted/);
  await p4.locator('input').fill('482915'); if (OUT) await p4.screenshot({path:path.join(OUT, '12-delete-with-code.png')}); await p4.getByRole('button', {name:'Delete RE-000004', exact:true}).click(); await msg(/RE-000004 has been deleted/);
  assert.equal(await ends.locator('#piece-RE-000004').count(), 0);
  await ends.close();

  /* 7. with an RRP on file, as Sirius has in the real price list, the label shows the saving and the room examples */
  const q = o => base + '/sales-label?' + Object.entries(o).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const plain = await ctx.newPage(); await plain.goto(q({kind:'product', name:'Sirius', line:'Thick, warm and you can clean it with bleach', details:'Deep frisé carpet with an 18 mm pile. 20 year stain and wear warranty. 12 colours, 3, 4 and 5 m wide.', price:23.43, rrp:39.99})); await plain.evaluate(() => document.fonts.ready); t = await plain.locator('#label').innerText();
  for (const want of [/Was £39\.99/, /£23\s*\.43/, /You save\s+£16\.56\s+every square metre/i, /41% off/i, /What that saves in your home/, /Bedroom\s+3 m × 4 m\s+£281\.16\s+SAVE £198\.72/i, /Whole upstairs\s+50 m²\s+£1,171\.50\s+SAVE £828\.00/i]) assert.match(t, want);
  if (OUT) await plain.locator('#label').screenshot({path:path.join(OUT, '2-sales-label.png')});
  /* a roll end label cannot be made from a typed address: only from a piece on the stock list */
  assert.equal((await plain.request.get(base + '/sales-label?kind=rollend&name=X&len=2&wid=4&rrp=30&price=20')).status(), 404);
  assert.equal((await plain.request.get(base + '/sales-label?kind=rollend&code=RE-000002')).status(), 409, 'a piece taken off stock has no label');
  assert.equal((await plain.request.get(base + '/sales-label?kind=rollend&code=RE-000001')).status(), 200, 'a sold piece’s label can be printed again');
  await plain.close();

  /* 8. a floor's label gives downstairs rooms: most people have carpet upstairs */
  await page.evaluate(() => { const sh = document.querySelector('#sheet'); if (sh) sh.hidden = true; }); await page.goto(base + '/#stock'); await page.waitForSelector('#stockSearch');
  await page.fill('#stockSearch', 'kensington'); await page.press('#stockSearch', 'Enter');
  await page.locator('button.row', {hasText:'Kensington'}).first().click(); await page.waitForSelector('#labelFigs');
  await modal.getByRole('button', {name:'Make a sales label', exact:true}).click(); await page.waitForSelector('#salesLabelForm');
  label = await popup(() => modal.getByRole('button', {name:'Make the label', exact:true}).click()); t = await label.locator('#label').innerText();
  for (const want of [/KENSINGTON OAK/i, /Kitchen\s+3 m × 4 m/i, /Living room\s+4 m × 5 m/i, /Whole downstairs\s+50 m²/i]) assert.match(t, want); assert.doesNotMatch(t, /Bedroom|upstairs/i);
  if (OUT) await label.locator('#label').screenshot({path:path.join(OUT, '4-floor-label-downstairs.png')});
  await label.close();

  assert.deepEqual(errors, []);
  await browser.close(); await new Promise(r => app.server.close(r));
  console.log('PASS sales labels and roll end stock: product labels (upstairs rooms for carpet, downstairs for floors), a roll end goes on shop stock with a code, is found in stock search and New quote, is sold on a direct sale and comes off stock, counts in the stock value');
})().catch(e => { console.error(e); process.exit(1); });
