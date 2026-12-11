'use strict';
/* A change of product after the customer has said yes.
   The sums are the shop's own rule (amendPlan, in the screens' first script), worked out again here from the job as it
   stands, so a screen cannot leave the handling fee off or save figures that have gone stale. Everything the change
   touches is saved in one go: the old item comes off, the new one goes on, the agreed quote gets a new version, the
   total moves by the difference plus any handling fee, and the job waits out of the diary until the new floor is paid
   for and picked. Shopify is changed by the screen, before (the new draft) and after (deleting the old one). */
const crypto = require('node:crypto');
function make({L, st, jobOf, save, now}){
  const fail = (status, message) => { throw {status, code:'order_amend', message}; };
  const iso = () => new Date(now()).toISOString();
  const prices = () => (st.getDoc('settings/main').data || {}).prices || {};
  /* supplier orders that have really gone to the supplier, by id */
  function placedOf(job){
    const out = {};
    L.linesOf(job).forEach(l => { if (!l.deliveryId) return; const d = st.getDoc('deliveries/' + l.deliveryId).data; out[l.deliveryId] = !!(d && (d.placedAt || d.orderedDate || (d.supplierSend && d.supplierSend.state === 'sent'))); });
    return out;
  }
  function plan(b){
    const {d, job} = jobOf(b.jobId), placed = placedOf(job);
    return {d, job, placed, p:L.amendPlan(job, String(b.choice || ''), b.to || null, b.goods || {}, b.goodsTo || {}, prices(), placed)};
  }
  /* which supplier orders count as placed: the screen asks, so its figures match the server's */
  function check(b, u){
    if (!['owner', 'shop'].includes(u.role)) fail(403, 'Only shop staff can change a product on a job.');
    const {job, placed} = plan(b);
    return {ok:true, placed, total:L.round2(job.total)};
  }
  function apply(b, u){
    if (!['owner', 'shop'].includes(u.role)) fail(403, 'Only shop staff can change a product on a job.');
    const key = String(b.key || ''); if (!/^[A-Za-z0-9_-]{6,80}$/.test(key)) fail(400, 'That request cannot be read. Close this and try again.');
    const byName = String(b.byName || '').trim().slice(0, 60); if (!byName) fail(400, 'Type your name.');
    const {d, job, placed, p} = plan(b);
    if (job.amendments && job.amendments[key]) return {ok:true, duplicate:true, amendment:job.amendments[key]};
    if (!p.ready) fail(409, p.problems.join(' ') || 'Choose the new product first.');
    const ex = b.expect || {};
    if (L.round2(ex.total2) !== p.total2 || L.round2(ex.fee) !== p.fee.amount || Number(ex.packs) !== p.group.packs)
      fail(409, 'The job or the prices have changed since these figures were worked out. Close this and start the change again.');
    const source = b.source === 'stock' ? 'stock' : 'supplier';
    const nd = b.draft && b.draft.id && b.draft.name ? {id:String(b.draft.id), name:String(b.draft.name)} : null;
    if (source === 'stock' && (!nd || !p.to.variantId)) fail(409, 'The new product has not been reserved in Shopify, so nothing was changed.');
    const oldKey = String(b.oldDraft || ''), old = oldKey ? (job.drafts || {})[oldKey] : null;
    if (oldKey && (!old || old.deleted || old.replaced || old.orderId)) fail(409, 'The Shopify draft being replaced is no longer open on this job. Close this and start the change again.');
    if (old && !nd) fail(409, 'The replacement Shopify draft is missing, so nothing was changed.');
    if (!old && p.gone.some(l => l.hold === 'draft')) fail(409, 'The Shopify draft holding the old product was not named, so nothing was changed.');
    if (old && p.gone.some(l => l.hold === 'draft' && l.holdRef !== old.name)) fail(409, 'The old product is held on a different Shopify draft. Ask the owner.');

    const at = iso(), lines = {}, g = p.group, all = L.linesOf(job);
    p.gone.forEach(l => { lines[l.k] = {gone:true, goneAt:at, goneBy:u.id, goneWhy:'Product changed to ' + p.to.title}; });
    /* what stays on the old draft is held by the new one from now on */
    if (old && nd) all.forEach(l => { if (!lines[l.k] && l.hold === 'draft' && l.holdRef === old.name) lines[l.k] = {holdRef:nd.name}; });
    /* the price lines the product moves */
    p.rows.forEach(r => {
      const jl = all.filter(l => !lines[l.k] && (!l.hold || l.hold === 'none') && l.title === r.label && L.round2(l.price) === L.round2(r.was))[0];
      if (jl) lines[jl.k] = {price:r.now};
    });
    let n = Object.keys(job.lines || {}).reduce((mx, k) => Math.max(mx, Number((job.lines[k] || {}).n) || 0), 0);
    const nk = () => 'l' + (++n) + 'x' + crypto.randomBytes(2).toString('hex');
    const goods = {internalId:p.to.internalId || '', internalKey:p.to.internalKey || '', variantId:p.to.variantId || '', title:p.to.title, sub:g.cov + ' m² per pack', unit:'packs', qty:g.packs, price:0,
      state:'todo', picked:false, checked:false, cov:g.cov, rooms:g.names.join(', '), amendment:key};
    const gk = nk(); goods.n = n;
    lines[gk] = source === 'stock' ? Object.assign(goods, {hold:'draft', holdRef:nd.name}) : Object.assign(goods, {hold:'supplier', holdRef:'', supplier:'', due:''});
    if (p.feeLine){ const fk = nk(); lines[fk] = {n:n, title:p.feeLine.label, sub:'', unit:'items', qty:1, hold:'none', price:p.fee.amount, amendment:key}; }

    const qk = 'amq_' + crypto.randomUUID(), q2 = Object.assign({}, p.q1, {n:L.quotesOf(job).length + 1, at:at, by:u.id, byName:byName, lines:p.lines2.concat(p.feeLine ? [p.feeLine] : []), total:L.round2(p.quoteTotal2 + p.fee.amount), packs:p.packs, amends:p.q1.k, amendment:key});
    delete q2.k;
    if (q2.discount) q2.discount = Object.assign({}, q2.discount, {amount:L.round2(p.lines2.reduce((t, l) => t + (l.full ? l.full - l.price : 0), 0))});
    const why = p.fee.why.map(w => w === 'picked' ? 'already picked' : 'already ordered').join(' and ');
    const rec = {at:at, by:u.id, byName:byName, from:{title:p.from.title, variantId:p.from.variantId || '', internalKey:p.from.internalKey || ''}, to:{title:p.to.title, variantId:p.to.variantId || '', internalKey:p.to.internalKey || ''},
      rows:p.rows, diff:p.diff, fee:{amount:p.fee.amount, pct:p.fee.pct, base:p.fee.base, why:p.fee.why}, total1:p.total1, total2:p.total2, fitterDue1:L.round2(job.fitterDue), fitterDue2:p.fitterDue2, source:source, packs:g.packs,
      gone:p.gone.map(l => ({k:l.k, title:l.title, qty:l.qty, unit:l.unit, hold:l.hold, state:l.state || '', bay:l.bay || '', picked:!!l.picked, supplier:l.supplier || '', due:l.due || '', deliveryId:l.deliveryId || '', why:L.amendFeeWhy(l, placed)})),
      oldDraft:old ? {key:oldKey, id:old.id, name:old.name} : null, newDraft:nd, wasInDiary:!!job.diary};
    const patch = {brief:Object.assign({}, job.brief, {choices:p.job2.brief.choices}), quotes:{[qk]:q2}, lines:lines, total:p.total2, fitterDue:p.fitterDue2,
      accepted:Object.assign({}, job.accepted, {q:qk, total:q2.total, packs:p.packs, amended:{at:at, by:u.id, byName:byName, key:key}}), amendments:{[key]:rec}};
    if (old || nd){ patch.drafts = {}; if (old) patch.drafts[oldKey] = {replaced:true, replacedBy:nd.name, replacedAt:at}; if (nd) patch.drafts[L.gidNum(nd.id)] = {id:nd.id, name:nd.name, closed:false}; }
    if (job.diary){ patch.diary = false; patch.diaryAuto = true; }
    const text = 'Product changed by ' + byName + ': ' + p.from.title + ' to ' + p.to.title + ' (' + L.fmtQty(g.packs, 'packs') + ', ' + (source === 'stock' ? 'reserved in Shopify' + (nd ? ' on draft ' + nd.name : '') : 'to be ordered in') + '). '
      + (p.rows.length ? p.rows.map(r => r.label + ' ' + L.money(r.was) + ' to ' + L.money(r.now)).join(', ') + '. ' : 'No change in price. ')
      + (p.fee.amount > 0 ? 'Handling fee of ' + L.money(p.fee.amount) + ' (' + p.fee.pct + '% of ' + L.money(p.fee.base) + ') because the old product was ' + why + '. ' : 'No handling fee: the old product had not been picked or ordered. ')
      + 'Total ' + L.money(p.total1) + ' to ' + L.money(p.total2) + '.'
      + (job.diary ? ' Taken out of the diary until the new product is paid for, picked and checked; the day stays pencilled in.' : '');
    save(d, patch, u, text);
    const after = jobOf(b.jobId).job;
    return {ok:true, amendment:rec, total:p.total2, balance:L.balanceOf(after), credit:L.creditOf(after)};
  }
  return {apply, check};
}
module.exports = {make};
