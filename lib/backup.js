'use strict';
/* Nightly backup, kept off the hosting. Every record (jobs, payments, messages, users, the trade side) is copied into one
   compressed file and emailed to the owner; pictures follow in their own emails, only the ones not already sent.
   A backup can be put back on a fresh system from the owner's /restore page, or from the command line. */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');

/* ---- a plain tar file, so a backup opens with any archive tool ---- */
function tarEntry(name, data, mtime){
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8'); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(data.length.toString(8).padStart(11, '0') + '\0', 124); h.write(Math.floor((mtime || Date.now()) / 1000).toString(8).padStart(11, '0') + '\0', 136);
  h.write('        ', 148); h.write('0', 156); h.write('ustar\0', 257); h.write('00', 263);
  let sum = 0; for (const b of h) sum += b; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - data.length % 512) % 512)]);
}
const tar = entries => Buffer.concat([...entries.map(e => tarEntry(e.name, e.data, e.mtime)), Buffer.alloc(1024)]);
function untar(buf){
  const out = []; let o = 0;
  while (o + 512 <= buf.length){
    const h = buf.subarray(o, o + 512); if (h.every(b => b === 0)) break;
    const name = h.toString('utf8', 0, 100).replace(/\0[\s\S]*$/, ''), size = parseInt(h.toString('utf8', 124, 136).replace(/\0[\s\S]*$/, '').trim(), 8) || 0;
    o += 512; out.push({name, data:Buffer.from(buf.subarray(o, o + size))}); o += Math.ceil(size / 512) * 512;
  }
  return out;
}
/* only these names may come out of a backup: nothing can be written outside the data folder */
const SAFE = /^(manifest\.json|ifd\.sqlite|trade\/ifd\.sqlite|assets\/[0-9a-f]{32}|trade\/assets\/[0-9a-f]{32})$/;

