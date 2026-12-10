'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto');
const store = require('../lib/store'), B = require('../lib/backup'), mail = require('../lib/mail'), fakeMail = require('../testkit/fake-mail');
const { create } = require('../server');

const tmp = n => fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-bk-' + n + '-'));
const hex = () => crypto.randomBytes(16).toString('hex');
/* a small shop: jobs, a payment, people, a live sign-in, two pictures and the trade side with an invoice PDF */
function shop(dir){
  const st = store.open(dir), now = new Date().toISOString();
  st.setDoc(store.docPath('jobs/j1'), {ref:'IFD-1', customer:{name:'Mrs Campbell'}, total:1147.16, pay:{a:{amount:500}}});
  st.setDoc(store.docPath('jobs/j2'), {ref:'IFD-2', customer:{name:'Mr Reid'}});
  st.setDoc(store.docPath('settings/main'), {prices:{glue:11, lvtGlue:5}});
  st.db.prepare('INSERT INTO users(id,name,mobile,role,active,created) VALUES(?,?,?,?,1,?)').run('u_owner', 'David', '+447700900001', 'owner', now);
  st.db.prepare('INSERT INTO sessions(hash,user,expires,created) VALUES(?,?,?,?)').run('secret-session', 'u_owner', Date.now() + 1e9, now);
  const pics = [];
  for (const [i, at] of ['2026-12-01T10:00:00.000Z', '2026-12-02T10:00:00.000Z'].entries()){
    const id = hex(), buf = crypto.randomBytes(3000 + i); fs.writeFileSync(path.join(dir, 'assets', id), buf);
    st.db.prepare('INSERT INTO assets(id,type,size,by,at) VALUES(?,?,?,?,?)').run(id, 'image/jpeg', buf.length, 'u_owner', at); pics.push({id, buf});
  }
  const tr = store.open(path.join(dir, 'trade')); tr.setDoc(store.docPath('invoices/t1'), {number:'F4T-1'}); tr.close();
  const pdf = hex(); fs.writeFileSync(path.join(dir, 'trade', 'assets', pdf), Buffer.from('%PDF-1.4 test'));
  fs.utimesSync(path.join(dir, 'trade', 'assets', pdf), new Date('2026-12-01T09:00:00Z'), new Date('2026-12-01T09:00:00Z'));
  return {st, pics, pdf};
}

test('a backup put back on an empty system gives the same records and pictures, without anyone\'s sign-in', () => {
  const a = tmp('a'), b = tmp('b'), {st, pics, pdf} = shop(a);
  st.setDoc(store.docPath('jobs/j3'), {ref:'IFD-3'});                     /* saved while the shop is open: still in the copy */
  const rec = B.records(a, {made:'x'}), batches = B.pictures(a, '', 15 * 1048576);
  st.close();
  assert.equal(zlib.gunzipSync(rec.gz).subarray(0, 13).toString(), 'manifest.json');
  assert.deepEqual({...rec.counts}, {jobs:3, settings:1});
  assert.equal(batches.length, 1); assert.equal(batches[0].count, 3);
  const r = B.stage(b, [rec.gz, ...batches.map(x => x.gz)]);
  assert.equal(r.records, true); assert.equal(r.pictures, 3); assert.equal(r.check.users, 1);
  assert.equal(store.open(b).list('jobs').length, 0, 'nothing changes until the restart');
  assert.equal(B.applyPending(b), true); assert.equal(B.applyPending(b), false);
  const back = store.open(b);
  assert.deepEqual(back.list('jobs').map(x => x.data.ref), ['IFD-1', 'IFD-2', 'IFD-3']);
  assert.equal(back.getDoc('jobs/j1').data.pay.a.amount, 500);
  assert.equal(back.getDoc('settings/main').data.prices.lvtGlue, 5);
  assert.equal(back.db.prepare('SELECT count(*) n FROM users').get().n, 1);
  assert.equal(back.db.prepare('SELECT count(*) n FROM sessions').get().n, 0, 'sign-ins are not carried over');
  for (const p of pics) assert.deepEqual(fs.readFileSync(path.join(b, 'assets', p.id)), p.buf);
  assert.equal(fs.readFileSync(path.join(b, 'trade', 'assets', pdf), 'utf8'), '%PDF-1.4 test');
  const tr = store.open(path.join(b, 'trade')); assert.equal(tr.getDoc('invoices/t1').data.number, 'F4T-1'); tr.close(); back.close();
});

