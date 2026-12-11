'use strict';
/* A stair runner is fitted over two visits (template, then the final fit at least 4 days later, with the stitching
   in between) at a fixed charge per visit, and a carpet going on concrete needs the gripper glued down with Gripfill
   on a visit before the fitting, charged per area. Made-up customer and sizes throughout. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { create } = require('../server'), { docPath } = require('../lib/store'), Stairs = require('../lib/walkin-stairs');
const shop = {id:'s1', name:'Shop', role:'shop'};
const clone = o => JSON.parse(JSON.stringify(o));
const STAIR = {count:13, width:{unit:'cm', value:'90', inches:''}, run:{unit:'cm', value:'45', inches:''}, coverage:'runner', finish:'whipping', runnerWidth:{unit:'cm', value:'69', inches:''}, turns:[]};
const spec = extra => Object.assign({floor:'carpet', fitting:true, underlay:true, gripper:true, bars:{cc:0, cf:0, ff:0}}, extra || {});
function job(change){
  const j = {status:'open', type:'Fitting', ref:'T-1', customer:{name:'ZZ TEST Runner', phone:'07000000000', address:'1 Test Street', postcode:'G81 1XP'}, fitter:'Tess', date:'', diary:false, sizeCheck:'fitter',
    brief:{choices:[{k:'c', title:'Test Twist · Silver', type:'Carpet roll', unit:'m', w:4}], rooms:[]},
    rooms:{stairs:Object.assign({n:1, name:'Stairs', want:'c', source:'shop', status:'unverified', spec:spec()}, Stairs.room(clone(STAIR), 'Stairs'))}, pre:{}};
  if (change) change(j); return j;
}
const bedroom = extra => Object.assign({n:2, name:'Bedroom', want:'c', len:4, wid:3, area:12, source:'shop', status:'unverified', spec:spec()}, extra || {});
function boot(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-staged-')), app = create({env:{DATA_DIR:dir, SESSION_PEPPER:'test'}, log:() => {}, pollMs:3600000});
  return {app, L:app.rules, put(id, j){ app.store.setDoc(docPath('jobs/' + id), j); return j; }, close(){ app.close(); fs.rmSync(dir, {recursive:true, force:true}); }};
}
const visit = (kind, date, extra) => Object.assign({kind, who:'Tess', date, slot:'', n:1, status:'booked', at:'2026-12-01T09:00:00.000Z'}, extra || {});

test('a runner is charged as two visits at the fixed rate, not as carpet fitting by the metre', () => {
  const s = boot(); try {
    const L = s.L, j = job(), c = L.catalogue(j, {}, {});
    assert.equal(c.runnerTemplate.amount, 100); assert.equal(c.runnerFit.amount, 100);
    assert.equal(c.fitting, undefined);                                                // the stairs are not also charged by area
    const keys = L.quoteRows(j, {}).map(r => r.key);
    assert.ok(keys.includes('runnerTemplate') && keys.includes('runnerFit')); assert.ok(!keys.includes('fitting'));
    const rows = L.quoteRows(j, {}).filter(r => /^runner(Template|Fit)$/.test(r.key));
    assert.equal(L.quoteParts({lines:rows.map(r => ({key:r.key, label:r.label, price:100}))}).fitTotal, 200);   // both visits are the fitter's money
    assert.equal(L.catalogue(j, {runnerVisit:120}, {}).runnerFit.amount, 120);          // the owner's price list is used
    const supply = job(x => { x.rooms.stairs.spec.fitting = false; });
    assert.equal(L.catalogue(supply, {}, {}).runnerTemplate, undefined);               // supply only: no visits charged
  } finally { s.close(); }
});

test('other carpet on the job keeps its own fitting charge, and concrete adds the Gripfill visit per area', () => {
  const s = boot(); try {
    const L = s.L, j = job(x => { x.rooms.bed = bedroom({concrete:true}); x.rooms.bed2 = bedroom({n:3, name:'Back bedroom', concrete:true}); x.rooms.hall = bedroom({n:4, name:'Hall'}); }), c = L.catalogue(j, {}, {});
    assert.equal(c.runnerTemplate.amount, 100);
    assert.equal(c.gripfill.amount, 60);                                               // two concrete areas at £30
    assert.match(c.fitting.text, /Carpet fitting, 36/);                                // three rooms of 12 m², the stairs left out
    assert.match(L.quoteRows(j, {}).find(r => r.key === 'gripfill').note, /2 areas on concrete: Bedroom, Back bedroom/);
    assert.equal(L.quoteParts({lines:[{label:L.quoteRows(j, {}).find(r => r.key === 'gripfill').label, price:60}]}).fitTotal, 60);
    const laminate = job(x => { x.rooms = {k:bedroom({name:'Kitchen', concrete:true, spec:{floor:'flooring', fitting:true}})}; });
    assert.equal(L.catalogue(laminate, {}, {}).gripfill, undefined);                   // only carpet has gripper to glue
  } finally { s.close(); }
});

test('the final fit waits for the template visit, the four days and the stitching', () => {
  const s = boot(); try {
    const L = s.L, j = job(x => { x.date = '2026-12-18'; });
    assert.deepEqual(L.stagedNeeds(j).template, true);
    assert.match(L.stagedProblems(j).join(' '), /no template visit is booked/);
    assert.match(L.canConfirmDiary(j, {}, {}).why.join(' '), /no template visit is booked/);
    j.pre.t = visit('template', '2026-12-15');
    assert.match(L.stagedDateProblems(j)[0], /at least 4 days after the template visit/);       // three days is refused
    j.pre.t.date = '2026-12-14';
    assert.deepEqual(clone(L.stagedDateProblems(j)), []);                                         // Monday to Friday is allowed
    assert.match(L.stagedProblems(j).join(' '), /Not marked done yet/);
    assert.ok(!L.checksOutstanding(j).some(t => /Findings not in/.test(t)));                      // it is not a measure
    assert.equal(L.preArrivalState(Object.assign({k:'t'}, j.pre.t), '2026-12-13'), 'na');
    Object.assign(j.pre.t, {status:'done', doneAt:'2026-12-14T15:00:00.000Z', doneBy:'Tess'});
    assert.match(L.stagedProblems(j).join(' '), /stitching is not marked done/);
    assert.match(L.canConfirmDiary(j, {}, {}).why.join(' '), /stitching is not marked done/);
    j.stitching = {doneAt:'2026-12-17T12:00:00.000Z', byName:'Workshop'};
    assert.deepEqual(clone(L.stagedProblems(j)), []);
    assert.deepEqual(clone(L.stagedProblems(Object.assign({}, j, {type:'Collection', pre:{}, stitching:null}))), []);   // nothing to visit when it is not fitted
  } finally { s.close(); }
});

test('concrete needs a Gripfill visit at least a day before the fitting, or it is done at a runner template visit', () => {
  const s = boot(); try {
    const L = s.L, j = job(x => { x.rooms = {bed:bedroom({concrete:true})}; x.date = '2026-12-18'; });
    assert.equal(L.stagedNeeds(j).gripfill, true);
    assert.match(L.stagedProblems(j).join(' '), /Concrete floor in Bedroom: no Gripfill visit is booked/);
    j.pre.g = visit('gripfill', '2026-12-18');
    assert.match(L.stagedDateProblems(j)[0], /at least a day before the fitting/);
    j.pre.g.date = '2026-12-17';
    assert.deepEqual(clone(L.stagedProblems(j)), []);                                             // booked the day before is enough to go in the diary
    const both = job(x => { x.rooms.bed = bedroom({concrete:true}); });
    assert.deepEqual(clone(L.stagedNeeds(both)), {template:true, gripfill:false, gripfillAtTemplate:true, areas:['Bedroom']});
  } finally { s.close(); }
});

test('the server refuses a day that breaks the gap, and leaves an old breach editable', () => {
  const s = boot(); try {
    const g = (id, patch) => s.app.commands.guardJobWrite(docPath('jobs/' + id), patch, false, shop);
    s.put('r', job(x => { x.date = '2026-12-18'; }));
    assert.doesNotThrow(() => g('r', {pre:{t:visit('template', '2026-12-14')}}));                // a one-area job, and no mileage check asked for
    assert.throws(() => g('r', {pre:{t:visit('template', '2026-12-16')}}), e => e.code === 'staged_visits' && /earliest final fit is/.test(e.message));
    s.put('r2', job(x => { x.date = '2026-12-18'; x.pre.t = visit('template', '2026-12-14'); }));
    assert.throws(() => g('r2', {date:'2026-12-17'}), e => e.code === 'staged_visits');
    assert.doesNotThrow(() => g('r2', {date:'2026-12-19'}));
    s.put('old', job(x => { x.date = '2026-12-15'; x.pre.t = visit('template', '2026-12-14'); }));
    assert.doesNotThrow(() => g('old', {notes:'Customer rang'}));                                // already too close: still editable so it can be put right
    s.put('c', job(x => { x.rooms = {bed:bedroom({concrete:true})}; x.date = '2026-12-18'; }));
    assert.throws(() => g('c', {pre:{g:visit('gripfill', '2026-12-18')}}), e => e.code === 'staged_visits');
    assert.doesNotThrow(() => g('c', {pre:{g:visit('gripfill', '2026-12-17')}}));
  } finally { s.close(); }
});

test('the fitter sees their own template and Gripfill visits on their page, and marks them done there', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-staged-page-')), codes = [];
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_MOBILE:'07700900001'}, now:() => Date.parse('2026-12-14T10:00:00Z'), sendText:async (to, body) => codes.push({to, body}), texter:{ready:false}, mailer:{ready:false}, log:() => {}, pollMs:3600000});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (url, cookie, body) => { const r = await fetch(base + url, {method:body ? 'POST' : 'GET', headers:{'x-ifd':'1', cookie:cookie || '', 'content-type':'application/json'}, body:body ? JSON.stringify(body) : undefined}); return {status:r.status, data:await r.json()}; };
  const login = async mobile => { await call('/api/login/code', null, {mobile}); const code = /code: (\d{6})/.exec(codes.at(-1).body)[1]; const r = await fetch(base + '/api/login/verify', {method:'POST', headers:{'x-ifd':'1', 'content-type':'application/json'}, body:JSON.stringify({mobile, code})}); assert.equal(r.status, 200); return r.headers.get('set-cookie').split(';')[0]; };
  const done = (cookie, b) => call('/api/appointments/work/stagedDone', cookie, b), get = id => app.store.getDoc('jobs/' + id).data;
  try {
    app.ensureUser('Tess', '07700900003', 'fitter'); app.ensureUser('Other', '07700900004', 'fitter');
    app.store.setDoc(docPath('jobs/run'), job(x => { x.date = '2026-12-18'; x.total = 900; x.rooms.stairs.concrete = true; x.pre.t = visit('template', '2026-12-14'); }));
    app.store.setDoc(docPath('jobs/con'), job(x => { x.ref = 'T-2'; x.rooms = {bed:bedroom({concrete:true})}; x.date = '2026-12-18'; x.pre.g = visit('gripfill', '2026-12-17'); }));
    const tess = await login('07700900003'), other = await login('07700900004'), owner = await login('07700900001');
    assert.equal((await call('/api/appointments', other)).data.staged.length, 0);                 // somebody else's visits are not shown
    const mine = (await call('/api/appointments', tess)).data.staged;
    assert.deepEqual(mine.map(x => [x.kind, x.date, x.canDone, x.needGlue]), [['template', '2026-12-14', true, true], ['gripfill', '2026-12-17', false, true]]);
    assert.match(mine[0].stairs[0].note, /13 straight steps/); assert.equal(mine[0].fitDate, '2026-12-18'); assert.deepEqual(mine[0].glue, ['Stairs']);
    assert.ok(!/total|price|900/i.test(JSON.stringify(mine)));                                    // no money on the fitter's page
    const body = {jobId:'run', visitId:'t', date:'2026-12-14', sizesOk:true, glued:false, note:'Bottom step is a bullnose'};
    assert.equal((await done(other, body)).status, 403);
    assert.equal((await done(tess, body)).status, 400);                                           // concrete stairs: the gripper has to be glued at this visit
    assert.equal((await done(tess, Object.assign({}, body, {date:'2026-12-15', glued:true}))).status, 409);
    assert.equal((await done(tess, Object.assign({}, body, {glued:true}))).status, 200);
    const j = get('run');
    assert.equal(j.pre.t.status, 'done'); assert.equal(j.pre.t.doneBy, 'Tess'); assert.equal(j.pre.t.glued, true); assert.equal(j.pre.t.notes, 'Bottom step is a bullnose');
    assert.equal(j.rooms.stairs.status, 'verified'); assert.equal(j.rooms.stairs.verVia, 't');
    assert.match(app.rules.stagedProblems(Object.assign({}, j)).join(' '), /stitching is not marked done/);   // the shop's next step
    assert.equal((await done(tess, Object.assign({}, body, {glued:true}))).data.duplicate, true);             // pressing twice changes nothing
    const g = {jobId:'con', visitId:'g', date:'2026-12-17', glued:true};
    assert.equal((await done(tess, g)).status, 409);                                              // not until the day
    assert.equal((await done(owner, g)).status, 200);                                             // the shop can record it for them
    assert.equal((await call('/api/appointments', tess)).data.staged.length, 0);
  } finally { await new Promise(r => app.server.close(r)); app.close?.(); fs.rmSync(dir, {recursive:true, force:true}); }
});
