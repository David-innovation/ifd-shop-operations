'use strict';
/* Changes with rules the server itself enforces, whichever screen or script asks for them:
   marking carpet as cut, recording money, and sending messages to customers.
   The rules are the same ones the screens use (they are loaded from the same code), so the two cannot drift apart. */
const crypto = require('node:crypto');
const storeLib = require('./store'), sms = require('./sms'), mail = require('./mail');

const err = (status, code, message, more) => ({status, code, message, more:more || null});
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max || 200);
const KEY = /^[A-Za-z0-9_-]{6,64}$/;
const KINDS = {quote:'Quote', confirm:'Fitting confirmation', receipt:'Receipt', invoice:'Invoice', other:'Message'};
const BY_HAND = {email:'by email from their own mailbox', sms:'by text from their own phone', phone:'by phone', hand:'in person', post:'by post'};

function make(o){
  const st = o.st, L = o.L, texter = o.texter, mailer = o.mailer, now = o.now, log = o.log, broadcast = o.broadcast;
  const iso = () => new Date(now()).toISOString(), key = p => p + now().toString(36) + crypto.randomBytes(4).toString('hex');
  const SYSTEM = {id:'system', name:'The system', role:'system'};

  function jobOf(id){
    const d = storeLib.docPath('jobs/' + String(id || '')); if (!d) throw err(400, 'invalid_argument', 'That is not a job.');
    const r = st.getDoc(d.path); if (!r.exists) throw err(404, 'not_found', 'That job does not exist.');
    return {d, job:Object.assign({}, r.data, {id:d.id})};
  }
  function save(d, patch, user, text){
    const p = Object.assign({}, patch);
    if (p.msgs) {
      const current = st.getDoc(d.path);
      if (current.exists) Object.assign(p, require('./arrival-sync').patch(storeLib.merge(JSON.parse(JSON.stringify(current.data)), p)));
    }
    if (text){ p.log = {}; p.log[key('g')] = {at:iso(), by:user.id, text:text}; }
    st.updateDoc(d, p); reconcile(d); st.audit(user.id, 'command', d.path + (text ? ': ' + text : '')); broadcast(d.coll);
  }
  function diaryContext(){
    const settings=st.getDoc('settings/main').data||{}, off={};
    st.list('timeoff').forEach(x=>{if(x.data.name)off[x.data.name]=x.data.days||{};});
    return {off,ctx:{jobs:st.list('jobs').map(x=>({...x.data,id:x.id})),limits:settings.limits}};
  }
  function reconcile(d){
    if(d.coll!=='jobs')return;
    const found=st.getDoc(d.path);if(!found.exists)return;
    const job={...found.data,id:d.id}, p=require('./arrival-sync').patch(job);
    // Legacy pack-flooring jobs still need manual allocation; new acceptances retain the complete pack plan.
    const hasPackFloor=L.roomsOf(job).some(r=>(L.specOf(r)||{}).floor==='flooring');
    if(job.diaryAuto && (!hasPackFloor || job.accepted?.packs?.groups?.length) && !job.diary && job.status==='open' && job.date>=iso().slice(0,10)){
      const {off,ctx}=diaryContext();
      let teamOK=true;try{require('./fitting-teams').guard(st,job,{...job,diary:true},p);}catch(e){teamOK=false;}
      if(teamOK && L.canConfirmDiary(job,off,ctx).ok && L.canComplete(job).ok){
        p.diary=true;p.diaryAuto=false;p.fittingSheetRequired=true;p.log={};p.log[key('g')]={at:iso(),by:'system',text:'Added to diary automatically after all stock was prepared and checked. Customer job-confirmation email is waiting to be sent.'};
      }
    }
    if(Object.keys(p).length)st.updateDoc(d,p);
  }
  const nameOf = (b, user) => { const n = clean(b.byName, 60); if (!n) throw err(400, 'invalid_argument', 'Type your name.'); return n; };

  /* ---------- cutting ----------
     A piece is only marked as cut when nothing is holding the job: sizes verified, no review outstanding, and the carpet
     sold still covering the floor as measured. The owner can override with a reason, and that is written on the job. */
  function cut(b, user){
    const {d, job} = jobOf(b.jobId), l = L.linesOf(job).filter(x => x.k === b.lineK)[0];
    if(job.cuttingApproval?.provisional&&job.cuttingApproval?.plan?.bins?.length)throw err(409,'cutting_approval','This stair plan is a provisional walk-in quote. Verify the measurements and approve the final cutting plan before cutting.');
    if(job.cuttingSpec&&!L.cuttingApproved(job))throw err(409,'cutting_approval','The cutting plan changed. Shop approval is required before cutting.');
    if (!l) throw err(404, 'not_found', 'That item is not on the job.');
    if (l.unit !== 'm') throw err(400, 'invalid_argument', 'Only carpet off a roll is marked as cut.');
    if (l.picked) return {ok:true, duplicate:true};
    const name = nameOf(b, user), bay = clean(b.bay || l.bay, 40).toUpperCase();
    if (!bay) throw err(400, 'invalid_argument', 'Say where the cut piece is now.');
    if (!L.isFinalBay(bay)) throw err(400, 'invalid_argument', 'GOODS-IN is not a final place. Choose where the cut piece has been put.');
    const why = L.cutBlocks(job, l), len = (Number(l.qty) / 10).toFixed(1), rec = {state:'allocated', bay:bay, picked:true, cutAt:iso(), cutBy:name, cutById:user.id};
    if(Array.isArray(l.cuts) && l.cuts.reduce((n,c)=>n+Number(c.length||0),0)>Number(l.qty)/10+0.001) why.push('The reserved carpet is shorter than the saved room cutting plan.');
    let extra = '';
    if (why.length){
      const reason = clean(b.override && b.override.reason, 400);
      if (!reason) throw err(409, 'held', 'This cannot be cut yet. ' + why.join(' '), {why:why});
      if (user.role !== 'owner') throw err(403, 'forbidden', 'Only the owner can override a hold. ' + why.join(' '), {why:why});
      if (reason.length < 10) throw err(400, 'invalid_argument', 'Give the reason for cutting it anyway, in a few words.');
      rec.cutOverride = {at:iso(), by:user.id, byName:user.name, reason:reason, holds:why};
      extra = '. HOLD OVERRIDDEN by ' + user.name + ': ' + reason + '. Held at the time for: ' + why.join(' ');
    }
    rec.cutRecords=require('./cut-audit').records(l,b.cutByNames,name,rec.cutAt,user,bay,job.cuttingApproval?.signature);
    rec.cutBy=[...new Set(rec.cutRecords.map(c=>c.byName))].join(', ');
    const patch = {lines:{}}; patch.lines[l.k] = rec;
    save(d, patch, user, len + ' m of ' + l.title + ' cut by ' + rec.cutBy + ' and put in ' + bay + extra + '. Cuts: ' + rec.cutRecords.map(c=>c.label+' '+c.length+' × '+c.width+'m — '+c.byName).join('; '));
    return {ok:true, override:!!rec.cutOverride};
  }

  /* ---------- money ----------
     This records money that has already been taken on the card machine, in cash or by transfer. It never charges a card.
     Nothing is ever deleted: a wrong entry is struck out with a reason and a refund is its own entry. */
  function pay(b, user){
    const {d, job} = jobOf(b.jobId), kind = clean(b.kind, 20) || 'payment', name = nameOf(b, user), patch = {pay:{}}, mine = job.pay || {};
    const method = clean(b.method, 40) || 'Other', money = L.money;
    if (kind === 'void'){
      const e = mine[b.payK]; if (!e) throw err(404, 'not_found', 'That entry is not on the job.');
      if (e.void) return {ok:true, duplicate:true};
      const reason = clean(b.reason, 300); if (reason.length < 5) throw err(400, 'invalid_argument', 'Say why this entry is being struck out.');
      patch.pay[b.payK] = {void:{at:iso(), by:user.id, byName:name, reason:reason}};
      save(d, patch, user, (e.kind === 'refund' ? 'Refund' : 'Payment') + ' of ' + money(e.amount) + ' (' + (e.method || 'no method') + ') struck out by ' + name + ': ' + reason);
      return {ok:true};
    }
    const k = String(b.key || ''); if (!KEY.test(k)) throw err(400, 'invalid_argument', 'That request has no reference, so it cannot be recorded safely. Close this and try again.');
    const pk = 'p' + k; if (mine[pk]) return {ok:true, duplicate:true, pay:mine[pk]};       /* the same request arriving twice is one payment */
    const amount = L.round2(b.amount); if (!(amount > 0)) throw err(400, 'invalid_argument', 'Enter the amount.');
    const note = clean(b.note, 300);
    if (kind === 'refund'){
      const paid = L.paidOf(job), reason = clean(b.reason, 300);
      if (amount > paid + 0.004) throw err(409, 'over_refund', paid > 0 ? 'Only ' + money(paid) + ' has been paid on this job, so ' + money(amount) + ' cannot be refunded.' : 'Nothing has been paid on this job, so there is nothing to refund.');
      if (reason.length < 5) throw err(400, 'invalid_argument', 'Say why the money is going back.');
      patch.pay[pk] = {at:iso(), amount:amount, method:method, by:user.id, byName:name, kind:'refund', reason:reason};
      save(d, patch, user, 'Recorded a refund of ' + money(amount) + ' by ' + method.toLowerCase() + ': ' + reason + '. Entered by ' + name);
      return {ok:true, pay:patch.pay[pk]};
    }
    if (kind !== 'payment' && kind !== 'correction') throw err(400, 'invalid_argument', 'That is not a kind of entry.');
    if (job.status === 'cancelled') throw err(409, 'invalid_state', 'This job is cancelled, so no payment can be recorded on it.');
    let bal = L.balanceOf(job), text = '';
    if (kind === 'correction'){
      const e = mine[b.payK], reason = clean(b.reason, 300);
      if (!e || e.void) throw err(404, 'not_found', 'That entry is not on the job, or has already been struck out.');
      if (e.kind === 'refund') throw err(400, 'invalid_argument', 'A refund is struck out, not corrected.');
      if (reason.length < 5) throw err(400, 'invalid_argument', 'Say what was wrong with the entry.');
      patch.pay[b.payK] = {void:{at:iso(), by:user.id, byName:name, reason:reason, replacedBy:pk}};
      bal = L.round2(bal + (Number(e.amount) || 0));
      text = 'Payment of ' + money(e.amount) + ' (' + (e.method || 'no method') + ') corrected by ' + name + ': ' + reason + '. ';
    }
    const rec = {at:iso(), amount:amount, method:method, by:user.id, byName:name, kind:'payment'};
    if (note) rec.note = note; if (kind === 'correction') rec.corrects = b.payK;
    if (amount > bal + 0.004){
      const over = L.round2(amount - Math.max(0, bal));
      if (b.excess === 'change'){
        if (!(bal > 0)) throw err(409, 'nothing_owed', 'Nothing is owed to the shop on this job, so there is no payment to take.', {balance:bal});
        rec.amount = L.round2(bal); rec.tendered = amount; rec.change = over;
      } else if (b.excess === 'credit') rec.credit = over;
      else throw err(409, 'overpayment', bal > 0 ? 'That is ' + money(over) + ' more than the ' + money(bal) + ' still to pay the shop.' : 'Nothing is owed to the shop on this job.', {over:over, balance:bal});
    }
    patch.pay[pk] = rec;
    save(d, patch, user, text + 'Recorded ' + money(rec.amount) + ' taken by ' + method.toLowerCase() + (rec.tendered ? ' (' + money(rec.tendered) + ' handed over, ' + money(rec.change) + ' change given)' : '')
      + (rec.credit ? ', which leaves the customer ' + money(rec.credit) + ' in credit' : '') + '. Entered by ' + name);
    return {ok:true, pay:rec};
  }

  /* ---------- messages to customers ----------
     Prepared: copied or opened in an app, nothing known to have gone. Queued: handed to the email or text service.
     Sent: the service accepted it and gave a reference. Delivered: the text service reports the handset took it.
     Failed: it did not go, with the reason. By hand: a member of staff states they sent it themselves. */
  function msgSettings(){
    const r = st.getDoc('settings/main'), m = (r.exists && r.data.msgs) || {};
    return {testOnly:m.testOnly !== false, allow:(Array.isArray(m.allow) ? m.allow : []).map(normTo).filter(Boolean)};
  }
  function normTo(v){ const s = String(v || '').trim(); return s.indexOf('@') !== -1 ? (mail.validEmail(s) ? s.toLowerCase() : '') : sms.normaliseMobile(s); }
  function draftOf(b, user, loose, job){
    const kind = clean(b.kind, 20), channel = clean(b.channel, 20); let body = String(b.body == null ? '' : b.body).replace(/\r\n/g, '\n').trim();
    if(kind==='quote'&&job)require('./distant-measures').assertQuote(job,(job.quotes||{})[b.rev]);
    if(kind==='quote'&&body.startsWith('A friendly follow-up')&&job&&(job.accepted||job.customerAcceptance?.rev===b.rev||job.status!=='open'))throw err(409,'followup_stopped','This quote is accepted or closed. Follow-up chasing has stopped.');
    if(kind==='quote'&&job&&L.roomsOf(job).some(r=>r.spec?.floor==='carpet')){const q=(job.quotes||{})[b.rev];if(q?.incomplete)throw err(409,'quote_incomplete','This is an area-only practice quote, not a complete customer quote.');if(!L.cuttingApproved(job)||!q||b.rev!==L.quoteOf(job)?.k||q.cuttingApproval!==job.cuttingApproval.signature||JSON.stringify(q.supply)!==JSON.stringify(job.cuttingApproval.supply))throw err(409,'cutting_approval','Approve the current cutting plan and use its updated quote before sending.');}
    if(String(b.rev||'').startsWith('estimate-reminder:')){const R=require('./estimator-reminder');if(!job||!R.current(job,b,now()))throw err(409,'old_reminder','This estimator reminder is no longer due for the current visit. Do not send an old visit date.');body=R.text(job,b.snap.visitId);}
    const notice=job&&['quote','confirm'].includes(kind)&&L.subfloorNotice(job);if(notice&&!body.includes(notice))body+='\n\nSubfloor inspection\n'+notice;
    const prepNotice=job&&channel==='email'&&['quote','confirm'].includes(kind)&&L.preparationNotice(job,(job.quotes||{})[b.rev]||L.quoteOf(job));if(prepNotice&&!body.includes(prepNotice))body+='\n\nSubfloor preparation\n'+prepNotice;
    const paymentNotice=require('./customer-signoff').paymentNotice;
    if(body&&channel==='email'&&job&&!String(b.rev||'').startsWith('shop-accepted:')&&!String(b.rev||'').startsWith('late-delivery:')&&!String(b.rev||'').startsWith('estimate-reminder:')&&!String(b.rev||'').startsWith('measure-booked:')&&!String(b.rev||'').startsWith('moved:')&&['quote','confirm','invoice','receipt','other'].includes(kind)&&(job.type==='Fitting'||Number(job.fitterDue)>0||L.quoteParts(L.quoteOf(job)||{}).fit.length)&&!body.includes(paymentNotice))body+='\n\n'+paymentNotice;
    /* the customer's own salesperson is named on everything they are sent */
    const salesName=require('./salesperson-note').nameFor(L,job,b.rev);
    if(salesName&&channel==='sms')body=require('./salesperson-note').signText(body,salesName);
    if(salesName&&channel==='email'&&loose)body=require('./salesperson-note').text(body,salesName);   /* prepared to send by hand: there is no layout to carry it, so it goes in the words */
    if (!KINDS[kind]) throw err(400, 'invalid_argument', 'That is not a kind of message.');
    if (!body) throw err(400, 'invalid_argument', 'There is no message to send.');
    if (body.length > (channel === 'sms' ? 1500 : 6000)) throw err(400, 'invalid_argument', 'That message is too long' + (channel === 'sms' ? ' for a text.' : '.'));
    if (kind === 'quote' && L.hasSize(body, job)) throw err(400, 'has_sizes', 'There is a size in the message. Take it out: customers are only given the figures.');
    let to = clean(b.to, 160);
    if (!loose){
      if (channel === 'email'){ if (!mail.validEmail(to)) throw err(400, 'invalid_argument', 'That is not an email address.'); to = to.toLowerCase(); }
      else if (channel === 'sms'){ to = sms.normaliseMobile(to); if (!to) throw err(400, 'invalid_argument', 'That is not a mobile number.'); }
      else throw err(400, 'invalid_argument', 'Choose email or text.');
    }
    const m = {kind:kind, channel:channel, to:to, body:body, rev:clean(b.rev, 80), byName:nameOf(b, user)};
    if(salesName&&channel==='email')m.salesName=salesName;
    if(String(m.rev).startsWith('booking-preview:')){if(user.role!=='owner')throw err(403,'forbidden','Only the owner can send a booking preview.');m.bookingPreview=true;}
    if (channel === 'email') m.subject = clean(b.subject, 160).replace(/[\r\n]+/g, ' ') || 'A message from the shop';
    if (b.snap && typeof b.snap === 'object' && !Array.isArray(b.snap) && JSON.stringify(b.snap).length <= 2000) m.snap = b.snap;
    if (kind === 'confirm' && job) m.revNo = L.confirmRevNo(job, m.rev);              /* which set of booking details this was: 1, 2, 3 */
    return m;
  }
  function allowed(m){
    const prov = m.channel === 'email' ? mailer : texter;
    if (!prov.ready) throw err(409, 'not_set_up', m.channel === 'email' ? 'Email sending has not been set up yet, so nothing was sent. Use another way and record it by hand.' : 'Texting has not been set up yet, so nothing was sent. Use another way and record it by hand.');
    const cfg = msgSettings();
    if (cfg.testOnly && cfg.allow.indexOf(m.to) === -1) throw err(403, 'test_mode', 'Messages are in test mode, so they only go to the owner’s test details. Nothing was sent to ' + m.to + '.');
  }
  const went = m => (m.channel === 'email' ? ' emailed to ' : ' texted to ') + m.to + ' by ' + m.byName;
  const goneOk = st => st === 'sent' || st === 'delivered';
  async function deliver(d, mk, rec, user){
    if(String(rec.rev||'').startsWith('thanks:')){const j=jobOf(d.id).job;if(j.status!=='done'||require('./fitter-work').completionProblems(j).length)throw err(409,'unfinished','Complete all work and customer sign-off before sending thanks.');}
    const tk = key('t'), patch = {tries:{}}; let ref = '';
    try {
      const SN=require('./salesperson-note'),r = rec.channel === 'email' ? await mailer.send({to:rec.to, subject:rec.subject, text:SN.text(rec.body,rec.salesName)+(rec.floorPlanUrl?'\n\nView your flooring plan: '+rec.floorPlanUrl:'')+(rec.acceptUrl?'\n\nReview and accept your quote: '+rec.acceptUrl+'\nOur sales team will be notified. This does not take payment or book fitting.':''),html:SN.html(String(rec.rev||'').startsWith('collection:')?require('./collection').html(rec.body):String(rec.rev||'').startsWith('shop-accepted:')?require('./acceptance-email').html(rec.body):String(rec.rev||'').startsWith('measure-booked:')?require('./measure-booked').html(rec.body):String(rec.rev||'').startsWith('moved:')?require('./moved-notice').html(rec.body):String(rec.rev||'').startsWith('sale-booked:')?require('./sale-booked').html(rec.body):String(rec.rev||'').startsWith('estimate-reminder:')?require('./estimator-reminder').html(rec.body):String(rec.rev||'').startsWith('reminder3:')?require('./fitting-reminder').html(rec.body):rec.kind==='other'&&String(rec.rev||'').startsWith('thanks:')?require('./thank-you-email').html(rec.body):rec.kind==='invoice'&&rec.invoiceEmail?require('./invoice').html(rec.invoiceEmail.invoice,rec.invoiceEmail.job,L):rec.kind==='quote'&&rec.quoteEmail?require('./quote-email').html({...rec.quoteEmail,L,body:rec.body,url:rec.acceptUrl}):(rec.kind==='confirm'||rec.bookingPreview)?require('./fitting-sheet').html(rec.body,{floorPlanUrl:rec.floorPlanUrl}):undefined,rec.salesName)}) : await texter.send(rec.to, rec.body);
      ref = (r && r.ref) || '';
      Object.assign(patch, {state:'sent', ref:ref, sentAt:iso(), err:''}); patch.tries[tk] = {at:iso(), ok:true, ref:ref};
    } catch (e){
      const why = clean(e && e.message, 300) || 'It could not be sent.';
      /* handed over but no answer came back: it may have gone. Never treated as failed, so it cannot be resent blind. */
      if (e && e.unsure){ Object.assign(patch, {state:'unsure', unsureAt:iso(), err:why}); if (e.ref) patch.ref = clean(e.ref, 200); patch.tries[tk] = {at:iso(), ok:false, unsure:true, err:why}; }
      else { Object.assign(patch, {state:'failed', failedAt:iso(), err:why}); patch.tries[tk] = {at:iso(), ok:false, err:why}; }
    }
    const p = {msgs:{}}; p.msgs[mk] = patch;
    save(d, p, user, KINDS[rec.kind] + went(rec) + (patch.state === 'sent' ? '. Accepted by the ' + (rec.channel === 'email' ? 'mail server' : 'text service') + (ref ? ', reference ' + ref : '')
      : patch.state === 'unsure' ? '. NOT KNOWN WHETHER IT WENT: ' + patch.err : '. IT DID NOT SEND: ' + patch.err));
    if(patch.state==='sent'&&rec.kind==='quote'&&rec.channel==='email'){quoteNotices.enqueue(d.id,rec);await quoteNotices.poll();}
    if (patch.state === 'sent' && rec.channel === 'sms' && ref) watch(d.id, mk, ref);
    if (patch.state === 'unsure' && rec.channel === 'sms') watchUnsure(d.id, mk);
    return {ok:patch.state === 'sent', state:patch.state, mk:mk, msg:Object.assign({}, rec, patch)};
  }
  async function msgSend(b, user){
    const {d, job} = jobOf(b.jobId);
    if(b.kind==='invoice'){const i=invoices.get(job);b={...b,channel:'email',rev:i.number,subject:'Your invoice '+i.number+' from Innovation Flooring Direct',body:require('./invoice').text(i,job,L)};}
    if(b.kind==='quote'){const pe=L.preparationEstimate(job,L.quoteOf(job));if(pe?.mandatory&&!(pe.included>0))throw err(409,'preparation_required',pe.standard?'Floor preparation is included as standard with herringbone. Add it to the quote before sending, or take it off the quote if the floor is already prepared or it is a new build.':'Include the mandatory glue-down preparation charge before sending this quote.');}
    const m = draftOf(b, user, false, job), k = String(b.key || '');
    if (!KEY.test(k)) throw err(400, 'invalid_argument', 'That request has no reference, so it cannot be sent safely. Close this and try again.');
    const mk = 'm' + k, mine = job.msgs || {};
    if (mine[mk]) return {ok:goneOk(mine[mk].state), state:mine[mk].state, duplicate:true, mk:mk, msg:mine[mk]};        /* the same request twice is one message, and the answer is how far that one has got */
    if(m.kind==='confirm' && L.balanceOf(job)>0.004)throw err(409,'materials_unpaid','Materials must be paid in full before sending a booking confirmation.');
    allowed(m);
    /* an earlier send of this to the same place that may or may not have gone has to be sorted out first, even if a second copy is meant */
    const hanging = L.msgsOf(job).filter(x => x.kind === m.kind && String(x.rev || '') === m.rev && x.channel === m.channel && x.to === m.to && x.state === 'unsure')[0];
    if (hanging) throw err(409, 'unsure_first', 'An earlier send of this to ' + m.to + ' is not known to have gone. Sort that one out first, so the customer does not get it twice.', {mk:hanging.k});
    if (!b.again){
      const dup = L.msgsOf(job).filter(x => x.kind === m.kind && String(x.rev || '') === m.rev && x.channel === m.channel && x.to === m.to && (x.state === 'queued' || x.state === 'sent' || x.state === 'delivered'))[0];
      if (dup) throw err(409, 'already_sent', 'This has already gone to ' + m.to + '. Use Send it again only if you mean them to get it twice.', {mk:dup.k});
    }
    if(m.kind==='quote'&&m.channel==='email'&&o.quoteAcceptance){const q=L.quoteOf(job);if(!q||q.k!==m.rev)throw err(409,'old_quote','Use the latest saved quote.');m.acceptUrl=o.quoteAcceptance.issue(job,q);m.quoteEmail={engineeredFitting:require('./quote-email').hasEngineeredFitting(job,q,L),comparisonSnapshot:require('./quote-comparison').comparison(job,q,L),job:{ref:job.ref,source:job.source,customer:{name:job.customer?.name}},q,preparation:{notice:L.preparationNotice(job,q),estimate:L.preparationEstimate(job,q)}};}
    /* customers never get a plan or sizes: booking emails carry no floor plan link (David, 11 Dec 2026) */
    if(m.kind==='invoice')m.invoiceEmail={invoice:invoices.get(job),job:{pay:job.pay||{},total:job.total,fitterDue:job.fitterDue}};
    const rec = Object.assign(m, {state:'queued', at:iso(), by:user.id}), p = {msgs:{}}; p.msgs[mk] = rec;
    save(d, p, user, null);
    return deliver(d, mk, rec, user);
  }
  async function msgRetry(b, user){
    const {d, job} = jobOf(b.jobId), rec = (job.msgs || {})[b.mk];
    if (!rec) throw err(404, 'not_found', 'That message is not on the job.');
    if (rec.state === 'unsure') throw err(409, 'unsure_first', 'It is not known whether this went, so it is not sent again blind. Check it first.');
    if (rec.state !== 'failed') throw err(409, 'invalid_state', rec.state === 'queued' ? 'This is already being sent.' : 'This has already gone, so it is not sent again from here.');
    if(rec.kind==='quote')draftOf(rec,user,false,job);
    if(String(rec.rev||'').startsWith('reminder3:')&&(!require('./fitting-reminder').eligible(job,now())||rec.rev!=='reminder3:'+job.date))throw err(409,'old_reminder','This reminder is no longer due for the current booking. Do not resend old fitting dates.');
    if(String(rec.rev||'').startsWith('estimate-reminder:')&&!require('./estimator-reminder').current(job,rec,now()))throw err(409,'old_reminder','This estimator reminder is no longer due for the current visit. Do not resend old visit dates.');
    if(rec.kind==='invoice')invoices.get(job);
    allowed(rec);
    const p = {msgs:{}}; p.msgs[b.mk] = {state:'queued', err:''}; save(d, p, user, null);
    return deliver(d, b.mk, Object.assign({}, rec, {byName:clean(b.byName, 60) || rec.byName}), user);
  }
  /* copied, opened in an app, or sent by a member of staff themselves: recorded for what it is, never as sent by the system */
  function msgNote(b, user, state){
    const {d, job} = jobOf(b.jobId), m = draftOf(b, user, true, job), k = String(b.key || '');
    if (!KEY.test(k)) throw err(400, 'invalid_argument', 'That request has no reference. Close this and try again.');
    const mk = 'm' + k; if ((job.msgs || {})[mk]) return {ok:true, duplicate:true, mk:mk};
    if (state === 'manual'){
      if (!BY_HAND[m.channel]) throw err(400, 'invalid_argument', 'Say how it was sent.');
      if (m.channel !== 'hand' && m.channel !== 'phone' && !m.to) throw err(400, 'invalid_argument', 'Say where it was sent to.');
      m.note = clean(b.note, 300);
    } else m.how = clean(b.how, 20) === 'opened' ? 'opened' : 'copied';
    const rec = Object.assign(m, {state:state, at:iso(), by:user.id}), p = {msgs:{}}; p.msgs[mk] = rec;
    save(d, p, user, state === 'manual' ? KINDS[m.kind] + ' recorded as sent ' + BY_HAND[m.channel] + (m.to ? ' to ' + m.to : '') + ' by ' + m.byName + (m.note ? ': ' + m.note : '')
      : KINDS[m.kind] + (m.how === 'opened' ? ' opened in an app' : ' copied') + ' by ' + m.byName + '. Prepared only: nothing was sent from here');
    return {ok:true, mk:mk, msg:rec};
  }

  /* ---------- a send whose answer was lost ----------
     A text can be looked up with the text service: it either has it (so it went) or has no record (so it is safe to send
     again). An email cannot be looked up, so a person checks the shop mailbox's Sent folder or asks the customer, and
     says which. Either way the message keeps its history and is never sent twice by guesswork. */
  async function settleText(d, mk, rec, user, who){
    /* texts this system already holds a reference for are somebody else's: the same words sent earlier must not be mistaken for this one */
    const known = []; st.list('jobs', '', 'asc', 0).forEach(row => { const o = (row.data && row.data.msgs) || {}; Object.keys(o).forEach(x => { if (o[x] && o[x].channel === 'sms' && o[x].ref) known.push(o[x].ref); }); });
    const r = await texter.find(rec.to, rec.body, Date.parse(rec.at) || now(), known);
    if (!r.known) return 'unknown';
    const p = {msgs:{}};
    if (r.found){
      const stt = r.found.status, bad = stt === 'failed' || stt === 'undelivered', done = stt === 'delivered';
      p.msgs[mk] = bad ? {state:'failed', ref:r.found.ref, failedAt:iso(), err:'The text service took it but could not deliver it' + (r.found.err ? ': ' + r.found.err : '') + '.'}
        : done ? {state:'delivered', ref:r.found.ref, sentAt:rec.at, deliveredAt:iso(), err:''} : {state:'sent', ref:r.found.ref, sentAt:rec.at, err:''};
      save(d, p, user, KINDS[rec.kind] + ' text to ' + rec.to + ': checked with the text service' + who + '. It has it, reference ' + r.found.ref + (bad ? ', but it WAS NOT DELIVERED' : done ? ', delivered to the handset' : ', so it went'));
      if (!bad && !done) watch(d.id, mk, r.found.ref);
      return p.msgs[mk].state;
    }
    if (now() - (Date.parse(rec.at) || 0) < 60000) return 'soon';
    p.msgs[mk] = {state:'failed', failedAt:iso(), err:'The text service has no record of it, so it did not go. It is safe to send it again.'};
    save(d, p, user, KINDS[rec.kind] + ' text to ' + rec.to + ': checked with the text service' + who + '. It has no record of it, so it did not go');
    return 'failed';
  }
  async function msgCheck(b, user){
    const {d, job} = jobOf(b.jobId), rec = (job.msgs || {})[b.mk], name = nameOf(b, user);
    if (!rec) throw err(404, 'not_found', 'That message is not on the job.');
    if (rec.state !== 'unsure') return {ok:goneOk(rec.state), state:rec.state, mk:b.mk, msg:rec};
    if (rec.channel !== 'sms') throw err(400, 'invalid_argument', 'An email cannot be checked from here. Look in the Sent folder of the shop mailbox, or ask the customer, then say whether it arrived.');
    const out = await settleText(d, b.mk, rec, user, ' by ' + name);
    if (out === 'unknown') throw err(502, 'upstream_error', 'The text service could not be asked just now. Nothing has been sent again. Try the check again shortly.');
    if (out === 'soon') throw err(409, 'too_soon', 'The text service has no record of it yet. Give it a minute, then check again.');
    const after = jobOf(b.jobId).job.msgs[b.mk];
    return {ok:goneOk(after.state), state:after.state, mk:b.mk, msg:after};
  }
  function msgResolve(b, user){
    const {d, job} = jobOf(b.jobId), rec = (job.msgs || {})[b.mk], name = nameOf(b, user), note = clean(b.note, 300);
    if (!rec) throw err(404, 'not_found', 'That message is not on the job.');
    if (rec.state !== 'unsure') throw err(409, 'invalid_state', 'This message is no longer waiting to be checked.');
    const p = {msgs:{}};
    if (b.went === true){
      if (note.length < 3) throw err(400, 'invalid_argument', 'Say how you know it arrived, for example that it is in the Sent folder or the customer confirmed it.');
      p.msgs[b.mk] = {state:'sent', sentAt:rec.at, err:'', confirmed:{at:iso(), by:user.id, byName:name, note:note}};
      save(d, p, user, KINDS[rec.kind] + went(rec) + ': ' + name + ' checked and it did arrive (' + note + ')');
    } else if (b.went === false){
      if (note.length < 3) throw err(400, 'invalid_argument', 'Record what you checked before allowing another send.');
      p.msgs[b.mk] = {state:'failed', failedAt:iso(), err:'Checked by ' + name + ': it did not arrive.' + (note ? ' ' + note : ''), confirmed:{at:iso(), by:user.id, byName:name, note:note, went:false}};
      save(d, p, user, KINDS[rec.kind] + went(rec) + ': ' + name + ' checked and it did not arrive' + (note ? ' (' + note + ')' : '') + '. It can now be sent again');
    } else throw err(400, 'invalid_argument', 'Say whether it arrived.');
    const after = jobOf(b.jobId).job.msgs[b.mk];
    if (after.state === 'sent' && after.channel === 'sms' && after.ref) watch(d.id, b.mk, after.ref);
    return {ok:goneOk(after.state), state:after.state, mk:b.mk, msg:after};
  }

  /* ---------- has a text reached the handset? ---------- */
  const watching = new Map(), checking = new Map(); let timer = null;
  function watchUnsure(jobId, mk){ checking.set(jobId + '/' + mk, {jobId:jobId, mk:mk, n:0}); }
  function watch(jobId, mk, ref){ watching.set(jobId + '/' + mk, {jobId:jobId, mk:mk, ref:ref, n:0}); }
  async function poll(){
    await quoteNotices.poll();
    await sendAcceptanceNotifications();
    await sendLateDeliveryAlerts();
    planCutsAutomatically();
    await sendFittingSheets();
    await sendThanks();
    await collections.poll();
    await sendReminders();
    await sendEstimatorReminders();
    await sendMeasureBooked();
    await sendMovedNotices();
    await sendSaleBooked();
    for (const [k, w] of Array.from(watching)){
      w.n++; let r = {status:''};
      try { r = await texter.status(w.ref); } catch (e) {}
      const done = r.status === 'delivered', bad = r.status === 'failed' || r.status === 'undelivered';
      if (done || bad){
        watching.delete(k);
        try {
          const {d, job} = jobOf(w.jobId), rec = (job.msgs || {})[w.mk]; if (!rec || rec.state !== 'sent') continue;
          const p = {msgs:{}}; p.msgs[w.mk] = done ? {state:'delivered', deliveredAt:iso()} : {state:'failed', failedAt:iso(), err:'The text service could not deliver it' + (r.err ? ': ' + r.err : '') + '.'};
          save(d, p, SYSTEM, KINDS[rec.kind] + ' text to ' + rec.to + (done ? ' delivered to the handset' : ' WAS NOT DELIVERED' + (r.err ? ': ' + r.err : '')));
        } catch (e) {}
      } else if (w.n > 60) watching.delete(k);
    }
    /* texts whose answer was lost: once a minute has passed, ask the text service whether it has them */
    for (const [k, c] of Array.from(checking)){
      c.n++;
      try {
        const {d, job} = jobOf(c.jobId), rec = (job.msgs || {})[c.mk];
        if (!rec || rec.state !== 'unsure'){ checking.delete(k); continue; }
        if (now() - (Date.parse(rec.at) || 0) < 60000) continue;
        const out = await settleText(d, c.mk, rec, SYSTEM, ' by the system');
        if (out !== 'unknown' && out !== 'soon') checking.delete(k); else if (c.n > 40) checking.delete(k);
      } catch (e){ if (c.n > 40) checking.delete(k); }
    }
  }
  /* after a restart: anything caught mid-send is not known to have gone, and recent texts are watched again */
  function recover(){
    try {
      st.list('jobs', '', 'asc', 0).forEach(row => {
        const ms = (row.data && row.data.msgs) || {}, d = storeLib.docPath('jobs/' + row.id), p = {msgs:{}}; let n = 0;
        Object.keys(ms).forEach(k => {
          const m = ms[k];
          if (m.state === 'queued'){ p.msgs[k] = {state:'unsure', unsureAt:iso(), err:'The system restarted while this was being sent, so it is not known whether it went.'}; n++; if (m.channel === 'sms') watchUnsure(row.id, k); }
          else if (m.state === 'unsure' && m.channel === 'sms' && now() - Date.parse(m.at) < 2 * 3600000) watchUnsure(row.id, k);
          else if (m.state === 'sent' && m.channel === 'sms' && m.ref && now() - Date.parse(m.sentAt || m.at) < 2 * 3600000) watch(row.id, k, m.ref);
        });
        if (n && d) save(d, p, SYSTEM, n + (n === 1 ? ' message was' : ' messages were') + ' being sent when the system restarted and may not have gone');
        const arrival = require('./arrival-sync').patch(st.getDoc(d.path).data);
        if (Object.keys(arrival).length) save(d, arrival, SYSTEM, 'Arrival times reconciled with accepted customer texts');
        reconcile(d);
      });
    } catch (e){ log('message recovery failed: ' + (e && e.message)); }
  }
  function start(){ recover(); timer = setInterval(() => { poll().catch(() => {}); }, o.pollMs || 15000); timer.unref(); }
  function stop(){ clearInterval(timer); }

  let acceptanceBusy=false;
  async function sendAcceptanceNotifications(){
    if(acceptanceBusy)return;acceptanceBusy=true;
    try{for(const row of st.list('jobs')){
      const j=row.data;if(!j.acceptanceNotifications)continue;
      for(const [id,n] of Object.entries(j.acceptanceNotifications)){
        const existing=st.getDoc('jobs/'+row.id).data?.msgs?.['m'+id];if(existing)continue;
        const A=require('./acceptance-email');
        try{await msgSend({jobId:row.id,key:id,kind:'other',channel:'email',to:A.recipient,rev:'shop-accepted:'+n.rev,subject:(n.test?'TEST · ':'')+'Quote accepted · '+n.reference+' · '+n.customer.name,body:A.text(n,L,o.baseUrl||'https://ifd-shop-operations.onrender.com'),byName:'The system'},SYSTEM);}
        catch(e){const current=st.getDoc('jobs/'+row.id).data?.acceptanceNotifications?.[id];if(current&&current.issue!==e.message){save(storeLib.docPath('jobs/'+row.id),{acceptanceNotifications:{[id]:{issue:clean(e.message,300)}}},SYSTEM,'Shop acceptance email needs attention: '+clean(e.message,300));}}
      }
    }}finally{acceptanceBusy=false;}
  }
  async function notifyAcceptance(b,user){
    if(!['owner','shop'].includes(user.role))throw err(403,'forbidden','Only shop staff can notify the shop about an acceptance.');
    const {d,job}=jobOf(b.jobId),q=L.quoteOf(job),A=require('./acceptance-email');
    if(!q||job.customerAcceptance?.rev!==q.k)throw err(409,'not_accepted','This quote has not been accepted through its customer link.');
    const id=A.eventId(job.id,q.k);
    if(!job.acceptanceNotifications?.[id])save(d,{acceptanceNotifications:{[id]:A.snapshot(job,q,L,job.customerAcceptance.at)}},user,'Queued shop email for this accepted quote.');
    await sendAcceptanceNotifications();const current=st.getDoc(d.path).data,m=current.msgs?.['m'+id];
    return {ok:['sent','delivered'].includes(m?.state),state:m?.state||'pending',message:m?.err||current.acceptanceNotifications[id].issue||'',duplicate:!!job.msgs?.['m'+id]};
  }
  /* Stock the supplier has confirmed for the fitting day or later cannot be fitted that day. The shop is emailed at once,
     and again only if the confirmed date or the fitting date changes. */
  let lateBusy=false;
  function lateDeliveryText(j,l,ref){
    const order=l.deliveryId?st.getDoc('deliveries/'+l.deliveryId).data||{}:{};
    return ['URGENT: stock will not be in before the fitting.','',
      'Job: '+ref+' · '+(j.customer?.name||'Customer'),
      'Fitting: '+L.fmtDay(j.date)+(j.fitter?' with '+j.fitter:''),
      'Stock: '+(l.title||'Item')+(l.qty?', '+l.qty+' '+(l.unit||''):''),
      'Supplier says it arrives: '+L.fmtDay(l.due)+(l.due===j.date?' (the fitting day itself)':'')+(order.orderRef?'. Our order '+order.orderRef:'')+(l.supplierReference?', supplier ref '+l.supplierReference:'')+'.','',
      'Ring the supplier to bring it forward. If it cannot come in earlier, move the fitting and tell the customer.','',
      'Sent automatically by Floor Pilot.'].join('\n');
  }
  async function sendLateDeliveryAlerts(){
    if(lateBusy)return;lateBusy=true;
    try{for(const row of st.list('jobs')){
      const j=row.data;if(!j||j.status!=='open'||!/^\d{4}-\d{2}-\d{2}$/.test(j.date||''))continue;
      for(const l of L.onOrder(j)){
        if(!(String(l.due)>=j.date))continue;
        const id='late'+crypto.createHash('sha256').update([row.id,l.k,l.due,j.date].join('|')).digest('hex').slice(0,24);
        if(st.getDoc('jobs/'+row.id).data?.msgs?.['m'+id])continue;
        const A=require('./acceptance-email'),test=j.test===true||/\bZZ[ -]?TEST\b/i.test(j.customer?.name||''),ref=j.ref||row.id;
        try{await msgSend({jobId:row.id,key:id,kind:'other',channel:'email',to:A.recipient,rev:'late-delivery:'+l.k+':'+l.due+':'+j.date,subject:(test?'TEST · ':'')+'URGENT · Stock arrives after the fitting · '+ref+' · '+(j.customer?.name||'Customer'),body:lateDeliveryText(j,l,ref),byName:'The system'},SYSTEM);}
        catch(e){log('late delivery alert failed: '+(e&&e.message));}
      }
    }}finally{lateBusy=false;}
  }
  /* every carpet job gets its cutting plan without anyone asking; see lib/auto-cutting.js */
  const autoCut=require('./auto-cutting').make({L,now});
  function planCutsAutomatically(only){
    for(const row of st.list('jobs')){
      if(only&&row.id!==only)continue;
      try{const job={...row.data,id:row.id},r=autoCut.refresh(job);if(!r)continue;const d=storeLib.docPath('jobs/'+row.id);
        const wipe={};if(r.clear){wipe.cuttingSpec=null;wipe.cuttingApproval=null;}if(job.cuttingAuto)wipe.cuttingAuto=null;
        if(Object.keys(wipe).length)st.updateDoc(d,wipe);
        save(d,r.patch,autoCut.SYSTEM,r.text);}
      catch(e){log('automatic cutting plan failed for '+row.id+': '+(e&&e.message));}
    }
  }
  let remindersBusy=false;
  async function sendReminders(){
    if(remindersBusy)return;remindersBusy=true;
    try{for(const row of st.list('jobs')){const j={...row.data,id:row.id},R=require('./fitting-reminder'),d=storeLib.docPath('jobs/'+row.id);
      const issue=message=>{if(j.fittingReminderIssue!==message)save(d,{fittingReminderIssue:message},SYSTEM,null);};
      if(!R.eligible(j,now())){if(j.fittingReminderIssue)issue('');continue;}
      const rev='reminder3:'+j.date,to=String(j.customer?.email||'').trim().toLowerCase();
      const existing=L.msgsOf(j).find(m=>m.rev===rev&&m.channel==='email');
      if(existing){issue(['sent','delivered'].includes(existing.state)?'':existing.state==='failed'?'Fitting reminder failed. Open Messages to retry.':existing.state==='unsure'?'Fitting reminder delivery is uncertain. Check before retrying.':'Fitting reminder is sending.');continue;}
      if(!mail.validEmail(to)){issue('Add the customer email address: their fitting reminder is due today.');continue;}
      try{allowed({channel:'email',to});await msgSend({jobId:row.id,key:'reminder-'+crypto.createHash('sha256').update(row.id+'|'+j.date).digest('hex').slice(0,40),kind:'other',channel:'email',to,rev,subject:'Your fitting is coming up · '+(j.ref||row.id),body:R.text(j,L.careNotes(j)),byName:'The system'},SYSTEM);issue('');}catch(e){issue(e.message||'Fitting reminder could not send.');}
    }}finally{remindersBusy=false;}
  }
  /* the customer's "your measure is booked" email: straight after the booking is saved (one job), and on every poll as the safety net (all jobs). Once per visit. */
  /* the customer's "your order is booked in" email and its wee text: the moment the shop saves that they said yes, once per sale */
  let saleBookedBusy=false;const saleBookedWaiting=new Set();
  async function sendSaleBooked(only){
    if(saleBookedBusy){saleBookedWaiting.add(only||'*');return;}saleBookedBusy=true;
    try{let ids=only?[only]:null;
      for(;;){const R=require('./sale-booked'),rows=ids?ids.map(id=>({id,data:st.getDoc('jobs/'+id).data})).filter(r=>r.data):st.list('jobs');
        for(const row of rows){if(!row.data.accepted&&!row.data.saleBookedIssue)continue;
          const d=storeLib.docPath('jobs/'+row.id),issues=[],j=jobOf(row.id).job;
          if(R.eligible(j,now())){
            const rev=R.rev(j),to=String(j.customer?.email||'').trim().toLowerCase(),existing=L.msgsOf(j).find(m=>m.rev===rev&&m.channel==='email');
            const nudge=async()=>{const jj=jobOf(row.id).job,mobile=sms.normaliseMobile(jj.customer?.phone),tr=R.textRev(j);if(!mobile||L.msgsOf(jj).some(m=>m.rev===tr&&m.channel==='sms')||require('./junk-text').told(st,L,row.id,mobile))return;   /* the junk-folder text is for the first email only */
              try{allowed({channel:'sms',to:mobile});await msgSend({jobId:row.id,key:'sbtext-'+crypto.createHash('sha256').update(row.id+'|'+tr).digest('hex').slice(0,40),kind:'other',channel:'sms',to:mobile,rev:tr,snap:{accepted:j.accepted.at},body:R.sms(jj,now()),byName:'The system'},SYSTEM);}catch(e){}};
            if(existing){if(existing.state==='failed')issues.push('The order booked-in email failed. Open Messages to retry.');else if(existing.state==='unsure')issues.push('The order booked-in email may not have gone. Check before retrying.');else if(['sent','delivered'].includes(existing.state))await nudge();}
            else if(mail.validEmail(to)){   /* no address taken: the shop was told when it saved the sale */
              try{allowed({channel:'email',to});const result=await msgSend({jobId:row.id,key:'sbooked-'+crypto.createHash('sha256').update(row.id+'|'+rev).digest('hex').slice(0,40),kind:'other',channel:'email',to,rev,snap:{accepted:j.accepted.at,type:j.type,date:R.dayOf(j,now())},subject:'Your order is booked in · '+(j.ref||row.id),body:R.text(j,now()),byName:'The system'},SYSTEM);if(!result.ok)issues.push(result.state==='unsure'?'The order booked-in email may not have gone. Check before retrying.':'The order booked-in email failed. Open Messages to retry.');else await nudge();}
              catch(e){if(e.code!=='test_mode')issues.push(e.message||'The order booked-in email could not send.');}   /* in test mode nothing goes to customers, and that is not a fault to chase */
            }
          }
          const message=[...new Set(issues)].join(' '),cur=st.getDoc(d.path).data;if(cur&&(cur.saleBookedIssue||'')!==message)save(d,{saleBookedIssue:message},SYSTEM,null);
        }
        if(!saleBookedWaiting.size)break;ids=saleBookedWaiting.has('*')?null:[...saleBookedWaiting];saleBookedWaiting.clear();
      }
    }finally{saleBookedBusy=false;}
  }
  /* ---------- every moved booking tells the customer its new day ---------- */
  let movedBusy=false;const movedWaiting=new Set();
  async function sendMovedNotices(only){
    if(movedBusy){movedWaiting.add(only||'*');return;}movedBusy=true;
    try{let ids=only?[only]:null;
      for(;;){const N=require('./moved-notice'),rows=ids?ids.map(id=>({id,data:st.getDoc('jobs/'+id).data})).filter(r=>r.data):st.list('jobs');
        for(const row of rows){const first=row.data;if(!first||(!first.moves&&!first.visitMoves&&!first.movedNoticeIssue))continue;
          const d=storeLib.docPath('jobs/'+row.id),issues=[];
          for(const x of N.due(L,{...first,id:row.id},now())){
            const j=jobOf(row.id).job,m=x.m,email=String(j.customer?.email||'').trim().toLowerCase(),mobile=sms.normaliseMobile(j.customer?.phone),snap={date:m.to,visitId:m.visitId||'',move:m.k};
            const hasEmail=mail.validEmail(email),told=[];
            if(x.email&&hasEmail){const rev=N.rev(m),existing=L.msgsOf(j).find(z=>z.rev===rev&&z.channel==='email');
              if(existing){if(existing.state==='failed')issues.push('The moved-date email failed. Open Messages to retry.');else if(existing.state==='unsure')issues.push('The moved-date email may not have gone. Check before retrying.');else told.push('email');}
              else try{allowed({channel:'email',to:email});const r=await msgSend({jobId:row.id,key:'moved-'+crypto.createHash('sha256').update(row.id+'|'+rev).digest('hex').slice(0,40),kind:'other',channel:'email',to:email,rev,snap,subject:N.subject(j,m),body:N.text(j,m,now()),byName:'The system'},SYSTEM);if(r.ok)told.push('email');else issues.push(r.state==='unsure'?'The moved-date email may not have gone. Check before retrying.':'The moved-date email failed. Open Messages to retry.');}
              catch(e){if(e.code!=='test_mode')issues.push(e.message||'The moved-date email could not send.');else told.push('test');}}
            else if(!x.email&&hasEmail)told.push('email');   /* its own email carries the new day */
            if(x.text&&mobile){const tr=N.textRev(m),existing=L.msgsOf(jobOf(row.id).job).find(z=>z.rev===tr&&z.channel==='sms');
              if(existing){if(existing.state==='failed')issues.push('The moved-date text failed. Open Messages to retry.');else if(existing.state!=='unsure')told.push('text');}
              else try{allowed({channel:'sms',to:mobile});const r=await msgSend({jobId:row.id,key:'movedtext-'+crypto.createHash('sha256').update(row.id+'|'+tr).digest('hex').slice(0,40),kind:'other',channel:'sms',to:mobile,rev:tr,snap,body:N.sms(j,m),byName:'The system'},SYSTEM);if(r.ok)told.push('text');else issues.push('The moved-date text failed. Open Messages to retry.');}
              catch(e){if(e.code!=='test_mode')issues.push(e.message||'The moved-date text could not send.');else told.push('test');}}
            else if(!x.text&&mobile)told.push('text');
            if(!told.length&&!issues.length)issues.push('The '+N.word(m)+' was moved to '+m.to+' but there is no mobile or email to tell the customer. Ring them with the new day.');
          }
          const message=[...new Set(issues)].join(' '),cur=st.getDoc(d.path).data;if(cur&&(cur.movedNoticeIssue||'')!==message)save(d,{movedNoticeIssue:message},SYSTEM,null);
        }
        if(!movedWaiting.size)break;ids=movedWaiting.has('*')?null:[...movedWaiting];movedWaiting.clear();
      }
    }finally{movedBusy=false;}
  }
  let measureBookedBusy=false;const measureBookedWaiting=new Set();
  async function sendMeasureBooked(only){
    if(measureBookedBusy){measureBookedWaiting.add(only||'*');return;}measureBookedBusy=true;
    try{let ids=only?[only]:null;
      for(;;){const R=require('./measure-booked'),rows=ids?ids.map(id=>({id,data:st.getDoc('jobs/'+id).data})).filter(r=>r.data):st.list('jobs');
        for(const row of rows){if(!R.visits(row.data).length&&!row.data.measureBookedIssue)continue;
          const d=storeLib.docPath('jobs/'+row.id),issues=[];
          for(const [visitId] of R.visits(row.data)){
            const j=jobOf(row.id).job;if(!R.eligible(j,visitId,now()))continue;
            const v=j.pre[visitId],rev=R.rev(visitId,v),to=String(j.customer?.email||'').trim().toLowerCase();
            const existing=L.msgsOf(j).find(m=>m.rev===rev&&m.channel==='email');
            /* once the email has gone, a wee text tells them to look for it, junk folder included. One text per visit; a text that cannot go is not chased. */
            const nudge=async()=>{const jj=jobOf(row.id).job,mobile=sms.normaliseMobile(jj.customer?.phone),tr=R.textRev(visitId,v);if(!mobile||L.msgsOf(jj).some(m=>m.rev===tr&&m.channel==='sms')||require('./junk-text').told(st,L,row.id,mobile))return;   /* the junk-folder text is for the first email only */
              try{allowed({channel:'sms',to:mobile});await msgSend({jobId:row.id,key:'mbtext-'+crypto.createHash('sha256').update(row.id+'|'+tr).digest('hex').slice(0,40),kind:'other',channel:'sms',to:mobile,rev:tr,snap:{visitId,date:v.date},body:R.sms(jj,visitId),byName:'The system'},SYSTEM);}catch(e){}};
            if(existing){if(existing.state==='failed')issues.push('The measure booking email failed. Open Messages to retry.');else if(existing.state==='unsure')issues.push('The measure booking email may not have gone. Check before retrying.');else if(['sent','delivered'].includes(existing.state))await nudge();continue;}
            if(!mail.validEmail(to))continue;   /* no address taken: the shop was told when it booked */
            try{allowed({channel:'email',to});const result=await msgSend({jobId:row.id,key:'mbooked-'+crypto.createHash('sha256').update(row.id+'|'+rev).digest('hex').slice(0,40),kind:'other',channel:'email',to,rev,snap:{visitId,date:v.date},subject:(R.moved(v)?'Your measure has moved · ':'Your measure is booked · ')+(j.ref||row.id),body:R.text(j,visitId),byName:'The system'},SYSTEM);if(!result.ok)issues.push(result.state==='unsure'?'The measure booking email may not have gone. Check before retrying.':'The measure booking email failed. Open Messages to retry.');else await nudge();}
            catch(e){if(e.code!=='test_mode')issues.push(e.message||'The measure booking email could not send.');}   /* in test mode nothing goes to customers, and that is not a fault to chase */
          }
          const message=[...new Set(issues)].join(' '),cur=st.getDoc(d.path).data;if(cur&&(cur.measureBookedIssue||'')!==message)save(d,{measureBookedIssue:message},SYSTEM,null);
        }
        if(!measureBookedWaiting.size)break;ids=measureBookedWaiting.has('*')?null:[...measureBookedWaiting];measureBookedWaiting.clear();
      }
    }finally{measureBookedBusy=false;}
  }
  let estimatorRemindersBusy=false;
  async function sendEstimatorReminders(){
    if(estimatorRemindersBusy)return;estimatorRemindersBusy=true;
    try{for(const row of st.list('jobs')){const R=require('./estimator-reminder'),d=storeLib.docPath('jobs/'+row.id),issues=[];
      for(const [visitId] of R.visits(row.data)){
        const j=jobOf(row.id).job;if(!R.eligible(j,visitId,now()))continue;
        const v=j.pre[visitId],rev=R.rev(visitId,v.date),to=String(j.customer?.email||'').trim().toLowerCase();
        const existing=L.msgsOf(j).find(m=>m.rev===rev&&m.channel==='email');
        if(existing){if(!['sent','delivered'].includes(existing.state))issues.push(existing.state==='failed'?'Estimator reminder failed. Open Messages to retry.':existing.state==='unsure'?'Estimator reminder delivery is uncertain. Check before retrying.':'Estimator reminder is sending.');continue;}
        if(!mail.validEmail(to)){issues.push('Add the customer email address: their estimator reminder is due today.');continue;}
        try{allowed({channel:'email',to});const result=await msgSend({jobId:row.id,key:'estrem-'+crypto.createHash('sha256').update(row.id+'|'+rev).digest('hex').slice(0,40),kind:'other',channel:'email',to,rev,snap:{visitId,date:v.date},subject:'Your estimator visit is tomorrow · '+(j.ref||row.id),body:R.text(j,visitId),byName:'The system'},SYSTEM);if(!result.ok)issues.push(result.state==='unsure'?'Estimator reminder delivery is uncertain. Check before retrying.':'Estimator reminder failed. Open Messages to retry.');}catch(e){issues.push(e.message||'Estimator reminder could not send.');}
      }
      const message=[...new Set(issues)].join(' ');if((st.getDoc(d.path).data.estimatorReminderIssue||'')!==message)save(d,{estimatorReminderIssue:message},SYSTEM,null);
    }}finally{estimatorRemindersBusy=false;}
  }
  let sheetsBusy=false;
  async function sendFittingSheets(){
    if(sheetsBusy)return;sheetsBusy=true;
    try{for(const row of st.list('jobs')){
      const job={...row.data,id:row.id};if(!job.fittingSheetRequired||!job.diary||job.type!=='Fitting'||job.status!=='open'||job.date<iso().slice(0,10))continue;
      const d=storeLib.docPath('jobs/'+row.id),snap=L.bookingSnap(job),rev=L.bookingRev(snap),to=String(job.customer?.email||'').trim().toLowerCase();
      const issue=message=>{if(job.fittingSheetIssue!==message)save(d,{fittingSheetIssue:message},SYSTEM,null);};
      if(!mail.validEmail(to)){issue('Add the customer email address to send their job confirmation.');continue;}
      const existing=L.msgsOf(job).find(m=>m.kind==='confirm'&&m.channel==='email'&&m.rev===rev&&m.to===to&&['queued','sent','delivered','unsure','failed'].includes(m.state));
      if(existing){issue(['sent','delivered'].includes(existing.state)?'':existing.state==='failed'?'The job-confirmation email failed. Open the message and retry.':existing.state==='unsure'?'The job-confirmation email may have sent. Check before trying again.':'Job-confirmation email is sending.');continue;}
      const shop={name:'Innovation Flooring Direct',phone:'0141 952 5200',email:mailer.from||'sales@innovationflooringdirect.com',address:'2 South Elgin Place, Clydebank G81 1XP',words:st.getDoc('settings/main').data?.words||{}},changed=L.confirmChanges(job),revised=!!L.confirmLast(job);
      try{allowed({channel:'email',to});}catch(e){issue(e.message||'Email sending is not ready.');continue;}
      const id='sheet-'+crypto.createHash('sha256').update(row.id+'|'+rev+'|'+to).digest('hex').slice(0,40);
      try{await msgSend({jobId:row.id,key:id,kind:'confirm',channel:'email',to,subject:L.confirmSubject(job,shop,revised),body:L.confirmMessage(job,shop,{revised,changes:changed}),rev,snap,byName:'The system'},SYSTEM);issue('');}catch(e){issue(e.message||'The job confirmation could not be sent.');}
    }}finally{sheetsBusy=false;}
  }

  function customerSignoff(b,user){
    const {d,job}=jobOf(b.jobId),k=String(b.key||'');
    if(!KEY.test(k))throw err(400,'signoff','Refresh and try again.');
    if(job.customerSignoffs?.[k])return {ok:true,duplicate:true};
    if(job.status!=='open'||job.type!=='Fitting'||!job.diary||job.date!==b.date||job.date>iso().slice(0,10))throw err(409,'signoff','This is not an open fitting due today or earlier. Refresh the job.');
    const rec=require('./customer-signoff').validate(b);
    if(Object.values(job.customerSignoffs||{}).some(x=>x.date===job.date&&x.outcome==='clear'&&x.signed&&(!job.activeSnag||x.snagKey===job.activeSnag.key)))throw err(409,'signoff','This visit already has a completed customer sign-off.');
    if(rec.outcome==='clear'){const check=L.canComplete(job),why=check.why.concat(require('./fitter-work').completionProblems(job));if(why.length)throw err(409,'held',why.join(' '));}
  /* the customer goes through the fitter's checklist: every item answered before a completed sign-off, and any item they say is not done reopens it */
  const fwLib=require('./fitter-work'),checklist=fwLib.view(job).checks,refused=checklist.filter(c=>rec.failed.includes(c.id));
  if(rec.outcome==='clear'&&rec.signed){if(refused.length)throw err(409,'signoff','An item is marked as not finished, so this cannot be signed off as complete.');const unchecked=checklist.filter(c=>!rec.confirmed.includes(c.id));if(unchecked.length)throw err(409,'signoff','The customer has to check every item on the list before signing. Still to check: '+unchecked.map(c=>c.label).join('; '));}
  rec.checklist=checklist.map(c=>({id:c.id,label:c.label,state:c.state||'pending',note:c.note||''}));rec.confirmed=rec.confirmed.filter(id=>checklist.some(c=>c.id===id));rec.failed=refused.map(c=>c.id);rec.failedLabels=refused.map(c=>c.label);
    Object.assign(rec,{snagKey:job.activeSnag?.key||'',at:iso(),date:job.date,by:user.id,byName:user.name,fitter:job.fitter,ref:job.ref});
    if(rec.signed)rec.audit=require('./customer-signoff').audit(rec,job,checklist.length,iso());
    const done=rec.outcome==='clear'&&rec.signed;
    const patch={customerSignoffs:{[k]:rec},thankYouRequired:done};
    if(done)Object.assign(patch,{completionRecord:{at:iso(),customer:job.customer||{},rooms:job.rooms||{},lines:job.lines||{},estimatorVisits:job.pre||{},fitterWork:job.fitterWork||{},notes:job.notes||'',fitter:job.fitter||'',fitterDue:job.fitterDue||0,customerEvent:k},completionNotice:{at:iso(),reviewed:false,customerEvent:k},status:'done',doneAt:iso(),doneAs:'Fitted',ret:'',retWhy:'',signoff:{at:iso(),by:user.id,fitter:job.fitter,customerEvent:k}});
    else {
 const reason=rec.note||'Customer signature unavailable: '+rec.reason,w=structuredClone(job.fitterWork||{});
 w.issues||={};if(!refused.length)w.issues['signoff_'+k]={reason:'other',note:reason,state:'open',by:user.id,byName:user.name,at:iso(),approval:'not_required'};
   w.checks||={};for(const c of refused){w.checks[c.id]={state:'pending',note:'Customer says this is not finished',at:iso(),by:user.id};const key='check_'+c.id,prior=w.issues[key];if(!prior||prior.state==='resolved')w.issues[key]={reason:c.id==='services'?'safety':fwLib.reasons[c.id]?c.id:c.id.endsWith('_beading')?'beading':'other',note:c.label+': the customer says this is not finished',state:'open',by:user.id,byName:user.name,at:iso(),approval:'not_required'};}
 w.shopAttention=(rec.signed?'Fitting incomplete. The customer has been told not to pay the fitter until the return visit is done. ':'Fitting incomplete — do not collect fitting payment. ')+reason;w.version=(w.version||0)+1;
 Object.assign(patch,{ret:'needed',retWhy:reason,fitterWork:w});
 }
    save(d,patch,user,done?'Customer signed off the fitting.':'Customer visit needs shop follow-up: '+(rec.note||rec.reason));
    return {ok:true,completed:done,failed:rec.failedLabels||[]}; } let thanksBusy=false;
  async function sendThanks(){
    if(thanksBusy)return;thanksBusy=true;
    try{for(const row of st.list('jobs')){
      const j=row.data;if(!j.thankYouRequired||j.status!=='done'||require('./fitter-work').completionProblems(j).length)continue;
      const event=Object.entries(j.customerSignoffs||{}).sort((a,b)=>a[1].at.localeCompare(b[1].at)).at(-1);if(!event||event[1].outcome!=='clear'||!event[1].signed)continue;
      const d=storeLib.docPath('jobs/'+row.id),issue=msg=>{if(j.thankYouIssue!==msg)save(d,{thankYouIssue:msg},SYSTEM,null);};
      const rev='thanks:'+event[0],existing=Object.values(j.msgs||{}).find(m=>m.rev===rev&&m.channel==='email');
      if(existing){issue(['sent','delivered'].includes(existing.state)?'':existing.state==='failed'?'Thank-you email failed. Open Messages and retry.':existing.state==='unsure'?'Thank-you email may have sent. Check before retrying.':'Thank-you email is sending.');continue;}
      const to=String(j.customer?.email||'').trim().toLowerCase();
      if(!mail.validEmail(to)){issue('Add a customer email address for the thank-you email.');continue;}
      const review=String(st.getDoc('settings/main').data?.words?.reviewUrl||'').trim();
      const reviewText=/^https:\/\/[^\s]+$/.test(review)?'Leave a review here: '+review+'\nYou can also find Innovation Flooring Direct on Facebook to leave a review or recommendation.':'If you would like to share your experience, please search for Innovation Flooring Direct on Google and Facebook and leave an honest review or recommendation.';
      const feedbackUrl=o.feedback.issue({...j,id:row.id},event[0]);
      let copyBlock='';try{const url=o.signoffCopy&&o.signoffCopy.issue(row.id,event[0]),n=(event[1].confirmed||[]).length;if(url)copyBlock='\n\nYour signed copy\nSigned off at '+require('./signoff-copy').when(event[1].at)+' in the name of '+String(event[1].name||'').replace(/\s+/g,' ').trim()+'.'+(n?' You checked '+n+' item'+(n===1?'':'s')+' with your fitter.':'')+'\nView your signed copy: '+url+'\nIf you did not check and sign this yourself, call the shop on 0141 952 5200.';}catch(e){copyBlock='';}
      const r=event[1],body='Hello '+(j.customer?.name||'there')+',\n\nThank you for choosing Innovation Flooring Direct and welcoming our fitter into your home.\n\nJob reference: '+(j.ref||row.id)+'\n'+(r.outcome==='issues'?'We have recorded the following for our shop team to follow up:\n'+r.note:r.signed?'Your visit has been signed off. We hope you enjoy your new floor.':'Your fitter has recorded the visit. The shop will follow up because customer sign-off was unavailable: '+r.reason)+copyBlock+'\n\nRate your fitter privately: '+feedbackUrl+'\nTell our shop team what went well and what we can improve.\n\nIf there is anything else we can help with, please call 0141 952 5200.\n\nWe welcome your honest feedback about your experience. '+reviewText+'\n\nThank you again for your business.\nInnovation Flooring Direct';
      try{await msgSend({jobId:row.id,key:'thanks-'+crypto.createHash('sha256').update(row.id+'|'+event[0]).digest('hex').slice(0,40),kind:'other',channel:'email',to,subject:'Thank you from Innovation Flooring Direct · '+(j.ref||row.id),body,rev,byName:'The system'},SYSTEM);issue('');}catch(e){issue(e.message||'Thank-you email could not be sent.');}
    }}finally{thanksBusy=false;}
  }
  /* ---------- proof of delivery: photo, the customer's name and signature, the job completed, a thank-you email ---------- */
  async function deliveryComplete(b,user){
    if(!['owner','shop'].includes(user.role))throw err(403,'forbidden','Only shop staff can sign off a delivery.');
    const {d,job}=jobOf(b.jobId);if(job.deliveryProof)return {ok:true,duplicate:true,completed:job.status==='done'};
    if(job.type!=='Delivery'||job.status!=='open')throw err(409,'delivery','This is not an open delivery. Refresh the job.');
    if(job.date&&job.date>iso().slice(0,10))throw err(409,'delivery','This delivery is booked for '+job.date+'. It can only be signed off on the day.');
    const rec=require('./delivery-proof').validate(b,id=>!!(o.assetExists&&o.assetExists(id)));
    const check=L.canComplete(job);if(check.why.length)throw err(409,'held','The delivery cannot be completed yet: '+check.why.join(' '));
    Object.assign(rec,{at:iso(),by:user.id,byName:user.name});
    save(d,{deliveryProof:rec,status:'done',completedAt:iso(),completionRecord:{at:iso(),customer:job.customer||{},lines:job.lines||{},notes:job.notes||'',delivery:rec}},user,'Delivered. Signed for by '+rec.name+', '+rec.photos.length+' photo'+(rec.photos.length===1?'':'s')+'. Recorded by '+user.name+'.'+(rec.note?' Note: '+rec.note:''));
    broadcast('jobs');
    /* the thank-you email: sent now; if there is no address, the job says so */
    const j=jobOf(b.jobId).job,to=String(j.customer?.email||'').trim().toLowerCase();let thanks='none';
    if(mail.validEmail(to)){const review=String(st.getDoc('settings/main').data?.words?.reviewUrl||'').trim();
      try{const m=await msgSend({jobId:b.jobId,key:'dthanks-'+crypto.createHash('sha256').update(String(b.jobId)).digest('hex').slice(0,40),kind:'other',channel:'email',to,subject:'Thank you from Innovation Flooring Direct · '+(j.ref||b.jobId),body:require('./delivery-proof').thanks(j,rec,/^https:\/\/\S+$/.test(review)?review:''),rev:'delivery-thanks:'+b.jobId,byName:'The system'},SYSTEM);thanks=m&&m.state||'sent';}
      catch(e){thanks='failed';save(d,{thankYouIssue:e.code==='test_mode'?'':'Thank-you email could not send: '+(e.message||'')},SYSTEM,null);}}
    else save(d,{thankYouIssue:'No customer email address, so the thank-you email could not go. Add it with Edit details and send it from Messages.'},SYSTEM,null);
    return {ok:true,completed:true,thanks};
  }
  /* ---------- the plain record routes may not reach round these rules ---------- */
  function guardJobWrite(d, data, isSet, user){
    const cur = st.getDoc(d.path), same = (a, b) => JSON.stringify(a || {}) === JSON.stringify(b || {});
    if(data&&(isSet||Object.hasOwn(data,'shelvedHistory'))&&!same(cur.data?.shelvedHistory,data.shelvedHistory))throw err(409,'use_command','Use Shelved on the order to record where it is.');
    if(data&&(isSet||Object.hasOwn(data,'deliveryProof'))&&!same(cur.data?.deliveryProof,data.deliveryProof))throw err(409,'use_command','A proof of delivery is kept as it was signed.');
    if(data&&(isSet||Object.hasOwn(data,'collectionReceipt'))&&!same(cur.data?.collectionReceipt,data.collectionReceipt))throw err(409,'use_command','Collection receipts are retained with the original payment and handover record.');
    if(data?.status==='done'&&cur.data?.type==='Delivery'&&cur.data.status!=='done')throw err(409,'use_command','A delivery is completed with its photo and the customer’s signature. Use Mark as delivered on the job.');
    if(data?.status==='done'&&cur.data?.type==='Collection'&&cur.data.status!=='done')throw err(409,'use_command','Use Confirm collection to record payment and send the receipt.');
    if(data&&(isSet||Object.hasOwn(data,'componentCutting'))&&!same(cur.data?.componentCutting,data.componentCutting))throw err(409,'use_command','Use the scoped practice approval action.');
    if(data&&(isSet||Object.hasOwn(data,'cuttingApproval'))&&!same(cur.data?.cuttingApproval,data.cuttingApproval))throw err(409,'use_command','Use shop cutting-plan approval.');
    if(data&&(isSet||Object.hasOwn(data,'completionNotice'))&&!same(cur.data?.completionNotice,data.completionNotice))throw err(409,'use_command','Completion alerts are reviewed through the shop action.');
    for(const field of ['customerFeedback','snagHistory','activeSnag'])if(data&&(isSet||Object.hasOwn(data,field))&&!same(cur.data?.[field],data[field]))throw err(409,'use_command','Snag history is retained through shop snag actions.');
    if(data&&(isSet||Object.hasOwn(data,'completionRecord'))&&!same(cur.data?.completionRecord,data.completionRecord))throw err(409,'use_command','The completed job record is kept unchanged.');
    if(data&&(isSet||Object.hasOwn(data,'visitMoves'))&&!same(cur.data?.visitMoves,data.visitMoves))throw err(409,'use_command','Estimator move history is recorded by the system.');
    const previous=cur.exists?cur.data:{}, proposed=isSet?data:storeLib.merge(JSON.parse(JSON.stringify(previous)),data);
    if(!same(previous.invoice,proposed.invoice))throw err(409,'use_command','Invoices are issued through Quotes & invoices and cannot be overwritten.');
    /* a roll end is one piece: a job cannot take one that is off the stock list or already on another job */
    if(o.rollEnds)o.rollEnds.guardJob(d.id,cur.exists?previous:null,proposed);
    /* ---------- nothing is moved or cancelled without a record, and the record is kept for good ----------
       A move written by the shop's screens says who asked and why. Anything that moves a booking or cancels a visit
       without one is written down here anyway, marked as having no reason, so it still shows on the job. What is
       already in a job's history, or in its record of moves, can be added to but never changed or taken out. */
    {const was=previous.moves||{},next=proposed.moves||{},wasLog=previous.log||{},nextLog=proposed.log||{};
     for(const k of Object.keys(was))if(!same(was[k],next[k]))throw err(409,'move_history','The record of a moved or cancelled booking cannot be changed or removed.');
     for(const k of Object.keys(wasLog))if(!same(wasLog[k],nextLog[k]))throw err(409,'history_kept','A job’s history cannot be changed or removed.');
     const fresh=Object.keys(next).filter(k=>!Object.hasOwn(was,k)).map(k=>next[k]);
     for(const m of fresh){const bad=L.moveProblem(m);if(bad)throw err(400,'move_reason',bad);}
     if(cur.exists&&previous.status==='open'&&data){
      const found=[],day=x=>L.validISO(x);
      for(const [k,v] of Object.entries(previous.pre||{})){if(!v||v.status!=='booked'||!day(v.date))continue;const n=proposed.pre?.[k],what=L.visitName(v.kind);
       if(!n||n.status==='cancelled'){if(proposed.status!=='cancelled')found.push({kind:'cancel',what,visitId:k,from:v.date,fromWho:v.who||''});continue;}
       if(n.status!=='booked')continue;
       if(day(n.date)&&n.date!==v.date)found.push({kind:'move',what,visitId:k,from:v.date,to:n.date,fromWho:v.who||'',toWho:n.who||'',fromSlot:v.slot||'',toSlot:n.slot||''});
       else if((n.who||'')!==(v.who||''))found.push({kind:'reassign',what,visitId:k,from:v.date,to:n.date,fromWho:v.who||'',toWho:n.who||''});}
      const job=previous.type||'Fitting';
      if(proposed.status==='open'&&day(previous.date)&&day(proposed.date)&&previous.date!==proposed.date)found.push({kind:'move',what:job,from:previous.date,to:proposed.date,fromWho:previous.fitter||'',toWho:proposed.fitter||''});
      else if(proposed.status==='open'&&day(previous.date)&&previous.date===proposed.date&&previous.fitter&&proposed.fitter&&previous.fitter!==proposed.fitter)found.push({kind:'reassign',what:job,from:previous.date,to:proposed.date,fromWho:previous.fitter,toWho:proposed.fitter});
      const covers=(m,c)=>(m.visitId||'')===(c.visitId||'')&&(c.kind==='cancel'?m.kind==='cancel':m.kind!=='cancel'&&(m.to||'')===(c.to||''));
      for(const c of found){if(fresh.some(m=>covers(m,c)))continue;
       const id='auto'+crypto.randomBytes(6).toString('hex'),at=new Date(now()).toISOString(),rec={at,by:user?.id||'',byName:user?.name||'',auto:true,asked:'',reason:'',...c};
       data.moves={...(data.moves||{}),[id]:rec};data.log={...(data.log||{}),['mv'+id]:{at,by:user?.id||'',text:L.moveText(rec),kind:'move',asked:c.kind==='cancel'?'cancel-none':''}};}
     }
    }
    if(!same(previous.acceptanceNotifications,proposed.acceptanceNotifications))throw err(409,'use_command','Acceptance notifications are recorded by the system.');
    if(!same(previous.customerAcceptance,proposed.customerAcceptance))throw err(409,'use_command','Online acceptance is recorded through the customer confirmation link.');
    if(proposed.diary&&proposed.type==='Fitting'&&(!previous.diary||proposed.fitter!==previous.fitter||proposed.date!==previous.date)&&L.herringboneInspection(proposed).blocked)throw err(409,'inspection_required',L.herringboneInspection(proposed).reason);
    if(proposed.diary && !previous.diary && L.balanceOf(proposed)>0.004)throw err(409,'materials_unpaid','Materials must be paid in full before booking. Still to pay the shop: '+L.money(L.balanceOf(proposed))+'.');
    if(data.accepted)require('./distant-measures').assertQuote(proposed,L.quoteOf(proposed));
    if(data.accepted&&L.quoteOf(proposed)?.incomplete)throw err(409,'quote_incomplete','Complete the whole-job quote before accepting.');
    if(proposed.cuttingSpec&&data.accepted&&(!L.cuttingApproved(proposed)||L.quoteOf(proposed)?.cuttingApproval!==proposed.cuttingApproval.signature))throw err(409,'cutting_approval','Approve and reprice the current cutting plan before accepting.');
    const acceptedQuote=proposed.quotes?.[proposed.accepted?.q];if(data.accepted&&acceptedQuote?.charges&&acceptedQuote.charges.orderType!==proposed.type)throw err(409,'quote_order_type','Review the quote for this order type before accepting; delivery and arrangement charges must match.');
    // Check every new assignment, including tentative dates, moved diary jobs and preliminary visits.
    // An existing clash stays editable so staff can resolve it without losing the job.
    if(proposed.status==='open'){
      const {off}=diaryContext(), key=c=>JSON.stringify([c.who,c.date,c.v||'']);
      const old=new Set(previous.status==='open'?L.offClashes(previous,off).map(key):[]);
      const clashes=L.offClashes(proposed,off).filter(c=>!old.has(key(c)) || (!previous.diary&&proposed.diary));
      if(clashes.length)throw err(409,'person_unavailable',clashes.map(c=>c.who+' cannot work on '+c.date+'. Choose another day or someone else.').join(' '));
    }
    /* a runner's final fit and a Gripfill visit keep their distance: a new breach is refused, an old one stays editable */
    if(proposed.status==='open'){const was=new Set(previous.status==='open'?L.stagedDateProblems(previous):[]),bad=L.stagedDateProblems(proposed).filter(t=>!was.has(t));if(bad.length)throw err(409,'staged_visits',bad[0]);}
    require('./distant-measures').guard(cur.exists?previous:null,proposed);
    require('./fitting-teams').guard(st,previous,{...proposed,id:d.id},data);
    if(data&&(isSet||Object.hasOwn(data,'fitterWork'))&&!same(cur.data?.fitterWork,data.fitterWork))throw err(409,'use_command','Fitter checklists and return visits are saved through the fitter work actions.');
    if(data&&(isSet||Object.hasOwn(data,'customerSignoffs'))&&!same(cur.data?.customerSignoffs,data.customerSignoffs))throw err(409,'use_command','Customer signatures are saved through customer sign-off and cannot be edited.');
    if(data?.status==='done'&&(cur.data||data).type==='Fitting'&&cur.data?.status!=='done')throw err(409,'use_command','Use customer sign-off to complete this fitting.');
    if (!cur.exists){
      if(data?.walkin)Object.values(data.rooms||{}).forEach(r=>require('./walkin-measures').validateRoom(r));
      /* a new job: it cannot arrive already carrying messages, a cut piece, or (for a sale made in the shop) more paid than it comes to */
      if (data && data.msgs && Object.keys(data.msgs).length) throw err(409, 'use_command', 'Messages are recorded by the system when they are sent.');
      const nl = (data && data.lines) || {};
      if (Object.keys(nl).some(k => nl[k] && nl[k].unit === 'm' && nl[k].picked)) throw err(409, 'use_command', 'Carpet is marked as cut through the cutting screen, which checks nothing is holding the job.');
      if (data && data.source === 'shop' && L.paidOf(data) > L.shopTotal(data) + 0.004) throw err(409, 'overpayment', 'The payment is more than the sale comes to.');
      return;
    }
    const before = cur.data, after = isSet ? data : storeLib.merge(JSON.parse(JSON.stringify(before)), data);
    if(after.diary&&!before.diary&&after.type==='Fitting')data.fittingSheetRequired=true;
    if(after.diary && !before.diary){const {off,ctx}=diaryContext(), check=L.canConfirmDiary({...after,id:d.id},off,ctx);if(!check.ok)throw err(409,'diary_held',check.why.join(' '));}
    if(before.diary && data.diary===false) data.diaryAuto=false;
    if (!same(before.pay, after.pay)) throw err(409, 'use_command', 'Payments are recorded through the payment screen, so they are checked and cannot be entered twice.');
    if (!same(before.msgs, after.msgs)) throw err(409, 'use_command', 'Messages are recorded by the system when they are sent.');
    const bl = before.lines || {}, al = after.lines || {};
    Object.keys(al).forEach(k => { const a = al[k], b = bl[k]; if (a && a.unit === 'm' && a.picked && !(b && b.picked)) throw err(409, 'use_command', 'Carpet is marked as cut through the cutting screen, which checks nothing is holding the job.'); });
  }
  function guardSettings(d, data, isSet, user){
    const cur = st.getDoc(d.path);
    [['msgs', 'Only the owner can change who messages may go to.'], ['words', 'Only the owner can change the standard wording on customer messages.'], ['prices', 'Only the owner can change the price list.']].forEach(x => {
      const before = (cur.exists && cur.data[x[0]]) || {}, after = isSet ? (data[x[0]] || {}) : (data[x[0]] ? storeLib.merge(JSON.parse(JSON.stringify(before)), data[x[0]]) : before);
      if (JSON.stringify(before) !== JSON.stringify(after) && user.role !== 'owner') throw err(403, 'forbidden', x[1]);
    });
  }

  const invoices=require('./invoice').make({st,L,now,broadcast});
  const cutting=require('./cutting-approval').make({L,jobOf,save,now});
  const amend=require('./order-amend').make({L,st,jobOf,save,now});
  function trialAccept(b,user){
    const {d,job}=jobOf(b.jobId),q=L.quoteOf(job);
    if(user.role!=='owner'||job.id!=='ZZ-MEASURE-COMBINED-esttrial_'+user.id||job.test!==true||!L.cuttingApproved(job)||job.customerAcceptance?.rev!==q?.k)throw err(403,'trial_only','Only the owner’s accepted measured practice job can use this stock-free trial.');
    if(job.accepted)return {ok:true,duplicate:true};
    if(Object.keys(job.pay||{}).length||Object.keys(job.drafts||{}).length||L.linesOf(job).some(l=>l.variantId||l.hold&&l.hold!=='none'))throw err(409,'trial_only','This trial already has stock or payment records.');
    const lines=Object.fromEntries(Object.keys(job.lines||{}).map(k=>[k,{gone:true}]));
    q.supply.groups.forEach((g,i)=>{lines['trial_floor_'+i]={title:'TEST ONLY — '+L.briefOf(job).choices.find(c=>c.k===g.choice)?.title,qty:Math.round(g.cut*10),unit:'m',w:g.w,cuts:g.cuts,rooms:g.names.join(', '),hold:'stock',state:'allocated',bay:'TEST-BAY',picked:false,checked:false,cuttingApproval:job.cuttingApproval.signature};});
    L.quoteNeeds(job,q).filter(n=>n.kind==='pick').forEach((n,i)=>{lines['trial_acc_'+i]={title:'TEST ONLY — '+n.label,qty:n.qty,unit:n.unit,hold:'stock',state:'allocated',bay:'TEST-BAY',picked:false,checked:false};});
    const parts=L.quoteParts(q),at=iso();
    save(d,{type:'Fitting',lines,total:parts.total,fitterDue:parts.fitTotal,sizeCheck:'verified',review:{on:false},accepted:{at,q:q.k,total:parts.total,by:user.id,byName:'TEST ONLY',type:'Fitting'},pay:{trial_materials:{at,amount:parts.shopTotal,method:'TEST ONLY — simulated bank transfer',kind:'payment',by:user.id,byName:'TEST ONLY',note:'Fictional workflow test. No money received.'}},fitter:user.name+' - fitter trial',fitterId:'trial_'+user.id,diary:false,diaryAuto:true},user,'TEST ONLY: accepted order and simulated materials payment. Assigned to owner fitter trial; approved cuts and accessories sent to warehouse lists. No Shopify stock or real money affected.');return {ok:true};
  }
  function trialFeeAccept(b,user){
    const {d,job}=jobOf(b.jobId),q=L.quoteOf(job),parts=L.quoteParts(q||{});
    if(user.role!=='owner'||job.id!=='cmwggd6hcrsm6ke'||job.test!==true||!/^ZZ TEST David/.test(job.customer?.name||'')||q?.charges?.version!==1)throw err(403,'trial_only','This is only available for the owner’s isolated fee practice quote.');
    if(job.accepted){if(job.accepted.q!==q.k)throw err(409,'trial_changed','The accepted practice quote has changed.');return {ok:true,duplicate:true,shopTotal:L.shopTotal(job),fitterDue:L.fitterDue(job),total:job.total};}
    if(job.diary||job.orderId||Object.keys(job.drafts||{}).length||Object.keys(job.pay||{}).length||L.linesOf(job).length)throw err(409,'trial_only','This practice job must have no stock, order, diary booking or payment records.');
    if(parts.fitTotal!==440||parts.shopTotal!==707.16||parts.total!==1147.16||q.lines.filter(l=>l.key==='arrangement').length!==1||q.lines.filter(l=>l.key==='delivery').length!==1)throw err(409,'trial_changed','Review the expected practice quote amounts before accepting.');
    const at=iso(),lines={};
    (q.packs?.groups||[]).forEach((g,i)=>{lines['trial_packs_'+i]={title:'TEST ONLY — '+g.title,qty:g.packs,unit:'packs',cov:g.cov,rooms:g.names.join(', '),hold:'none',state:'unallocated',price:0};});
    L.quoteNeeds(job,q).forEach((n,i)=>{lines['trial_quote_'+i]={title:n.label,qty:n.qty,unit:n.unit,rooms:n.rooms||'',kind:n.kind,hold:'none',price:n.price,practice:true};});
    save(d,{lines,total:parts.total,fitterDue:parts.fitTotal,accepted:{at,q:q.k,total:parts.total,by:user.id,byName:'TEST ONLY',type:'Fitting',packs:q.packs||null,practice:true},diary:false,diaryAuto:false},user,'TEST ONLY: accepted fee practice quote. Shop '+L.money(parts.shopTotal)+', fitter '+L.money(parts.fitTotal)+'. No Shopify stock, payment or diary booking changed.');
    return {ok:true,shopTotal:parts.shopTotal,fitterDue:parts.fitTotal,total:parts.total};
  }
  function reviewCompletion(b,user){const {d,job}=jobOf(b.jobId);if(!['owner','shop'].includes(user.role))throw err(403,'forbidden','Only the shop can review completion.');if(job.status!=='done'||!job.completionNotice)throw err(409,'completion','No completed fitting is awaiting review.');if(job.completionNotice.reviewed)return {ok:true,duplicate:true};save(d,{completionNotice:{reviewed:true,reviewedAt:iso(),reviewedBy:user.id}},user,'Shop reviewed completed fitting and customer sign-off.');return {ok:true};}
  async function resendThanks(b,user){const {job}=jobOf(b.jobId);if(job.status!=='done'||require('./fitter-work').completionProblems(job).length)throw err(409,'unfinished','Complete all work and customer sign-off before sending thanks.');const event=Object.entries(job.customerSignoffs||{}).sort((a,b)=>a[1].at.localeCompare(b[1].at)).at(-1);if(!event)throw err(409,'thanks','No customer visit sign-off is recorded.');const original=L.msgsOf(job).filter(m=>m.rev==='thanks:'+event[0]&&m.channel==='email').at(-1);if(!original||!['sent','delivered'].includes(original.state))throw err(409,'thanks','Wait for the automatic thank-you email, or retry its failed message.');return msgSend({jobId:b.jobId,key:b.key,kind:'other',channel:'email',to:job.customer?.email,subject:original.subject,body:original.body.includes('/feedback/')?original.body:original.body+'\n\nRate your fitter privately: '+o.feedback.issue(job,event[0])+'\nTell our shop team what went well and what we can improve.',rev:original.rev,again:true,byName:user.name},user);}
  function reopenSnag(b,user){
    if(!['owner','shop'].includes(user.role))throw err(403,'forbidden','Only shop staff can reopen a completed job.');
    const {d,job}=jobOf(b.jobId),k=String(b.key||''),note=clean(b.note,1000);
    if(!KEY.test(k)||note.length<5)throw err(400,'snag','Explain the customer call and work needed.');
    if(job.snagHistory?.[k])return {ok:true,duplicate:true};
    if(job.status!=='done'||job.type!=='Fitting')throw err(409,'snag','Choose a completed fitting job.');
    const at=iso(),w=structuredClone(job.fitterWork||{});w.issues||={};w.checks||={};
    w.issues[k]={reason:'snag',note,state:'open',by:user.id,byName:user.name,at,approval:'not_required'};
    for(const c of require('./fitter-work').view(job).checks)w.checks[c.id]={state:'pending',note:'Recheck on snagging visit'};
    w.version=(w.version||0)+1;w.purpose='return';w.shopAttention='Customer called: '+note;
    save(d,{status:'open',diary:true,diaryAuto:false,ret:'needed',retWhy:note,thankYouRequired:false,thankYouIssue:'',fittingSheetRequired:false,fitterWork:w,activeSnag:{key:k,at,lineKeys:Object.keys(job.lines||{})},snagHistory:{[k]:{at,by:user.id,byName:user.name,note,previousDate:job.date,completionRecord:job.completionRecord||{},signoff:job.signoff||{},doneAt:job.doneAt||''}}},user,'Shop reopened completed job for snagging: '+note+'. Original signature, stock and payments retained.');
    return {ok:true};
  }
  function walkinReview(b,u){if(!["owner","shop"].includes(u.role))throw err(403,"forbidden","Only shop staff can review a walk-in quote.");const {d,job}=jobOf(b.jobId);if(!job.walkin||job.accepted||job.status!=='open')throw err(409,'walkin','Choose an unaccepted walk-in estimate.');const q=L.quoteOf(job);if(!q)throw err(409,'walkin','Save and review the quote first.');const supply=L.supplyPlan({...job,cuttingApproval:null});if(supply.problems.length||JSON.stringify(q.supply)!==JSON.stringify(supply))throw err(409,'walkin','Review the current carpet cuts and prices first.');const signature=crypto.createHash('sha256').update(JSON.stringify([L.cuttingInputKey(job),supply,q.k])).digest('hex');const approval={inputKey:L.cuttingInputKey(job),signature,supply,plan:supply.plan||null,at:iso(),by:u.id,byName:u.name,provisional:true};save(d,{cuttingApproval:approval,quotes:{[q.k]:{cuttingApproval:signature}}},u,'Reviewed separate room cuts for provisional walk-in quote. Customer measurements remain unverified; no stock reserved.');return {ok:true,cuttingApproval:approval,quote:{...q,cuttingApproval:signature}};}
  const collections=require('./collection').make({st,L,now,jobOf,save,pay,msgSend});
  const quoteNotices=require('./quote-notice').make({st,L,send:msgSend,now});
  const table = {'delivery.complete':deliveryComplete,'collection.complete':collections.complete,'walkin.review':walkinReview,'feedback.review':(b,u)=>o.feedback.review(b,u),'snag.reopen':reopenSnag,'thanks.resend':resendThanks,'completion.review':reviewCompletion,'invoice.create':invoices.create,'cutting.configure':cutting.configure,'cutting.preview':cutting.preview,'cutting.approve':cutting.approve,'order.amend':amend.apply,'order.amend.check':amend.check,'cut':cut, 'pay':pay, 'msg.send':msgSend, 'msg.retry':msgRetry, 'msg.check':msgCheck, 'msg.resolve':msgResolve, 'msg.manual':(b, u) => msgNote(b, u, 'manual'), 'msg.prepared':(b, u) => msgNote(b, u, 'prepared')};
  table['lvtborder.practice']=async(b,u)=>{const r=require('./lvt-border-practice').create({st,L,user:u,now});broadcast('jobs');const q=L.quoteOf(r.job);return {...r,job:undefined,result:await msgSend({jobId:r.id,key:'lvtborder_practice_v2',kind:'quote',rev:q.k,channel:'email',to:'David@innovationflooringdirect.com',subject:'Your practice herringbone and border quotation',body:L.quoteMessage(r.job,q,{name:'Innovation Flooring Direct',email:'sales@innovationflooringdirect.com',phone:'0141 952 5200'}),byName:u.name||'David'},u)};};
  table['plan.preview']=async(b,u)=>{if(u.role!=='owner')throw err(403,'forbidden','Owner preview only.');const {job}=jobOf(b.jobId);const body=['Hi David,','Thank you for choosing Innovation Flooring Direct. This is your practice booking email — no real appointment or payment has been created.','Your job confirmation','Reference: '+job.ref,'Fitting date: To be agreed — practice preview','Arrival: Your fitter will text your time slot by 12 noon the day before.','Your flooring and agreed work',...L.roomsOf(job).map(r=>'- '+r.name+': '+(L.choiceOf(job,r)?.title||'Product to confirm')),'Payment','Practice preview only — your agreed payment details appear here on a real booking.','Before we arrive','- Please clear rooms and arrange uplift/disposal unless agreed with the shop.','Helpful fitting information','Please check the flooring listed above matches your choices.','We look forward to helping you enjoy your new floors.','sales@innovationflooringdirect.com','0141 952 5200'].join('\n');return msgSend({jobId:job.id,key:b.key,kind:'other',rev:'booking-preview:'+b.key,channel:'email',to:'David@innovationflooringdirect.com',subject:'Your flooring plan — booking email preview',body,byName:u.name},u);};
  table['acceptance.notify']=notifyAcceptance;
  table['trial.accept']=trialAccept;
  table['trial.fees.accept']=trialFeeAccept;
  async function run(name, body, user){
    const fn = table[name]; if (!fn) throw err(404, 'not_found', 'That is not something this system does.');
    return fn(body || {}, user);
  }
  function status(){ const c = msgSettings(); return {email:!!mailer.ready, emailFrom:mailer.from || '', sms:!!texter.ready, testOnly:c.testOnly, allow:c.allow.length}; }
  return { run, status, start, stop, guardJobWrite, guardSettings, poll, reconcile, customerSignoff, lateDeliveries:sendLateDeliveryAlerts, planCuts:planCutsAutomatically, movedNotices:id=>sendMovedNotices(id).catch(e=>log('moved-date notice failed: '+(e&&e.message))), measureBooked:id=>sendMeasureBooked(id).catch(e=>log('measure booked email: '+(e&&e.message||e))), saleBooked:id=>sendSaleBooked(id).catch(e=>log('sale booked email: '+(e&&e.message||e))) };
}
module.exports = { make };