test('putting a backup over existing records keeps the old ones aside', () => {
  const a = tmp('c'), b = tmp('d'); shop(a).st.close();
  const live = store.open(b); live.setDoc(store.docPath('jobs/old'), {ref:'OLD'}); live.close();
  B.stage(b, [B.records(a, {}).gz]); B.applyPending(b);
  const kept = fs.readdirSync(b).find(f => f.startsWith('before-restore-')); assert.ok(kept);
  const old = store.open(path.join(b, kept)); assert.equal(old.getDoc('jobs/old').data.ref, 'OLD'); old.close();
  const now = store.open(b); assert.equal(now.getDoc('jobs/old').exists, false); assert.equal(now.getDoc('jobs/j1').data.ref, 'IFD-1'); now.close();
});

test('only Floor Pilot backup files are accepted, and nothing can be written outside the data folder', () => {
  const b = tmp('e');
  assert.throws(() => B.stage(b, [Buffer.from('not a backup')]), /not a Floor Pilot backup/);
  assert.throws(() => B.stage(b, [zlib.gzipSync(B.tar([{name:'../../escape.txt', data:Buffer.from('x')}]))]), /not a Floor Pilot backup/);
  assert.throws(() => B.stage(b, [zlib.gzipSync(B.tar([{name:'ifd.sqlite', data:Buffer.from('damaged')}]))]), /damaged/);
  assert.equal(fs.existsSync(path.join(b, 'restore-pending')), false);
});

test('pictures go in batches that fit an email, and never split two saved at the same moment', () => {
  const a = tmp('f'), st = store.open(a);
  for (const at of ['2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', '2026-12-03T10:00:00.000Z']){ const id = hex(); fs.writeFileSync(path.join(a, 'assets', id), crypto.randomBytes(600)); st.db.prepare('INSERT INTO assets(id,type,size,by,at) VALUES(?,?,?,?,?)').run(id, 'image/jpeg', 600, 'u', at); }
  st.close();
  const b = B.pictures(a, '', 1000);
  assert.deepEqual(b.map(x => x.count), [2, 1]);
  assert.deepEqual(B.pictures(a, '2026-12-01T10:00:00.000Z', 1000).map(x => x.count), [1]);
  assert.equal(B.pictures(a, '2026-12-03T10:00:00.000Z', 1000).length, 0);
});

test('the nightly run emails the records and new pictures once a day after 2am, and says when it fails', async () => {
  const box = fakeMail.make(), port = await box.listen(), a = tmp('g'), {st} = shop(a);
  const mailer = mail.make({SMTP_HOST:'127.0.0.1', SMTP_PORT:String(port), SMTP_SECURE:'off', EMAIL_FROM:'Floor Pilot <admin@example.test>'}, () => {});
  let t = Date.parse('2026-12-10T01:30:00Z'); const k = B.make({st, dataDir:a, mailer, now:() => t, to:'owner@example.test', publicUrl:'https://fp.example'});
  try {
    assert.equal(await k.tick(), null, 'not before 2am');
    t = Date.parse('2026-12-10T02:05:00Z'); const done = await k.tick();
    assert.equal(done.state, 'sent'); assert.equal(done.emails, 2); assert.equal(done.jobs, 2); assert.equal(done.pictures, 3);
    assert.equal(box.state.got.length, 2);
    const [r, p] = box.state.got;
    assert.deepEqual(r.to, ['owner@example.test']); assert.equal(r.subject, 'Floor Pilot backup 10 Dec 2026: records');
    assert.match(r.text, /2 jobs/); assert.match(r.text, /https:\/\/fp\.example\/backups/); assert.doesNotMatch(r.text + r.subject, /—/);
    assert.equal(r.files[0].filename, 'floor-pilot-records-2026-12-10.tar.gz'); assert.equal(r.files[0].type, 'application/gzip');
    const fresh = tmp('h'); B.stage(fresh, [r.files[0].data, p.files[0].data]); B.applyPending(fresh);
    const back = store.open(fresh); assert.equal(back.getDoc('jobs/j1').data.ref, 'IFD-1'); back.close();
    assert.equal(st.getDoc('settings/main').data.backup.lastDate, '2026-12-10'); assert.equal(st.getDoc('settings/main').data.prices.glue, 11, 'prices untouched');
    t += 3600000; assert.equal(await k.tick(), null, 'once a day'); assert.equal(box.state.got.length, 2);
    const id = hex(); fs.writeFileSync(path.join(a, 'assets', id), Buffer.from('new')); st.db.prepare('INSERT INTO assets(id,type,size,by,at) VALUES(?,?,?,?,?)').run(id, 'image/jpeg', 3, 'u', '2026-12-10T12:00:00.000Z');
    t = Date.parse('2026-12-11T02:30:00Z'); const next = await k.tick();
    assert.equal(next.pictures, 1, 'only the picture saved since'); assert.equal(box.state.got.length, 4);
    assert.equal(k.stale(), false); t += 40 * 3600000; assert.equal(k.stale(), true);
    box.state.down = true; t = Date.parse('2026-12-13T03:00:00Z');
    await assert.rejects(k.tick()); const s = k.state(); assert.equal(s.state, 'failed'); assert.ok(s.err);
    assert.equal(await k.tick(), null, 'waits an hour before trying again');
  } finally { box.close(); st.close(); }
});