/* a consistent copy of a live database, taken while the shop keeps working */
function snapshot(file, tmp, name){
  if (!fs.existsSync(file)) return null;
  const out = path.join(tmp, name.replace(/\//g, '-')), db = new DatabaseSync(file);
  try { db.exec("VACUUM INTO '" + out.replace(/'/g, "''") + "'"); } finally { db.close(); }
  /* sign-in sessions and one-time codes are left out: after a restore everyone simply signs in again */
  const copy = new DatabaseSync(out);
  try { for (const t of ['sessions', 'codes']) if (copy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)) copy.exec('DELETE FROM ' + t); copy.exec('VACUUM'); } finally { copy.close(); }
  return fs.readFileSync(out);
}
function counts(buf, tmp){
  const f = path.join(tmp, 'count.sqlite'); fs.writeFileSync(f, buf); const db = new DatabaseSync(f);
  try { return Object.fromEntries(db.prepare('SELECT coll, count(*) AS n FROM docs GROUP BY coll').all().map(r => [r.coll, r.n])); } finally { db.close(); }
}
function records(dataDir, meta){
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-backup-'));
  try {
    const main = snapshot(path.join(dataDir, 'ifd.sqlite'), tmp, 'ifd.sqlite'), trade = snapshot(path.join(dataDir, 'trade', 'ifd.sqlite'), tmp, 'trade/ifd.sqlite');
    if (!main) throw Error('There is no records file to back up.');
    const n = counts(main, tmp), manifest = {...meta, counts:n, files:['ifd.sqlite', ...(trade ? ['trade/ifd.sqlite'] : [])]};
    const entries = [{name:'manifest.json', data:Buffer.from(JSON.stringify(manifest, null, 1))}, {name:'ifd.sqlite', data:main}, ...(trade ? [{name:'trade/ifd.sqlite', data:trade}] : [])];
    return {gz:zlib.gzipSync(tar(entries), {level:9}), counts:n};
  } finally { fs.rmSync(tmp, {recursive:true, force:true}); }
}
/* pictures saved since the last one sent, oldest first, in batches that fit in one email */
function pictures(dataDir, since, limit){
  const found = [];
  for (const [db, dir, prefix] of [[path.join(dataDir, 'ifd.sqlite'), path.join(dataDir, 'assets'), 'assets/'], [path.join(dataDir, 'trade', 'ifd.sqlite'), path.join(dataDir, 'trade', 'assets'), 'trade/assets/']]){
    if (!fs.existsSync(db)) continue;
    const d = new DatabaseSync(db);
    try { for (const a of d.prepare('SELECT id, at FROM assets WHERE at > ? ORDER BY at').all(since || '')) if (/^[0-9a-f]{32}$/.test(a.id) && fs.existsSync(path.join(dir, a.id))) found.push({name:prefix + a.id, file:path.join(dir, a.id), at:a.at}); }
    catch (e) {} finally { d.close(); }
    /* trade invoice PDFs are kept as files named in their records rather than in an assets list */
    if (prefix === 'trade/assets/' && fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (/^[0-9a-f]{32}$/.test(f) && !found.some(x => x.name === prefix + f)){ const at = fs.statSync(path.join(dir, f)).mtime.toISOString(); if (at > (since || '')) found.push({name:prefix + f, file:path.join(dir, f), at}); }
  }
  found.sort((a, b) => a.at.localeCompare(b.at));
  const batches = []; let cur = [], size = 0;
  /* a batch never ends between two pictures saved at the same moment, so the "sent up to" mark cannot skip one */
  for (const [i, p] of found.entries()){ const s = fs.statSync(p.file).size; if (cur.length && size + s > limit && found[i - 1].at !== p.at){ batches.push(cur); cur = []; size = 0; } cur.push(p); size += s; }
  if (cur.length) batches.push(cur);
  return batches.map(b => ({gz:zlib.gzipSync(tar(b.map(p => ({name:p.name, data:fs.readFileSync(p.file)})))), count:b.length, upTo:b.at(-1).at}));
}

/* ---- putting a backup back ---- */
function unpack(buffers){
  const files = new Map();
  for (const b of buffers){ let raw; try { raw = zlib.gunzipSync(b); } catch (e){ throw Error('That file is not a Floor Pilot backup.'); }
    for (const e of untar(raw)){ if (!SAFE.test(e.name)) throw Error('That file is not a Floor Pilot backup.'); files.set(e.name, e.data); } }
  return files;
}
function checkRecords(buf){
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-check-')), 'x.sqlite'); fs.writeFileSync(f, buf); const db = new DatabaseSync(f);
  try { const n = db.prepare('SELECT count(*) AS n FROM docs').get().n, u = db.prepare('SELECT count(*) AS n FROM users').get().n; if (!(u > 0)) throw Error('That backup has no people in it.'); return {docs:n, users:u}; }
  catch (e){ throw /backup/.test(e.message) ? e : Error('That backup file is damaged.'); }
  finally { db.close(); fs.rmSync(path.dirname(f), {recursive:true, force:true}); }
}
/* pictures go straight in; the records wait in a pending folder and replace the old ones at the next start */
function stage(dataDir, buffers){
  const files = unpack(buffers), out = {records:false, pictures:0};
  for (const [name, data] of files){
    if (/assets\//.test(name)){ const to = path.join(dataDir, name); fs.mkdirSync(path.dirname(to), {recursive:true}); fs.writeFileSync(to, data); out.pictures++; }
  }
  if (files.has('ifd.sqlite')){
    out.check = checkRecords(files.get('ifd.sqlite'));
    const pending = path.join(dataDir, 'restore-pending'); fs.rmSync(pending, {recursive:true, force:true}); fs.mkdirSync(path.join(pending, 'trade'), {recursive:true});
    fs.writeFileSync(path.join(pending, 'ifd.sqlite'), files.get('ifd.sqlite')); if (files.has('trade/ifd.sqlite')) fs.writeFileSync(path.join(pending, 'trade', 'ifd.sqlite'), files.get('trade/ifd.sqlite'));
    if (files.has('manifest.json')) fs.writeFileSync(path.join(pending, 'manifest.json'), files.get('manifest.json'));
    out.records = true;
  }
  return out;
}
/* run before the records are opened */
function applyPending(dataDir, log = () => {}){
  const pending = path.join(dataDir, 'restore-pending');
  if (!fs.existsSync(path.join(pending, 'ifd.sqlite'))) return false;
  const keep = path.join(dataDir, 'before-restore-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(path.join(keep, 'trade'), {recursive:true});
  for (const rel of ['ifd.sqlite', 'ifd.sqlite-wal', 'ifd.sqlite-shm', 'trade/ifd.sqlite', 'trade/ifd.sqlite-wal', 'trade/ifd.sqlite-shm']){ const f = path.join(dataDir, rel); if (fs.existsSync(f)) fs.renameSync(f, path.join(keep, rel)); }
  fs.mkdirSync(path.join(dataDir, 'trade'), {recursive:true});
  fs.renameSync(path.join(pending, 'ifd.sqlite'), path.join(dataDir, 'ifd.sqlite'));
  if (fs.existsSync(path.join(pending, 'trade', 'ifd.sqlite'))) fs.renameSync(path.join(pending, 'trade', 'ifd.sqlite'), path.join(dataDir, 'trade', 'ifd.sqlite'));
  fs.rmSync(pending, {recursive:true, force:true}); log('Backup restored; the previous records were kept in ' + path.basename(keep));
  return true;
}

/* ---- the nightly run ---- */
const nice = day => new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'});
const london = t => new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/London', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', hourCycle:'h23'}).formatToParts(new Date(t)).reduce((o, p) => (o[p.type] = p.value, o), {});
const MB = n => (n / 1048576).toFixed(n < 1048576 ? 2 : 1) + ' MB';
const stale = (s, t) => !s.lastAt || t - Date.parse(s.lastAt) > 36 * 3600000;
function make({st, dataDir, mailer, now = Date.now, log = () => {}, to = 'david@innovationflooringdirect.com', version = '', limit = 15 * 1048576, perNight = 8, publicUrl = '', onSave = () => {}}){
  const D = require('./store').docPath('settings/main');
  const state = () => (st.getDoc('settings/main').data || {}).backup || {};
  const save = patch => { if (!st.getDoc('settings/main').exists) st.setDoc(D, {}); st.updateDoc(D, {backup:patch}); try { onSave(); } catch (e) {} };
  let running = null;
  async function run(by = 'nightly'){
    if (running) return running;
    running = (async () => {
      const at = new Date(now()).toISOString(), day = (({year, month, day}) => year + '-' + month + '-' + day)(london(now())), prev = state();
      if (!mailer?.ready) { save({...prev, state:'failed', failedAt:at, err:'Email is not set up, so the backup could not be sent.'}); throw Error('Email is not set up, so the backup could not be sent.'); }
      try {
        const rec = records(dataDir, {made:at, by, version}), jobs = rec.counts.jobs || 0, sent = [];
        if (rec.gz.length > 18 * 1048576) throw Error('The records backup is ' + MB(rec.gz.length) + ', too big to email. Download it from the Backups page instead.');
        const restore = (publicUrl ? publicUrl.replace(/\/$/, '') : 'your Floor Pilot address') + '/backups';
        const text = ['Floor Pilot backup for ' + nice(day) + '.', '', 'Attached: every record. That is ' + jobs + ' jobs plus payments, messages, people and the trade side (' + MB(rec.gz.length) + ').', 'Pictures saved since the last backup follow in separate emails.', '',
          'Keep these emails. To put a backup back: sign in as the owner, open ' + restore + ', choose Put a backup back, and pick the records file with any picture files.', '', 'Sent automatically by Floor Pilot. Nothing in this email is sent to customers.'].join('\n');
        const r = await mailer.send({to, subject:'Floor Pilot backup ' + nice(day) + ': records', text, attachments:[{filename:'floor-pilot-records-' + day + '.tar.gz', type:'application/gzip', data:rec.gz}]});
        sent.push(r.ref);
        let upTo = prev.picturesUpTo || '', pics = 0; const all = pictures(dataDir, upTo, limit), batches = all.slice(0, perNight), waiting = all.length - batches.length;
        for (const [i, b] of batches.entries()){
          const r2 = await mailer.send({to, subject:'Floor Pilot backup ' + nice(day) + ': pictures ' + (i + 1) + ' of ' + batches.length, text:b.count + ' pictures saved up to ' + b.upTo + '. Keep these with the records backup for ' + nice(day) + '.', attachments:[{filename:'floor-pilot-pictures-' + day + '-' + (i + 1) + '.tar.gz', type:'application/gzip', data:b.gz}]});
          sent.push(r2.ref); upTo = b.upTo; pics += b.count; save({...state(), picturesUpTo:upTo});
        }
        const done = {state:'sent', lastAt:at, lastDate:day, by, to, emails:sent.length, recordsBytes:rec.gz.length, jobs, pictures:pics, picturesUpTo:upTo, picturesWaiting:waiting, err:''};
        save(done); st.audit(by === 'nightly' ? 'system' : by, 'backup emailed', JSON.stringify({to, emails:sent.length, jobs})); log('Backup emailed to ' + to);
        return done;
      } catch (e){ save({...state(), state:'failed', failedAt:at, err:String(e.message || e).slice(0, 300)}); log('Backup failed: ' + (e.message || e)); throw e; }
    })().finally(() => { running = null; });
    return running;
  }
  /* once a day, after 2am shop time */
  async function tick(){ const t = london(now()), day = t.year + '-' + t.month + '-' + t.day, s = state(); if (Number(t.hour) < 2 || s.lastDate === day || (s.failedAt && now() - Date.parse(s.failedAt) < 3600000)) return null; return run('nightly'); }
  function download(){ return records(dataDir, {made:new Date(now()).toISOString(), by:'download', version}).gz; }
  return {run, tick, download, state, stale:() => stale(state(), now())};
}
module.exports = {make, records, pictures, stage, applyPending, unpack, tar, untar, stale};
