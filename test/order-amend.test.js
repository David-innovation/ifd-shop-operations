'use strict';
/* A change of product after the customer has said yes: the difference in price, the handling fee, and what is saved.
   The job is a real one taken from the screens (a made-up customer): two rooms of herringbone laminate, 12 packs
   reserved on Shopify draft #D1, an underlay on the same draft, fitting paid to the fitter. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { create } = require('../server'), { docPath } = require('../lib/store');
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'accepted-laminate-job.json'), 'utf8'));
const OLD = {pack:20.18, cov:1.836, ppm:0, type:'laminate flooring', title:'Royale Oak 12mm Herringbone Laminate'};
const NEW = {pack:25, cov:2, ppm:0, type:'laminate flooring', title:'Kensington Oak 8mm Laminate'};
const TO = {title:'Kensington Oak 8mm Laminate', variantId:'gid://shopify/ProductVariant/703', unit:'packs', type:'laminate flooring'};
const WOOD = {pack:82.54, cov:1.2, ppm:68.78, type:'Real Wood Flooring', title:'Harbour Engineered Herringbone'};
const owner = {id:'o1', name:'David', role:'owner'}, shop = {id:'s1', name:'Shop', role:'shop'}, fitter = {id:'f1', name:'Fitter', role:'fitter'};
const clone = o => JSON.parse(JSON.stringify(o));
function boot(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-amend-')), app = create({env:{DATA_DIR:dir, SESSION_PEPPER:'test'}, log:() => {}, pollMs:3600000});
  const put = (id, change) => { const j = clone(FIX); j.id = id; if (change) change(j); app.store.setDoc(docPath('jobs/' + id), j); return j; };
  const get = id => Object.assign({}, app.store.getDoc('jobs/' + id).data, {id:id});
  return {app, L:app.rules, put, get, close(){ app.close(); fs.rmSync(dir, {recursive:true, force:true}); }};
}
const goodsLine = j => Object.keys(j.lines).find(k => j.lines[k].unit === 'packs');
const body = (id, p, extra) => Object.assign({jobId:id, key:'amend-test-1', choice:'c', to:TO, goods:{c:OLD}, goodsTo:NEW, expect:{total2:p.total2, fee:p.fee.amount, packs:p.group.packs},
  source:'stock', draft:{id:'gid://shopify/DraftOrder/9002', name:'#D2'}, oldDraft:'9001', byName:'Sam'}, extra || {});

test('the difference is worked out from the two products, and fitting moves with the kind of floor', () => {
  const s = boot(); try {
    const j = s.put('a'), p = s.L.amendPlan(j, 'c', TO, {c:OLD}, NEW, {});
    assert.equal(p.ready, true, p.problems.join(' '));
    assert.equal(p.group.packs, 11);                                                   // 20 m² + 10% = 22 m², in packs of 2 m²
    assert.deepEqual(clone(p.rows.map(r => [r.label, r.was, r.now])), [['Flooring', 242.16, 275], ['Fitting', 440, 200]]);
    assert.equal(p.diff, -207.16);                                                     // floor up £32.84, straight laminate fitting down £240
    assert.equal(p.fee.amount, 0); assert.equal(p.fee.applies, false);                 // only reserved: nothing picked or ordered
    assert.equal(p.total2, 704.8); assert.equal(p.fitterDue2, 200);
    assert.equal(p.balance2, 504.8);                                                   // what the shop is owed: its own part only
    assert.equal(p.lines2.find(l => l.key === 'underlay').price, 119.8);               // untouched lines stay as agreed
    assert.deepEqual(clone(p.gone.map(l => l.title)), ['Royale Oak 12mm Herringbone Laminate']);
  } finally { s.close(); }
});

test('a handling fee of 20% of the old floor is due once it is picked or ordered, and not before', () => {
  const s = boot(); try {
    const picked = s.put('a', j => { const k = goodsLine(j); Object.assign(j.lines[k], {state:'allocated', bay:'W4-01', picked:true}); });
    let p = s.L.amendPlan(picked, 'c', TO, {c:OLD}, NEW, {});
    assert.deepEqual(clone(p.fee), {applies:true, pct:20, base:242.16, amount:48.43, why:['picked']});
    assert.equal(p.total2, 753.23);
    const ordered = j => { const k = goodsLine(j); Object.assign(j.lines[k], {hold:'supplier', holdRef:'', state:'ordered', supplier:'Acme', due:'2026-12-20', deliveryId:'p1'}); };
    p = s.L.amendPlan(s.put('b', ordered), 'c', TO, {c:OLD}, NEW, {}, {p1:true});
    assert.deepEqual(clone(p.fee.why), ['ordered']); assert.equal(p.fee.amount, 48.43);
    p = s.L.amendPlan(s.put('c', ordered), 'c', TO, {c:OLD}, NEW, {}, {p1:false});      // on a supplier order nobody has sent yet
    assert.equal(p.fee.amount, 0);
    p = s.L.amendPlan(s.put('d', j => { const k = goodsLine(j); Object.assign(j.lines[k], {hold:'supplier', holdRef:'', state:'todo'}); }), 'c', TO, {c:OLD}, NEW, {});
    assert.equal(p.fee.amount, 0);                                                     // still to be ordered
    p = s.L.amendPlan(picked, 'c', TO, {c:OLD}, NEW, {handlingFee:0});                 // the owner can switch the fee off in the price list
    assert.equal(p.fee.amount, 0); assert.equal(p.total2, 704.8);
    p = s.L.amendPlan(picked, 'c', TO, {c:OLD}, NEW, {handlingFee:25});
    assert.equal(p.fee.amount, 60.54);
  } finally { s.close(); }
});

test('a discount on the agreed quote carries on to the new floor, and never to the fitter', () => {
  const s = boot(); try {
    const j = s.put('a', j => { const q = Object.values(j.quotes)[0]; q.discount = {pct:10, amount:24.22}; const f = q.lines.find(l => l.key === 'flooring'); f.full = 242.16; f.price = 217.94; q.total = 887.74; j.total = 887.74; j.accepted.total = 887.74; });
    const p = s.L.amendPlan(j, 'c', TO, {c:OLD}, NEW, {});
    assert.equal(p.ready, true, p.problems.join(' '));
    const f = p.lines2.find(l => l.key === 'flooring'); assert.equal(f.full, 275); assert.equal(f.price, 247.5);
    assert.equal(p.lines2.find(l => l.key === 'fitting').price, 200);
    assert.equal(p.total2, 677.3);                                                     // 887.74 + (247.50 - 217.94) - 240
  } finally { s.close(); }
});

test('it stops when the swap is not like for like, or the old goods cannot simply go back', () => {
  const s = boot(); try {
    const j = s.put('a');
    let p = s.L.amendPlan(j, 'c', {title:'Harbour Engineered Herringbone', variantId:'gid://shopify/ProductVariant/702', unit:'packs', type:'Real Wood Flooring'}, {c:OLD}, WOOD, {});
    assert.equal(p.ready, false); assert.match(p.problems.join(' '), /not a like for like swap/);       // engineered wood brings adhesive and preparation
    p = s.L.amendPlan(j, 'c', {title:'Royale Oak again', variantId:'gid://shopify/ProductVariant/701', unit:'packs'}, {c:OLD}, OLD, {});
    assert.match(p.problems.join(' '), /already on the job/);
    p = s.L.amendPlan(j, 'c', {title:'Silver twist carpet', variantId:'gid://shopify/ProductVariant/801', unit:'m'}, {c:OLD}, {ppm:10}, {});
    assert.match(p.problems.join(' '), /boxed floor/);
    p = s.L.amendPlan(j, 'c', TO, {c:OLD}, {pack:0, cov:0, title:'No price'}, {});
    assert.match(p.problems.join(' '), /no price or pack size/);
    p = s.L.amendPlan(s.put('b', j => { const k = goodsLine(j); Object.assign(j.lines[k], {hold:'reserved', state:'allocated', bay:'W4-01', rx:{r1:{qty:12, put:true, bay:'W4-01'}}}); }), 'c', TO, {c:OLD}, NEW, {});
    assert.match(p.problems.join(' '), /already arrived/);
    p = s.L.amendPlan(s.put('c', j => { delete j.accepted; }), 'c', TO, {c:OLD}, NEW, {});
    assert.match(p.problems.join(' '), /has not said yes/);
    p = s.L.amendPlan(s.put('d', j => { j.status = 'done'; }), 'c', TO, {c:OLD}, NEW, {});
    assert.match(p.problems.join(' '), /not open/);
    p = s.L.amendPlan(s.put('f', j => { j.invoice = {number:'IFD-2026-000123'}; }), 'c', TO, {c:OLD}, NEW, {});
    assert.match(p.problems.join(' '), /VAT invoice IFD-2026-000123 has already been issued/); assert.match(s.L.amendable(s.get('f'))[0].why, /credit note/);
    const carpet = s.put('e', j => { j.brief.choices[0].unit = 'm'; Object.values(j.rooms).forEach(r => { r.spec.floor = 'carpet'; }); });
    assert.match(s.L.amendPlan(carpet, 'c', TO, {c:OLD}, NEW, {}).problems.join(' '), /cutting plan/);
    assert.match(s.L.amendable(carpet)[0].why, /cutting plan/); assert.equal(s.L.amendable(j)[0].why, '');
    assert.equal(s.L.amendPlan(j, 'c', null, {c:OLD}, null, {}).ready, false);         // nothing picked yet: not ready, and no complaint
    assert.deepEqual(clone(s.L.amendPlan(j, 'c', null, {c:OLD}, null, {}).problems), []);
  } finally { s.close(); }
});

test('saving the change: the old item comes off, the new one goes on, and the job stays consistent', async () => {
  const s = boot(); try {
    const j = s.put('a', j => { j.diary = true; j.diaryAuto = false; j.pay = {p1:{at:'2026-12-11T09:00:00Z', amount:471.96, method:'Card machine', kind:'payment', byName:'Sam'}}; });
    const before = s.L.bookingSnap(j), p = s.L.amendPlan(j, 'c', TO, {c:OLD}, NEW, {});
    await assert.rejects(s.app.commands.run('order.amend', body('a', p), fitter), e => e.status === 403);
    await assert.rejects(s.app.commands.run('order.amend', body('a', p, {byName:''}), shop), e => e.status === 400);
    await assert.rejects(s.app.commands.run('order.amend', body('a', p, {expect:{total2:1, fee:0, packs:11}}), shop), e => e.status === 409 && /changed since/.test(e.message));
    await assert.rejects(s.app.commands.run('order.amend', body('a', p, {draft:null}), shop), e => e.status === 409 && /not been reserved/.test(e.message));
    await assert.rejects(s.app.commands.run('order.amend', body('a', p, {oldDraft:''}), shop), e => e.status === 409 && /was not named/.test(e.message));
    assert.equal(s.get('a').total, 911.96);                                             // every refusal left the job alone
    const r = await s.app.commands.run('order.amend', body('a', p), shop);
    assert.equal(r.ok, true); assert.equal(r.total, 704.8); assert.equal(r.balance, 32.84); assert.equal(r.amendment.fee.amount, 0);
    const a = s.get('a'), lines = s.L.linesOf(a), q = s.L.quoteOf(a);
    assert.equal(a.total, 704.8); assert.equal(a.fitterDue, 200); assert.equal(s.L.balanceOf(a), 32.84);
    assert.equal(lines.some(l => l.variantId === 'gid://shopify/ProductVariant/701'), false);
    assert.equal(a.lines[goodsLine(j)].gone, true);                                    // kept on the record, just no longer on the job
    const nw = lines.find(l => l.variantId === 'gid://shopify/ProductVariant/703');
    assert.deepEqual([nw.qty, nw.unit, nw.cov, nw.hold, nw.holdRef, nw.state, nw.picked, nw.rooms], [11, 'packs', 2, 'draft', '#D2', 'todo', false, 'Room 1, Room 2']);
    assert.equal(lines.find(l => l.title === 'Flooring').price, 275); assert.equal(lines.find(l => l.title === 'Fitting').price, 200);
    assert.equal(lines.find(l => /Underlay/.test(l.title)).holdRef, '#D2');             // what stayed is held by the new draft
    assert.equal(lines.some(l => /Handling fee/.test(l.title)), false);
    assert.equal(a.brief.choices[0].title, 'Kensington Oak 8mm Laminate'); assert.equal(a.brief.choices[0].k, 'c');
    assert.equal(a.accepted.q, q.k); assert.equal(q.total, 704.8); assert.equal(q.n, 2); assert.equal(q.amends, j.accepted.q);
    assert.equal(a.accepted.packs.groups[0].packs, 11); assert.doesNotMatch(s.L.canConfirmDiary(a, {}, {}).why.join(' '), /packs required|changed after acceptance/);
    assert.deepEqual([a.drafts['9001'].replaced, a.drafts['9001'].replacedBy, a.drafts['9002'].name], [true, '#D2', '#D2']);
    assert.equal(a.diary, false); assert.equal(a.diaryAuto, true); assert.equal(a.date, j.date); assert.equal(a.fitter, j.fitter);   // out of the diary, day still pencilled
    assert.notEqual(s.L.bookingRev(s.L.bookingSnap(a)), s.L.bookingRev(before));        // so the customer is due the new details
    assert.match(Object.values(a.log).map(x => x.text).join(' '), /Product changed by Sam: Royale Oak 12mm Herringbone Laminate to Kensington Oak 8mm Laminate/);
    const again = await s.app.commands.run('order.amend', body('a', p), shop);         // the same request twice is one change
    assert.equal(again.duplicate, true); assert.equal(s.get('a').total, 704.8); assert.equal(Object.keys(s.get('a').amendments).length, 1);
  } finally { s.close(); }
});

test('saving with a handling fee: picked stock, and a floor that has to be ordered in', async () => {
  const s = boot(); try {
    const j = s.put('a', j => { const k = goodsLine(j); Object.assign(j.lines[k], {state:'allocated', bay:'W4-01', picked:true, checked:true}); });
    const p = s.L.amendPlan(j, 'c', TO, {c:OLD}, NEW, {});
    const r = await s.app.commands.run('order.amend', body('a', p, {source:'supplier'}), owner);
    const a = s.get('a'), lines = s.L.linesOf(a), fee = lines.find(l => /Handling fee/.test(l.title)), nw = lines.find(l => l.variantId === 'gid://shopify/ProductVariant/703');
    assert.equal(r.amendment.fee.amount, 48.43); assert.equal(fee.price, 48.43); assert.equal(fee.hold, 'none');
    assert.equal(a.total, 753.23); assert.equal(s.L.balanceOf(a), 553.23);
    const q = s.L.quoteOf(a); assert.equal(q.total, 753.23); assert.equal(a.accepted.total, 753.23);              // the agreed quote carries the fee, so quote and job agree
    assert.equal(q.lines.find(l => /Handling fee/.test(l.label)).price, 48.43); assert.equal(s.L.quoteParts(q).fitTotal, 200);
    assert.deepEqual([nw.hold, nw.state, nw.holdRef], ['supplier', 'todo', '']);         // goes to To order
    assert.deepEqual(clone(r.amendment.gone.map(g => [g.bay, g.picked, g.why])), [['W4-01', true, 'picked']]);
    assert.match(Object.values(a.log).map(x => x.text).join(' '), /Handling fee of £48\.43 \(20% of £242\.16\) because the old product was already picked/);
  } finally { s.close(); }
});

test('an order that has gone to the supplier counts as ordered; one nobody has sent does not', async () => {
  const s = boot(); try {
    const ordered = j => { const k = goodsLine(j); Object.assign(j.lines[k], {hold:'supplier', holdRef:'', state:'ordered', supplier:'Acme', due:'2026-12-20', deliveryId:'p1'}); };
    s.app.store.setDoc(docPath('deliveries/p1'), {v:1, supplier:'Acme', status:'open', lines:{a1:{n:1, title:'Royale Oak', qty:12, unit:'packs', jobId:'a', jobLine:'x', kind:'reserved'}}});
    const j = s.put('a', ordered);
    assert.deepEqual((await s.app.commands.run('order.amend.check', {jobId:'a', choice:'c'}, shop)).placed, {p1:false});
    s.app.store.updateDoc(docPath('deliveries/p1'), {placedAt:'2026-12-10T10:00:00Z'});
    const c = await s.app.commands.run('order.amend.check', {jobId:'a', choice:'c'}, shop);
    assert.deepEqual(c.placed, {p1:true});
    const p = s.L.amendPlan(j, 'c', TO, {c:OLD}, NEW, {}, c.placed);
    assert.equal(p.fee.amount, 48.43);
    const r = await s.app.commands.run('order.amend', body('a', p), shop);               // the old draft still holds the underlay, so it is replaced
    assert.equal(r.amendment.fee.amount, 48.43); assert.equal(r.amendment.gone[0].deliveryId, 'p1'); assert.equal(s.get('a').total, 753.23);
  } finally { s.close(); }
});

test('a second change of mind works from the job as the first change left it', async () => {
  const s = boot(); try {
    const j = s.put('a'), p = s.L.amendPlan(j, 'c', TO, {c:OLD}, NEW, {});
    await s.app.commands.run('order.amend', body('a', p), shop);
    let a = s.get('a'); const k703 = Object.keys(a.lines).find(k => a.lines[k].variantId === 'gid://shopify/ProductVariant/703');
    s.app.store.updateDoc(docPath('jobs/a'), {lines:{[k703]:{state:'allocated', bay:'W4-01', picked:true, checked:true}}});      // the new floor gets picked, then they want the first one back
    a = s.get('a');
    const back = {title:'Royale Oak 12mm Herringbone Laminate', variantId:'gid://shopify/ProductVariant/701', unit:'packs', type:'laminate flooring'};
    const p2 = s.L.amendPlan(a, 'c', back, {c:NEW}, OLD, {});
    assert.equal(p2.ready, true, p2.problems.join(' '));
    assert.deepEqual(clone(p2.rows.map(r => [r.label, r.was, r.now])), [['Flooring', 275, 242.16], ['Fitting', 200, 440]]);
    assert.equal(p2.fee.amount, 55); assert.equal(p2.total2, 966.96);                    // 911.96 back again, plus 20% of the £275 floor that had been picked
    const r = await s.app.commands.run('order.amend', Object.assign(body('a', p2), {key:'amend-test-2', to:back, goods:{c:NEW}, goodsTo:OLD, oldDraft:'9002', draft:{id:'gid://shopify/DraftOrder/9003', name:'#D3'}}), shop);
    assert.equal(r.total, 966.96);
    a = s.get('a'); const lines = s.L.linesOf(a), q = s.L.quoteOf(a);
    assert.deepEqual(clone(lines.filter(l => l.unit === 'packs').map(l => [l.variantId, l.qty, l.holdRef])), [['gid://shopify/ProductVariant/701', 12, '#D3']]);
    assert.equal(a.fitterDue, 440); assert.equal(q.n, 3); assert.equal(q.total, 966.96); assert.equal(Object.keys(a.amendments).length, 2);
    assert.equal(lines.reduce((t, l) => s.L.round2(t + (Number(l.price) || 0)), 0), 966.96);            // the job's own lines still add up to its total
    assert.deepEqual([a.drafts['9001'].replaced, a.drafts['9002'].replaced, a.drafts['9003'].name], [true, true, '#D3']);
  } finally { s.close(); }
});