test('backups page and its routes are for the owner only; the owner can email, download and put back a backup', async () => {
  const box = fakeMail.make(), port = await box.listen(), dir = tmp('srv'); let restarted = 0;
  const env = {DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700 900001', SHOP_MOBILE:'07700 900002', SMTP_HOST:'127.0.0.1', SMTP_PORT:String(port), SMTP_SECURE:'off', EMAIL_FROM:'Floor Pilot <admin@example.test>', BACKUP_TO:'owner@example.test'};
  const app = create({env, log:() => {}, sendText:async () => {}, fetch:async () => ({ok:false, status:500, json:async () => ({}), text:async () => ''}), restart:() => { restarted++; }});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port, db = app.store.db;
  const as = role => { const u = db.prepare('SELECT id FROM users WHERE role=? LIMIT 1').get(role) || {id:app.ensureUser(role, role === 'shop' ? '07700 900009' : '07700 900008', role)}, token = hex(); db.prepare('INSERT INTO sessions(hash,user,expires,created) VALUES(?,?,?,?)').run(crypto.createHmac('sha256', 'test').update(token).digest('hex'), u.id, Date.now() + 1e9, new Date().toISOString()); return 'ifd_s=' + token; };
  const go = (method, url, cookie, body) => fetch(base + url, {method, headers:{'x-ifd':'1', cookie}, body});
  try {
    const owner = as('owner'), staff = as('shop');
    app.store.setDoc(store.docPath('jobs/j1'), {ref:'IFD-1'});
    for (const [m, u] of [['GET', '/backups'], ['GET', '/api/backup'], ['POST', '/api/backup/run'], ['GET', '/api/backup/download'], ['POST', '/api/backup/restore?confirm=RESTORE']]) assert.equal((await go(m, u, staff)).status, 403, u);
    assert.match(await (await go('GET', '/backups', owner)).text(), /Put a backup back/);
    const s0 = await (await go('GET', '/api/backup', owner)).json(); assert.equal(s0.to, 'owner@example.test'); assert.equal(s0.emailReady, true); assert.equal(s0.stale, true);
    const run = await go('POST', '/api/backup/run', owner); assert.equal(run.status, 200); assert.equal((await run.json()).state, 'sent');
    assert.deepEqual(box.state.got[0].to, ['owner@example.test']);
    const dl = await go('GET', '/api/backup/download', owner); assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /attachment; filename="floor-pilot-records-/);
    const gz = Buffer.from(await dl.arrayBuffer()); assert.equal(gz[0], 0x1f); assert.equal(gz[1], 0x8b);
    assert.equal((await go('POST', '/api/backup/restore', owner, gz)).status, 400, 'needs RESTORE typed');
    const put = await go('POST', '/api/backup/restore?confirm=RESTORE', owner, gz); assert.equal(put.status, 200); assert.equal((await put.json()).restarting, true);
    assert.equal(restarted, 1); assert.ok(fs.existsSync(path.join(dir, 'restore-pending', 'ifd.sqlite')));
    assert.ok(db.prepare("SELECT 1 FROM audit WHERE action LIKE 'backup%'").get());
  } finally { app.close(); box.close(); }
  const again = create({env, log:() => {}, sendText:async () => {}, fetch:async () => ({ok:false, status:500, json:async () => ({}), text:async () => ''})});
  try { assert.equal(again.store.getDoc('jobs/j1').data.ref, 'IFD-1'); assert.equal(fs.existsSync(path.join(dir, 'restore-pending')), false); } finally { again.close(); }
});
