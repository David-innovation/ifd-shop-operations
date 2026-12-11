'use strict';
/* A change of product after the customer has said yes, on the shop's real screens with the stand-in Shopify.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/change-product-browser-check.js
   Made-up customers only. Each job is priced and accepted through the screens first, so the change starts from a real accepted job. */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.env.SHOTS || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-chg-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:900}}), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const V701 = 'gid://shopify/ProductVariant/701', V703 = 'gid://shopify/ProductVariant/703', UND = 'gid://shopify/ProductVariant/9101';
  const get = id => app.store.getDoc('jobs/' + id).data, L = app.rules, live = j => L.linesOf(j);
  const draftOf = name => Object.values(shop.state.docs).find(d => d.name === name);
  const shot = async name => { if (OUT) await page.screenshot({path:path.join(OUT, name + '.png'), fullPage:false}); };
  let signedIn = false;
  /* a measured laminate job, priced and accepted on the screens: 12 packs reserved on a Shopify draft with the underlay */
  async function accepted(id){
    const job = {id, v:1, noPrep:true /* the floor is already prepared, so the swap stays like for like: herringbone now carries preparation as standard */, ref:'ZZ-' + id, source:'catalogue', status:'open', type:'Fitting', sizeCheck:'verified', customer:{name:'ZZ TEST ' + id, phone:'07700900555', address:'1 Test Street', postcode:'G81 1XP'},
      brief:{choices:[{k:'c', title:'Royale Oak 12mm Herringbone Laminate', unit:'packs', variantId:V701}]}, rooms:{}, lines:{}, quotes:{}, pre:{}};
    [[4, 3], [4, 2]].forEach((v, i) => job.rooms['r' + i] = {n:i + 1, name:'Room ' + (i + 1), len:v[0], wid:v[1], area:v[0] * v[1], want:'c', status:'verified', source:'estimator', verBy:'Test', spec:{floor:'flooring', underlay:true, beading:true}});
    app.store.setDoc(docPath('jobs/' + id), job);
    if (!signedIn){ await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible'); await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2'); signedIn = true; }
    else await page.reload();
    await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
    await open(id);
    await page.locator('#sheet').getByRole('button', {name:'Price it', exact:true}).click();
    await page.waitForFunction(() => document.querySelector('#qcat0')?.textContent.includes('packs'));
    await page.selectOption('select[id^=qundf]', UND);
    await page.fill('#quoteBy', 'David Test'); await page.getByRole('button', {name:'Save the quote', exact:true}).click(); await page.waitForSelector('#msgBody');
    await page.locator('#modal').getByRole('button', {name:'Done', exact:true}).click(); await page.locator('#sheet').getByRole('button', {name:'Customer said yes', exact:true}).click();
    await page.waitForFunction(() => /packs available/.test(document.querySelector('#accSt0')?.textContent));
    await page.locator('#accType').getByRole('button', {name:'Fitting', exact:true}).click(); await page.selectOption('#accFitter', 'Tess');
    await page.locator('#modal').getByRole('button', {name:'Later', exact:true}).click(); await page.locator('#modal .dstrip button:enabled').first().click(); await page.fill('#accBy', 'David Test');
    await page.getByRole('button', {name:'Save: the customer said yes', exact:true}).click();
    await page.waitForSelector('#saleBooked', {timeout:15000}).catch(async () => { throw Error(await page.locator('#modal').innerText()); });
    await page.locator('#modal').getByRole('button', {name:'Done', exact:true}).click(); await page.waitForFunction(() => document.querySelector('#modal').hidden);
    const j = get(id); assert.equal(j.total, 911.96); assert.equal(j.fitterDue, 440); assert.equal(live(j).find(l => l.variantId === V701).hold, 'draft');
    return j;
  }
  async function open(id){ await page.evaluate(()=>{location.hash='#jobs';}); await page.locator('#view .row').filter({hasText:'ZZ TEST ' + id}).first().click(); await page.waitForSelector('#sheet:not([hidden])'); }
  async function startChange(search){
    await page.locator('#chgOpen').click(); await page.waitForSelector('#chgFind');
    await page.fill('#chgFind', search); await page.press('#chgFind', 'Enter');
    await page.locator('#chgTo .results button.pick').first().click();
  }
  const text = sel => page.locator(sel).innerText();
  try {
    app.store.setDoc(docPath('settings/main'), {fitters:['Tess'], bays:['W4-01']});

    /* ---- 1. reserved but not picked: the difference only, no handling fee, and the Shopify draft is replaced ---- */
    let j = await accepted('swap');
    const goods1 = Object.keys(j.lines).find(k => j.lines[k].variantId === V701), acc0 = shop.state.acc[UND];
    assert.equal(acc0, 240);                                                             // two underlay rolls held by draft #D1
    await startChange('kensington');
    await page.waitForSelector('#chgMoney');
    assert.match(await text('#chgWhich'), /Royale Oak 12mm Herringbone Laminate[\s\S]*12 packs[\s\S]*Reserved in Shopify, not picked yet/);
    const money = await text('#chgMoney');
    assert.match(money, /Flooring\s*£242\.16 to £275\.00/); assert.match(money, /Fitting\s*£440\.00 to £200\.00/);
    assert.match(await text('#chgFeeWhy'), /No handling fee/); assert.doesNotMatch(money, /Handling fee,/);
    assert.equal(await text('#chgTotal'), '£704.80'); assert.match(money, /was £911\.96/);
    assert.match(await text('#chgFitter'), /£440\.00 to £200\.00/); assert.match(await text('#chgBalance'), /Still to pay the shop after the change: £504\.80/);
    assert.match(await text('#chgStockCard'), /11 packs of Kensington Oak 8mm Laminate for Room 1, Room 2/); assert.match(await text('#chgStockText'), /50 packs free in Shopify/);
    assert.equal(await page.locator('#chgStock').getAttribute('class'), 'on');           // in stock, so it defaults to our stock
    assert.match(await text('#chgOldCard'), /12 packs of Royale Oak 12mm Herringbone Laminate: reserved but not picked/);
    await shot('1-change-product');
    await page.fill('#chgBy', ''); await page.locator('#chgSave').click();
    assert.match(await text('#chgForm'), /Type your name/); assert.equal(get('swap').total, 911.96);
    await page.fill('#chgBy', 'Sam'); await page.locator('#chgSave').click();
    await page.waitForFunction(() => document.querySelector('#modal').hidden, null, {timeout:15000}).catch(async () => { throw Error(await page.locator('#modal').innerText()); });
    j = get('swap');
    assert.equal(j.total, 704.8); assert.equal(j.fitterDue, 200); assert.equal(L.balanceOf(j), 504.8);
    assert.equal(j.lines[goods1].gone, true); assert.equal(live(j).some(l => l.variantId === V701), false);
    const nw = live(j).find(l => l.variantId === V703); assert.deepEqual([nw.qty, nw.hold, nw.holdRef, nw.state], [11, 'draft', '#D2', 'todo']);
    assert.equal(live(j).find(l => l.variantId === UND).holdRef, '#D2');
    assert.deepEqual([j.drafts['9001'].replaced, j.drafts['9001'].deleted, j.drafts['9002'].name], [true, true, '#D2']);
    assert.equal(draftOf('#D1').deleted, true);                                          // the old reservation is released in Shopify
    const d2 = draftOf('#D2'); assert.equal(d2.status, 'OPEN'); assert.equal(d2.total, 504.8);          // the shop's part only: fitting is paid to the fitter
    assert.equal(d2.input.lineItems.find(i => i.variantId === V703).quantity, 11); assert.equal(d2.input.lineItems.find(i => i.variantId === UND).quantity, 2);
    assert.equal(d2.input.lineItems.some(i => i.variantId === V701), false); assert.equal(d2.input.lineItems.find(i => i.title === 'Flooring').originalUnitPriceWithCurrency.amount, '275.00');
    assert.equal(d2.input.lineItems.some(i => /fitting$/i.test(i.title || '')), false); assert.ok(d2.input.reserveInventoryUntil);
    assert.equal(shop.state.acc[UND], acc0);                                             // the underlay is held once, not twice
    assert.equal(L.quoteOf(j).total, 704.8); assert.equal(j.accepted.q, L.quoteOf(j).k); assert.equal(j.brief.choices[0].title, 'Kensington Oak 8mm Laminate');
    assert.doesNotMatch(L.canConfirmDiary(j, {}, {}).why.join(' '), /packs required|changed after acceptance/);
    await page.waitForFunction(() => /Kensington Oak 8mm Laminate/.test(document.querySelector('#sheet').innerText));
    const sheet = await text('#sheet');
    assert.match(sheet, /To pay the shop\s*£504\.80/); assert.doesNotMatch(sheet, /Delete the old draft/);
    assert.match(sheet, /Product changed by Sam: Royale Oak 12mm Herringbone Laminate to Kensington Oak 8mm Laminate/);
    await shot('2-after-change');
    console.log('PASS 1: reserved floor swapped, difference worked out, no fee, Shopify draft replaced and old stock released');

    /* ---- 2. not like for like: engineered wood brings adhesive and preparation, so it is refused and nothing changes ---- */
    await startChange('harbour');
    await page.waitForSelector('#chgProblems');
    assert.match(await text('#chgProblems'), /not a like for like swap/);
    await page.fill('#chgBy', 'Sam'); await page.locator('#chgSave').click();
    assert.match(await text('#chgForm'), /not a like for like swap/); assert.equal(get('swap').total, 704.8); assert.equal(shop.state.drafts, 2);
    await page.locator('#modal').getByRole('button', {name:'Cancel', exact:true}).click();
    console.log('PASS 2: a change of floor type is refused with the reason, and nothing is touched');

    /* ---- 3. already picked into a bay: the 20% handling fee, the new floor ordered in, a to-do for the warehouse ---- */
    j = await accepted('picked');
    const goods3 = Object.keys(j.lines).find(k => j.lines[k].variantId === V701);
    app.store.updateDoc(docPath('jobs/picked'), {lines:{[goods3]:{state:'allocated', bay:'W4-01', picked:true, checked:true, pickedBy:'Sam'}}, diary:false});
    await page.reload(); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live'); await open('picked');
    await startChange('kensington'); await page.waitForSelector('#chgMoney');
    assert.match(await text('#chgWhich'), /Picked into bay W4-01/);
    assert.match(await text('#chgMoney'), /Handling fee, 20% of £242\.16\s*£48\.43/); assert.match(await text('#chgFeeWhy'), /already picked/);
    assert.equal(await text('#chgTotal'), '£753.23'); assert.match(await text('#chgOldCard'), /already picked into bay W4-01/);
    await shot('3-handling-fee');
    await page.locator('#chgOrder').click(); await page.fill('#chgBy', 'Sam'); await page.locator('#chgSave').click();
    await page.waitForFunction(() => document.querySelector('#modal').hidden, null, {timeout:15000}).catch(async () => { throw Error(await page.locator('#modal').innerText()); });
    j = get('picked');
    assert.equal(j.total, 753.23); assert.equal(L.balanceOf(j), 553.23);
    assert.equal(live(j).find(l => /Handling fee/.test(l.title)).price, 48.43);
    const ord = live(j).find(l => l.variantId === V703); assert.deepEqual([ord.hold, ord.state, ord.qty], ['supplier', 'todo', 11]);
    const d4 = draftOf('#D4'); assert.equal(draftOf('#D3').deleted, true); assert.equal(d4.total, 553.23);
    assert.equal(d4.input.lineItems.some(i => i.variantId === V703), false);            // ordered in: nothing of it is reserved
    assert.equal(d4.input.lineItems.find(i => /Handling fee/.test(i.title || '')).originalUnitPriceWithCurrency.amount, '48.43');
    const tasks = app.store.list('tasks').map(t => t.data.text);
    assert.equal(tasks.filter(t => /Product changed on ZZ-picked: put 12 packs of Royale Oak 12mm Herringbone Laminate back into stock from bay W4-01/.test(t)).length, 1);
    console.log('PASS 3: picked floor swapped with the 20% handling fee, new floor sent to To order, warehouse to-do added');

    /* ---- 4. already ordered from a supplier: the fee, the supplier order unhooked from the job, and a failed delete is put right from the job ---- */
    j = await accepted('ordered');
    const goods4 = Object.keys(j.lines).find(k => j.lines[k].variantId === V701);
    app.store.updateDoc(docPath('jobs/ordered'), {lines:{[goods4]:{hold:'supplier', holdRef:'', state:'ordered', supplier:'Acme Floors', due:'2026-12-22', deliveryId:'p1'}}});
    app.store.setDoc(docPath('deliveries/p1'), {v:1, supplier:'Acme Floors', ref:'PO-1', expected:'2026-12-22', status:'open', at:'2026-12-10T10:00:00Z', placedAt:'2026-12-10T10:05:00Z', orderedDate:'2026-12-10',
      lines:{a1:{n:1, variantId:V701, title:'Royale Oak 12mm Herringbone Laminate', sub:'', unit:'packs', qty:12, jobId:'ordered', jobLine:goods4, jobRef:'ZZ-ordered', jobName:'ZZ TEST ordered', kind:'reserved'}}});
    await page.reload(); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live'); await open('ordered');
    await startChange('kensington'); await page.waitForSelector('#chgMoney');
    assert.match(await text('#chgWhich'), /Ordered from Acme Floors/); assert.match(await text('#chgFeeWhy'), /already ordered/); assert.equal(await text('#chgTotal'), '£753.23');
    shop.state.failDelete = true;                                                        // Shopify refuses to delete the old draft this once
    await page.fill('#chgBy', 'Sam'); await page.locator('#chgSave').click();
    await page.waitForFunction(() => document.querySelector('#modal').hidden, null, {timeout:15000}).catch(async () => { throw Error(await page.locator('#modal').innerText()); });
    j = get('ordered');
    assert.equal(j.total, 753.23); assert.equal(live(j).find(l => l.variantId === V703).hold, 'draft');
    assert.deepEqual([j.drafts['9005'].replaced, !!j.drafts['9005'].deleted], [true, false]); assert.equal(draftOf('#D5').deleted, undefined);
    const dl = app.store.getDoc('deliveries/p1').data.lines.a1;
    assert.deepEqual([dl.jobId, dl.jobLine, dl.kind, dl.wasFor.jobRef], ['', '', 'available', 'ZZ-ordered']);     // it can no longer be booked in against this job
    assert.equal(app.store.list('tasks').map(t => t.data.text).filter(t => /ZZ-ordered: 12 packs of Royale Oak 12mm Herringbone Laminate from Acme Floors is no longer needed/.test(t)).length, 1);
    await page.waitForSelector('#chgOldDraft'); assert.match(await text('#chgOldDraft'), /Shopify draft #D5 was replaced by #D6[\s\S]*still held/);
    await shot('4-old-draft-left');
    await page.locator('#chgOldDraft').getByRole('button', {name:'Delete the old draft', exact:true}).click();
    await page.waitForFunction(() => !document.querySelector('#chgOldDraft'), null, {timeout:10000});
    assert.equal(get('ordered').drafts['9005'].deleted, true); assert.equal(draftOf('#D5').deleted, true);
    console.log('PASS 4: ordered floor swapped with the fee, supplier order unhooked, and a failed delete of the old draft put right from the job');

    /* ---- 5. the server refuses when the figures have moved, and the new draft is taken back out ---- */
    j = await accepted('moved');
    const goods5 = Object.keys(j.lines).find(k => j.lines[k].variantId === V701);
    await startChange('kensington'); await page.waitForSelector('#chgMoney');
    assert.match(await text('#chgFeeWhy'), /No handling fee/);
    app.store.updateDoc(docPath('jobs/moved'), {lines:{[goods5]:{state:'allocated', bay:'W4-01', picked:true}}});      // the warehouse picks it while the screen is open
    const before = shop.state.drafts;
    await page.fill('#chgBy', 'Sam'); await page.locator('#chgSave').click();
    await page.waitForFunction(() => /Nothing was changed/.test(document.querySelector('#chgForm')?.innerText || ''), null, {timeout:15000});
    assert.match(await text('#chgForm'), /changed since these figures were worked out/);
    j = get('moved'); assert.equal(j.total, 911.96); assert.equal(live(j).some(l => l.variantId === V701), true); assert.equal(j.amendments, undefined);
    assert.equal(shop.state.drafts, before + 1); assert.equal(Object.values(shop.state.docs).at(-1).deleted, true);     // made, then removed again
    assert.equal(draftOf('#D7').deleted, undefined);                                     // the job's own draft is untouched
    console.log('PASS 5: stale figures refused by the server, the new draft removed, the job left exactly as it was');

    /* ---- 6. the fee is the owner's to set, in the price list ---- */
    await page.reload(); await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
    await page.getByRole('button', {name:'More', exact:true}).first().click(); await page.getByRole('button', {name:'Setup', exact:true}).first().click(); await page.waitForSelector('#pl-handlingFee');
    assert.equal(await page.locator('#pl-handlingFee').inputValue(), '20');
    await page.fill('#pl-handlingFee', '15'); await page.getByRole('button', {name:'Save the price list', exact:true}).click();
    await page.waitForFunction(() => /saved/i.test(document.querySelector('#toast')?.textContent || ''), null, {timeout:8000});
    assert.equal(L.priceList(app.store.getDoc('settings/main').data.prices).handlingFee, 15);
    j = get('moved');                                                                    // picked by now, so the fee applies, at the owner's new rate
    assert.equal(L.amendPlan(Object.assign({}, j, {id:'moved'}), 'c', {title:'Kensington Oak 8mm Laminate', variantId:V703, unit:'packs', type:'laminate flooring'}, {c:{pack:20.18, cov:1.836, type:'laminate flooring'}}, {pack:25, cov:2, type:'laminate flooring'}, app.store.getDoc('settings/main').data.prices).fee.amount, 36.32);
    console.log('PASS 6: the handling fee percentage is in the owner’s price list and is used by the sums');

    assert.equal(errors.length, 0, errors.join(';'));
    console.log('ALL PASS');
  } finally { await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true}); }
})().catch(e => { console.error(e); process.exitCode = 1; });
