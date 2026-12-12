'use strict';
/* Receive a delivery, as the warehouse sees it on a phone.
   First, stock the shop is waiting on for customers: the warehouse sees what is still to come, taps the one that has
   arrived, says how many and which bay, and it is booked in against the job for real (through the server and the stand-in
   Shopify). The owner's start screen then shows what is still to come and what arrived, with the bay.
   Then shop stock: four numbered steps, a message that says exactly what is still needed, a clear "booked in" at the end.
   The shop stock search and save are stood in for here; the rules behind them have their own tests.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/receive-delivery-browser-check.js [folder for screenshots] */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const shots = process.argv[2] || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-goods-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const L = app.rules, day = n => L.addDays(L.todayISO(), n), ago = n => new Date(Date.now() - n * 86400000).toISOString(), V701 = 'gid://shopify/ProductVariant/701', V703 = 'gid://shopify/ProductVariant/703';
  app.ensureUser('Wes', '07700900008', 'warehouse'); app.store.setDoc(docPath('settings/main'), {bays:['W4-01', 'W4-02', 'W8-01', 'GOODS-IN']});
  app.store.setDoc(docPath('stocktake/main'), {status:'done', source:'shopify', doneAt:ago(0), startedAt:ago(0), applied:{}});
  const mk = (id, name, extra) => app.store.setDoc(docPath('jobs/' + id), Object.assign({id, v:1, ref:'M-' + id.toUpperCase(), source:'shop', status:'open', type:'Fitting', sizeCheck:'verified', fitter:'', date:'', slot:'', diary:false, shopifyClosed:false, total:600, fitterDue:150, pay:{}, notes:'', quote:[], drafts:{}, log:{}, createdAt:ago(9),
    customer:{name, phone:'07700 900555', email:'customer@example.test', address:'1 Sample Street', postcode:'G81 1XP'}, pre:{}, lines:{}, rooms:{r1:{n:1, name:'Lounge', len:3, wid:3.8, area:11.4, source:'shop', status:'verified', verBy:'Shop', verRole:'shop', verOn:L.todayISO()}}}, extra));
  mk('camp', 'Mrs Campbell', {date:day(6), lines:{l1:{n:1, variantId:V703, title:'Kensington Oak 8mm Laminate', sub:'', unit:'packs', qty:8, hold:'supplier', holdRef:'', state:'ordered', supplier:'Associated Weavers', due:day(3), deliveryId:'p1', price:200}}});
  mk('reid', 'Mr Reid', {lines:{l1:{n:1, variantId:V701, title:'Royale Oak 12mm Herringbone Laminate', sub:'', unit:'packs', qty:12, hold:'supplier', holdRef:'', state:'ordered', supplier:'Acme Floors', due:day(-2), deliveryId:'p2', price:240}}});
  const order = (id, supplier, ref, expected, jobId, name, variantId, title, qty) => app.store.setDoc(docPath('deliveries/' + id), {v:1, supplier, ref, expected, status:'open', at:ago(5), placedAt:ago(5), orderedDate:day(-5),
    lines:{a1:{n:1, variantId, title, sub:'', unit:'packs', qty, jobId, jobLine:'l1', jobRef:'M-' + jobId.toUpperCase(), jobName:name, kind:'reserved'}}});
  order('p1', 'Associated Weavers', 'PO-771', day(3), 'camp', 'Mrs Campbell', V703, 'Kensington Oak 8mm Laminate', 8); order('p2', 'Acme Floors', 'PO-640', day(-2), 'reid', 'Mr Reid', V701, 'Royale Oak 12mm Herringbone Laminate', 12);
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']}), errors = [], sent = [];
  const signIn = async (mobile, size) => { const ctx = await browser.newContext({viewport:size, deviceScaleFactor:shots ? 2 : 1}), page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/goods-in/search**', r => r.fulfill({json:{products:[{id:V703, title:'Kensington Oak 8mm Laminate', sku:'KO-8', unit:'packs', width:0, rollNumber:'', locations:[{id:'w4', name:'Warehouse 4'}, {id:'w8', name:'Warehouse 8'}]}]}}));
    await page.route('**/api/goods-in/receive', r => { sent.push(r.request().postDataJSON()); return r.fulfill({json:{state:'received'}}); });
    await page.route('**/api/operations-inbox/status', r => r.fulfill({json:{pending:0, enabled:true, accounts:[]}}));
    await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', mobile); await page.click('#b1'); await page.waitForSelector('#code:visible');
    await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2'); return page; };
  const seen = page => page.evaluate(() => [...document.querySelectorAll('a,header button')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()));
  const snap = async (page, name, sel) => { if (!shots) return; fs.mkdirSync(shots, {recursive:true}); await page.addStyleTag({content:'*{scroll-behavior:auto!important}'}); await page.waitForTimeout(250); if (sel) await page.locator(sel).screenshot({path:path.join(shots, name + '.png')}); else await page.screenshot({path:path.join(shots, name + '.png'), fullPage:false}); };
  const job = id => app.store.getDoc('jobs/' + id).data, said = page => page.locator('#message').innerText();

  /* ----- the warehouse sign-in lands straight on it, on a phone ----- */
  const page = await signIn('07700900008', {width:390, height:780});
  await page.getByRole('heading', {name:'Receive a delivery', exact:true}).waitFor(); await page.waitForFunction(() => document.body.dataset.role === 'warehouse');
  assert.deepEqual(await seen(page), ['Sign out'], 'no office links that a warehouse sign-in cannot open');

  /* ----- stock for customers' jobs: the late one first, with who it is for and how much is still to come ----- */
  await page.waitForSelector('.jobrow'); assert.equal(await page.locator('#jobsTitle').innerText(), 'For a customer’s job · 2 still to come');
  const rows = (await page.locator('.jobrow').allInnerTexts()).map(t => t.replace(/\s*\n\s*/g, ' | '));
  assert.match(rows[0], /^Royale Oak 12mm Herringbone Laminate \| Mr Reid · M-REID \| Acme Floors · PO-640 \| LATE, was due .+ \| 12 packs \| still to come$/); assert.match(rows[1], /^Kensington Oak 8mm Laminate \| Mrs Campbell · M-CAMP \| Associated Weavers · PO-771 \| Due .+ \| 8 packs \| still to come$/);
  assert.doesNotMatch(await page.locator('#forJobs').innerText(), /£|07700/, 'no prices or phone numbers in the warehouse');
  await snap(page, 'warehouse-1-list');
  await page.locator('.jobrow', {hasText:'Mrs Campbell'}).click(); assert.equal(await page.locator('#jobQty').inputValue(), '8', 'starts at what is still to come'); assert.match(await page.locator('#jobPickedFor').innerText(), /^For Mrs Campbell · M-CAMP · 8 packs still to come$/);
  await page.click('#jobCheck'); assert.equal(await said(page), 'Still needed: the bay it is in.');
  await page.fill('#jobQty', '9'); await page.selectOption('#jobBay', 'W4-02'); await page.click('#jobCheck'); assert.match(await said(page), /^Only 8 packs is still to come for this job/);
  /* five of the eight packs come on the first van */
  await page.fill('#jobQty', '5'); await page.click('#jobCheck'); assert.equal(await page.locator('#jobReview').innerText(), '5 packs of Kensington Oak 8mm Laminate\nFor Mrs Campbell · M-CAMP\nGoing in bay W4-02\n3 packs will still be outstanding.');
  await snap(page, 'warehouse-2-check');
  await page.click('#jobConfirm'); await page.waitForFunction(() => /^Booked in for/.test(document.querySelector('#message').textContent));
  assert.equal(await said(page), 'Booked in for Mrs Campbell (M-CAMP): 5 packs of Kensington Oak 8mm Laminate in W4-02.\n3 packs of this is still to come.');
  assert.deepEqual([job('camp').lines.l1.state, L.supplyOf(job('camp').lines.l1).bay, shop.state.held['gid://shopify/InventoryItem/703']], ['part', 'W4-02', 5]);
  { const tt = await page.locator('.jobrow', {hasText:'Mrs Campbell'}).allInnerTexts(); assert.ok(tt.some(x => /3 packs\s*still to come/.test(x)), 'the list now shows what is left: ' + JSON.stringify(tt)); }
  /* the rest arrives: the job has everything, and it comes off the list */
  await page.locator('.jobrow', {hasText:'Mrs Campbell'}).click(); assert.equal(await page.locator('#jobQty').inputValue(), '3'); await page.selectOption('#jobBay', 'W4-02'); await page.click('#jobCheck'); await page.click('#jobConfirm');
  await page.waitForFunction(() => /everything for this job/.test(document.querySelector('#message').textContent));
  assert.equal(await said(page), 'Booked in for Mrs Campbell (M-CAMP): 3 packs of Kensington Oak 8mm Laminate in W4-02.\nThat is everything for this job. The shop can see it is ready.');
  await snap(page, 'warehouse-3-done');
  const line = job('camp').lines.l1; assert.deepEqual([line.state, line.bay, line.hold, L.allAllocated(job('camp'))], ['allocated', 'W4-02', 'reserved', true]); assert.ok(job('camp').allInAt);
  assert.equal(shop.state.held['gid://shopify/InventoryItem/703'], 8, 'held for the job in Shopify'); assert.equal(shop.state.avail2, 50, 'and not put on general sale');
  assert.equal(require('../lib/fitter-details').details(job('camp'), L).items[0].bay, 'W4-02', 'the fitter’s sheet says where it is');
  assert.equal(await page.locator('#jobsTitle').innerText(), 'For a customer’s job · 1 still to come'); assert.equal(await page.locator('.jobrow').count(), 1);

  /* ----- shop stock, below: the four steps ----- */
  assert.match(await page.locator('#reference').innerText(), /If the label names a customer or a job, do not book it in here\. Use the list at the top/);
  assert.deepEqual(await page.locator('.step:not([hidden]) h2 .n').allTextContents(), ['★', '1', '2', '▣']);
  await page.fill('#supplier', 'Associated Weavers'); await page.fill('#search', 'oak'); await page.locator('#results button', {hasText:'Kensington Oak 8mm Laminate'}).click();
  assert.match(await page.locator('#entry').innerText(), /3\s*What arrived and where it is\s*Kensington Oak 8mm Laminate/);
  await page.click('#review'); assert.equal(await said(page), 'Still needed: the delivery note number, the line on the delivery note, the bay.'); assert.equal(await page.locator('#check').isHidden(), true);
  await page.fill('#referenceNumber', 'DN-48213'); await page.fill('#line', '1'); await page.fill('#quantity', '24'); await page.selectOption('#bay', 'W4-02'); await page.click('#review');
  assert.equal(await said(page), '', 'the warning goes once everything is filled in'); assert.match(await page.locator('#check').innerText(), /4\s*Check and confirm[\s\S]*Kensington Oak 8mm Laminate\s*24 packs\s*Warehouse 4 · W4-02\s*Delivery DN-48213 · line 1/);
  await page.click('#confirm'); await page.waitForFunction(() => /^Booked in:/.test(document.querySelector('#message').textContent));
  assert.equal(await said(page), 'Booked in: Kensington Oak 8mm Laminate, 24 packs in W4-02. Stock is updated. Next product on this delivery? Search for it in step 2.');
  assert.equal(sent.length, 1); assert.deepEqual([sent[0].supplier, sent[0].reference, sent[0].line, sent[0].quantity, sent[0].bay, sent[0].variantId], ['Associated Weavers', 'DN-48213', '1', 24, 'W4-02', V703]);
  assert.equal(await page.locator('#supplier').inputValue(), 'Associated Weavers', 'the delivery note stays filled in for the next product on it');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing runs off the side of a phone');
  await page.click('#signOut'); await page.waitForURL(/\/login/);

  /* ----- the owner's start screen: what is still to come, and what arrived and where it is ----- */
  const office = await signIn('07700900001', {width:1280, height:900}); await office.waitForSelector('#stockPanel');
  assert.match(await office.locator('#stockPanel h2').innerText(), /^stock for customers’ jobs$/i);
  const waiting = (await office.locator('#stockWaiting').innerText()).replace(/\s*\n\s*/g, ' | '), arrived = (await office.locator('#stockArrived').innerText()).replace(/\s*\n\s*/g, ' | ');
  assert.match(waiting, /^STILL TO COME · 1 \| Late \| Royale Oak 12mm Herringbone Laminate \| 12 packs still to come for Mr Reid, M-REID · Acme Floors · was due /i, waiting);
  assert.match(arrived, /^ARRIVED IN THE LAST WEEK · 2 \| Bay W4-02 \| Kensington Oak 8mm Laminate \| 3 packs for Mrs Campbell, M-CAMP · .+ \| Bay W4-02 \| Kensington Oak 8mm Laminate \| 5 packs for Mrs Campbell, M-CAMP/i, arrived);
  await office.locator('#stockPanel').scrollIntoViewIfNeeded(); await snap(office, 'start-screen-stock', '#stockPanel'); if (shots) await office.screenshot({path:path.join(shots, 'start-screen-full.png'), fullPage:true});
  await office.locator('#stockWaiting .dz-row').first().click(); await office.waitForFunction(() => /Mr Reid/.test(document.querySelector('#sheet')?.innerText || ''));
  await office.goto(base + '/goods-in'); await office.waitForFunction(() => document.body.dataset.role === 'owner');
  const links = await seen(office); assert.ok(links.includes('Back to deliveries') && links.some(x => /Add clearance roll or pallet/.test(x)) && !links.includes('Sign out'), 'office links: ' + links.join(' | '));
  assert.equal(await office.locator('.jobrow').count(), 1, 'the shop can book customer stock in from here too');
  await office.goto(base + '/goods-in-office'); await office.getByRole('heading', {name:'Office — purchase costs', exact:true}).waitFor(); assert.equal(await office.locator('#reference').isHidden(), true); assert.equal(await office.locator('#forJobs').isHidden(), true);
  assert.deepEqual(errors, [], 'no page errors');
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); console.log('RECEIVE DELIVERY BROWSER CHECK: ALL PASS');
})().catch(e => { console.error('FAILED:', e.stack || e.message); process.exit(1); });
