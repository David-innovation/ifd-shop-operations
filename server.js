'use strict';
/* IFD Shop Operations, hosted.
   One small server: sign-in by texted code, the shop's records, the line to Shopify, pictures, and live updates between screens.
   Nothing secret is in this file. Keys and phone numbers come from the hosting environment. */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const store = require('./lib/store'), shopifyLib = require('./lib/shopify'), sms = require('./lib/sms'), mail = require('./lib/mail'), rules = require('./lib/rules'), commands = require('./lib/commands');

const financePrivacy=require('./lib/owner-finance');
const SHOP_ROLES = ['owner', 'shop'];                       /* full shop screens */
const ROLES = ['owner', 'shop', 'fitter', 'estimator', 'warehouse'];
const CODE_MINUTES = 10, CODE_TRIES = 5, SENDS_PER_WINDOW = 3, WINDOW_MS = 15 * 60000;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const SKEL = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<style>:root{color-scheme:light;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style>';

function create(opts){
  opts = opts || {};
  const env = opts.env || process.env, log = opts.log || console.log, fetchImpl = opts.fetch || fetch, now = opts.now || (() => Date.now());
  const dataDir = env.DATA_DIR || path.join(__dirname, 'data'), restored = require('./lib/backup').applyPending(dataDir, log), st = store.open(dataDir);
  const shop = require('./lib/local-stock').make({st,remote:shopifyLib.client(env, fetchImpl)}), sendText = opts.sendText || sms.sender(env, fetchImpl, log);
  const secure = env.INSECURE_COOKIES !== '1', pepper = env.SESSION_PEPPER || 'not-for-production';
  const hash = s => crypto.createHmac('sha256', pepper).update(String(s)).digest('hex');
  const iso = () => new Date(now()).toISOString();
  const pub = name => fs.readFileSync(path.join(__dirname, 'public', name), 'utf8');
  const appBody = fs.readFileSync(path.join(__dirname, 'app', 'ifd-shop-operations.html'), 'utf8');
  /* which build of the screens this is, so a screen left open can tell when it has been replaced */
  const VERSION = crypto.createHash('sha256').update(appBody + pub('shim.js')).digest('hex').slice(0, 12);
  const appHtml = () => SKEL + '<meta name="ifd-version" content="' + VERSION + '">' + ['walkin-measures.js','walkin-stairs-core.js','walkin-stairs.js','shim.js','reschedule.js'].map(name=>'<script>'+(name==='walkin-stairs-core.js'?fs.readFileSync(path.join(__dirname,'lib','walkin-stairs.js'),'utf8'):name==='walkin-measures.js'?fs.readFileSync(path.join(__dirname,'lib','walkin-measures.js'),'utf8'):pub(name)).replace(/<\/script/gi,'<\\/script')+'</script>').join('') + '<script src="/slot-alerts.js" defer></script><script src="/trade-link.js" defer></script><script src="/inbox-alert.js" defer></script><script src="/buying-link.js" defer></script><script src="/fitting-team-link.js" defer></script><script src="/low-stock-link.js" defer></script></head><body>' + appBody + '</body></html>';
  const db = st.db;
  /* the same rules the screens use, and the two ways a message can leave: the text service and the mail server */
  const L = rules.load(appBody);
  const texter = opts.texter || sms.make(env, fetchImpl, log), mailer = opts.mailer || mail.make(env, log);
  const goodsIn=require('./lib/goods-in').make({st,shop,now,broadcast,L});
  const clearance=require('./lib/clearance').make({st,localStock:shop,goodsIn,now,broadcast});
  const manage=require('./lib/management-code').make({st,now}),shelving=require('./lib/shelving').make({st,now,broadcast});
  const rollEnds=require('./lib/roll-ends').make({st,shop,now,broadcast,mailer,manage,ranges:()=>require('./lib/supplier-ranges').list()});
  const trade=require('./lib/trade').make({dataDir,now,mailer});
  /* nightly records and pictures, emailed off the hosting; owner page at /backups */
  const trialClear={list:u=>tc().list(u),clear:(u,b)=>tc().clear(u,b)},tc=()=>require('./lib/trial-clear').make({st,backup,broadcast});
  const backupTo=env.BACKUP_TO||'david@innovationflooringdirect.com',backup=require('./lib/backup').make({st,dataDir,mailer,now,log,to:backupTo,version:VERSION,publicUrl:env.PUBLIC_URL||env.RENDER_EXTERNAL_URL||'https://ifd-shop-operations.onrender.com',onSave:()=>broadcast('settings')});
  if(restored)st.audit('system','backup restored','');
  /* "keep me signed in on this computer": a remembered sign-in lasts a year and every day it is used pushes that on */
  if(!db.prepare('PRAGMA table_info(sessions)').all().some(c=>c.name==='remember'))db.exec('ALTER TABLE sessions ADD COLUMN remember INTEGER NOT NULL DEFAULT 0');
  const REMEMBER_DAYS=365;
  const q = {
    userByMobile: db.prepare('SELECT * FROM users WHERE mobile = ?'), userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    addUser: db.prepare('INSERT INTO users(id, name, mobile, role, active, created) VALUES(?, ?, ?, ?, 1, ?)'),
    setUser: db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?'),
    users: db.prepare('SELECT id, name, role, active FROM users ORDER BY name'),
    code: db.prepare('SELECT * FROM codes WHERE mobile = ?'),
    putCode: db.prepare('INSERT INTO codes(mobile, hash, expires, tries, sent, win) VALUES(?, ?, ?, 0, ?, ?) ON CONFLICT(mobile) DO UPDATE SET hash = excluded.hash, expires = excluded.expires, tries = 0, sent = excluded.sent, win = excluded.win'),
    tryCode: db.prepare('UPDATE codes SET tries = tries + 1 WHERE mobile = ?'), dropCode: db.prepare('UPDATE codes SET hash = \'\', expires = 0 WHERE mobile = ?'),
    session: db.prepare('SELECT * FROM sessions WHERE hash = ?'), addSession: db.prepare('INSERT INTO sessions(hash, user, expires, created, remember) VALUES(?, ?, ?, ?, ?)'),
    dropSession: db.prepare('DELETE FROM sessions WHERE hash = ?'), dropSessionsOf: db.prepare('DELETE FROM sessions WHERE user = ?'), sweep: db.prepare('DELETE FROM sessions WHERE expires < ?'),
    addAsset: db.prepare('INSERT INTO assets(id, type, size, by, at) VALUES(?, ?, ?, ?, ?)'), asset: db.prepare('SELECT * FROM assets WHERE id = ?'), dropAsset: db.prepare('DELETE FROM assets WHERE id = ?')
  };

  /* the people who may sign in to begin with: the owner and the shop's shared screen. Everyone else is added by the owner. */
  function ensureUser(name, mobile, role){
    const m = sms.normaliseMobile(mobile); if (!m) return null;
    const u = q.userByMobile.get(m);
    if (u){ if (u.name !== name || u.role !== role) q.setUser.run(name, role, u.active, u.id); return u.id; }
    const id = 'u_' + crypto.randomBytes(9).toString('hex'); q.addUser.run(id, name, m, role, iso()); return id;
  }
  ensureUser(env.OWNER_NAME || 'Owner', env.OWNER_MOBILE, 'owner');
  const sharedShopId=require('./lib/shared-shop').ensure(db,sms.normaliseMobile(env.SHOP_MOBILE),iso());
  const shopPassword=require('./lib/shop-password').make({db,now,shopUser:()=>q.userById.get(sharedShopId),audit:(...a)=>st.audit(...a),revoke:id=>q.dropSessionsOf.run(id)});

  /* ---------- small helpers ---------- */
  const ipSends = new Map(), listeners = new Set();
  function send(res, status, body, headers){
    const h = Object.assign({'cache-control':'no-store', 'x-content-type-options':'nosniff', 'referrer-policy':res.getHeader('referrer-policy')||'same-origin', 'x-frame-options':'DENY'}, headers || {});
    if (typeof body === 'object' && !Buffer.isBuffer(body)){ body = JSON.stringify(res.financeRestricted?financePrivacy.redact(body):body); h['content-type'] = 'application/json; charset=utf-8'; }
    res.writeHead(status, h); res.end(body);
  }
  /* a page may only be shown inside another Floor Pilot page when it says so (the sales label preview) */
  /* every page carries what a phone needs to install Floor Pilot as an app: its icon, its colours and full-screen opening */
  const APP_HEAD='<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#111111"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black"><meta name="apple-mobile-web-app-title" content="Floor Pilot"><link rel="apple-touch-icon" href="/app-icons/apple-touch-icon.png"><link rel="icon" type="image/png" href="/app-icons/favicon-32.png"><script src="/sw-register.js" defer></script>';
  const withApp = html => typeof html === 'string' && !html.includes('rel="manifest"') ? (/<head>/i.test(html) ? html.replace(/<head>/i, '<head>' + APP_HEAD) : html.replace(/<title>/i, APP_HEAD + '<title>')) : html;
  const page = (res, html, status, framable) => send(res, status || 200, framable ? html : withApp(html), Object.assign({'content-type':'text/html; charset=utf-8',
    'content-security-policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors "+(framable?"'self'":"'none'")+"; base-uri 'none'; form-action 'self'"},framable?{'x-frame-options':'SAMEORIGIN'}:{}));
  const fail = (res, status, code, message) => send(res, status, {error:{code:code, message:message}});
  function readBody(req, limit){
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', c => { size += c.length; if (size > limit){ reject({status:413, code:'too_large', message:'That is too big to save.'}); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', () => reject({status:400, code:'bad_request', message:'The request was cut off.'}));
    });
  }
  async function readJson(req){ const b = await readBody(req, 2 * 1024 * 1024); try { return b.length ? JSON.parse(b.toString('utf8')) : {}; } catch (e){ throw {status:400, code:'bad_request', message:'That could not be read.'}; } }
  function cookieOf(req){ const m = /(?:^|;\s*)ifd_s=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || ''); return m ? m[1] : ''; }
  function userOf(req){
    const t = cookieOf(req); if (!t) return null;
    const s = q.session.get(hash(t)); if (!s || s.expires < now()) return null;
    if(s.remember&&s.expires-now()<(REMEMBER_DAYS-1)*86400000){db.prepare('UPDATE sessions SET expires = ? WHERE hash = ?').run(now()+REMEMBER_DAYS*86400000,hash(t));req.renewCookie=t;}
    const estimatorTrial=s.user.startsWith('esttrial_');
    const restricted=s.user.startsWith('trial_');
    const u = q.userById.get(estimatorTrial?s.user.slice(9):restricted?s.user.slice(6):s.user);
    if(!u||!u.active)return null;
    if(estimatorTrial)return {...u,id:'esttrial_'+u.id,name:u.name+' - estimator trial',role:'estimator'};
    if(restricted)return {...u,id:'trial_'+u.id,name:u.name+' - fitter trial',role:'fitter'};
    // Permanently restrict legacy owner-trial sessions; removing a browser flag cannot restore owner access.
    if(u.role==='owner'&&/(?:^|;\s*)ifd_trial=1(?:;|$)/.test(req.headers.cookie||'')){
      db.prepare('UPDATE sessions SET user = ? WHERE hash = ?').run('trial_'+u.id,hash(t));
      return {...u,id:'trial_'+u.id,name:u.name+' - fitter trial',role:'fitter'};
    }
    return u;
  }
  /* remember true: a year, renewed on use. remember false: until the browser closes (12 hours at most). Otherwise the usual 14 / 30 days. */
  function setSession(res, user, opts={}){
    const token = crypto.randomBytes(32).toString('base64url'), days = opts.remember===true ? REMEMBER_DAYS : opts.remember===false ? 0.5 : SHOP_ROLES.indexOf(user.role) !== -1 ? 14 : 30;
    q.sweep.run(now()); q.addSession.run(hash(token), user.id, now() + days * 86400000, iso(), opts.remember===true ? 1 : 0);
    res.setHeader('set-cookie', 'ifd_s=' + token + '; Path=/; HttpOnly; SameSite=Lax' + (opts.remember===false ? '' : '; Max-Age=' + Math.round(days * 86400)) + (secure ? '; Secure' : ''));
  }
  /* a change has to come from this system's own pages, not from a link on another site */
  function sameSite(req){
    if (req.headers['x-ifd'] !== '1') return false;
    const o = req.headers.origin; if (!o) return true;
    try { return new URL(o).host === req.headers.host; } catch (e){ return false; }
  }
  function broadcast(coll){ const msg = 'event: change\ndata: ' + JSON.stringify({coll:coll}) + '\n\n'; listeners.forEach(r => { try { r.write(msg); } catch (e) {} }); }
  const quoteAcceptance=require('./lib/quote-acceptance').make({st,L,now,broadcast,baseUrl:env.PUBLIC_URL||env.RENDER_EXTERNAL_URL||'https://ifd-shop-operations.onrender.com'});
  const feedback=require('./lib/fitter-feedback').make({st,now,broadcast,baseUrl:env.PUBLIC_URL||env.RENDER_EXTERNAL_URL||'https://ifd-shop-operations.onrender.com'});
  const signoffCopy=require('./lib/signoff-copy').make({st,now,baseUrl:env.PUBLIC_URL||env.RENDER_EXTERNAL_URL||'https://ifd-shop-operations.onrender.com'});
  const cmds = commands.make({st, L, texter, mailer, now, log, broadcast, rollEnds, assetExists:id=>!!q.asset.get(id), quoteAcceptance, feedback, signoffCopy, baseUrl:env.PUBLIC_URL||env.RENDER_EXTERNAL_URL||'https://ifd-shop-operations.onrender.com', pollMs:opts.pollMs});
  const salesLeads=require('./lib/sales-leads').make({st,L,now,broadcast});
  const operationsInbox=require('./lib/operations-inbox').make({st,env,now,broadcast,mailer,salesLeads,reader:opts.inboxReader});operationsInbox.start();
  const outstanding=require('./lib/retail-outstanding').make({st,L,cmds,mailer,now,broadcast});
  cmds.start();
  const textCredit=require('./lib/text-credit').make({st,texter,mailer,now,broadcast});textCredit.start();
  const supplierMail=require('./lib/supplier-mail').make({st,L,env,now,broadcast,mailer});supplierMail.start();
  /* supplier orders make themselves when a sale leaves something to order in; three days out, missing stock raises a to-do */
  const autoOrders=require('./lib/auto-orders').make({st,L,shop,now,broadcast,log});if(env.AUTO_ORDERS!=='off')autoOrders.start();
  /* stocked products running low are reordered: 10 boxes, or the last 5 m of a roll */
  const lowStock=require('./lib/low-stock').make({st,L,shop,now,broadcast,autoOrders,log,...(opts.lowStockPauseMs!=null?{pauseMs:opts.lowStockPauseMs}:{})});if(env.AUTO_ORDERS!=='off')lowStock.start();
  const fitterMessages=require('./lib/fitter-messages').make({st,users:()=>q.users.all(),now,broadcast});
  const performance=require('./lib/fitter-performance').make({st,users:()=>q.users.all(),now,mailer,broadcast});performance.start();
  const appointments = require('./lib/appointments').make({st,cmds,users:()=>q.users.all(),now,L,broadcast,copies:signoffCopy});

  const estimatorTools=require('./lib/estimator-tools').make({st,L,shop,now,broadcast,allowed:appointments.allowed,visitJob:appointments.visitJob,saveAsset:(id,type,buf,u,at)=>{fs.writeFileSync(path.join(dataDir,'assets',id),buf);q.addAsset.run(id,type,buf.length,u.id,at);}});
  /* ---------- sign-in by texted code ---------- */
  async function requestCode(req, res){
    const body = await readJson(req), mobile = sms.normaliseMobile(body.mobile), ip = req.socket.remoteAddress || '';
    const seen = ipSends.get(ip) || {n:0, at:now()}; if (now() - seen.at > WINDOW_MS){ seen.n = 0; seen.at = now(); }
    seen.n++; ipSends.set(ip, seen);
    if (!mobile) return fail(res, 400, 'bad_mobile', 'Enter a mobile number, for example 07700 900123.');
    if (seen.n > 10) return fail(res, 429, 'rate_limited', 'Too many tries. Wait a quarter of an hour.');
    const user = q.userByMobile.get(mobile);
    /* the answer is the same whether or not the number is known, so nobody can use this to find out who has an account */
    if (user && user.active && (body.mode!=='estimator'||user.role==='estimator')){
      const c = q.code.get(mobile), fresh = !c || now() - c.win > WINDOW_MS, sent = fresh ? 1 : c.sent + 1;
      if (sent <= SENDS_PER_WINDOW){
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
        q.putCode.run(mobile, hash(mobile + ':' + code + (['fitter','estimator'].includes(body.mode)?':'+body.mode:'')), now() + CODE_MINUTES * 60000, sent, fresh ? now() : c.win);
        try { await sendText(mobile, 'IFD Shop Operations sign-in code: ' + code + '. It lasts ' + CODE_MINUTES + ' minutes. Nobody from the shop will ask you for it.'); }
        catch (e){ log('TEXT FAILED to ' + mobile + ': ' + (e && e.message)); }
      }
    }
    send(res, 200, {ok:true});
  }
  async function verifyCode(req, res){
    const body = await readJson(req), mobile = sms.normaliseMobile(body.mobile), code = String(body.code || '').replace(/\D/g, '');
    const bad = () => fail(res, 401, 'bad_code', 'That code is not right or has run out. Ask for a new one.');
    if (!mobile || code.length !== 6) return bad();
    const user = q.userByMobile.get(mobile), c = q.code.get(mobile);
    if (!user || !user.active || (body.mode==='estimator'&&user.role!=='estimator') || !c || !c.hash || c.expires < now() || c.tries >= CODE_TRIES) return bad();
    const want = Buffer.from(c.hash, 'hex'), got = Buffer.from(hash(mobile + ':' + code + (['fitter','estimator'].includes(body.mode)?':'+body.mode:'')), 'hex');
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)){ q.tryCode.run(mobile); return bad(); }
    q.dropCode.run(mobile);                                   /* a code works once */
    const signedUser=body.mode==='fitter'&&user.role==='owner'?{...user,id:'trial_'+user.id,role:'fitter'}:user;
    const previous=cookieOf(req);if(previous)q.dropSession.run(hash(previous));
    setSession(res, signedUser);
    res.setHeader('set-cookie',[res.getHeader('set-cookie'),'ifd_trial=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(secure?'; Secure':'')]);
    st.audit(user.id, 'signed in', signedUser.role);
    send(res, 200, {ok:true, role:signedUser.role});
  }

  /* ---------- records ---------- */
  async function dbRoute(req, res, url, user, what){
    const protectedPath=value=>financePrivacy.privateCollections.has(String(value||'').split('/')[0]);
    if(user.role!=='owner'&&(protectedPath(url.searchParams.get('path'))||protectedPath(url.searchParams.get('coll'))))return fail(res,403,'forbidden','Owner access only.');
    if (req.method === 'GET' && what === 'doc'){ const d = store.docPath(url.searchParams.get('path')); if (!d) return fail(res, 400, 'invalid_argument', 'Bad path.'); return send(res, 200, st.getDoc(d.path)); }
    if (req.method === 'GET' && what === 'list'){
      const c = store.collPath(url.searchParams.get('coll')); if (!c) return fail(res, 400, 'invalid_argument', 'Bad path.');
      return send(res, 200, {docs:st.list(c, url.searchParams.get('order') || '', url.searchParams.get('dir') || 'asc', Number(url.searchParams.get('limit')) || 0)});
    }
    if (req.method !== 'POST') return fail(res, 405, 'bad_request', 'Not allowed.');
    const body = await readJson(req);
    if(String(body.path||body.coll||'').split('/')[0]==='fittingTeams')return fail(res,403,'use_command','Use Fitting teams.');
    if(user.role!=='owner'&&(protectedPath(body.path)||protectedPath(body.coll)||financePrivacy.hasPrivate(body.data)))return fail(res,403,'forbidden','Owner costs cannot be changed by staff.');
    if(what==='set'&&user.role!=='owner'&&body.path&&financePrivacy.hasPrivate(st.getDoc(body.path).data))return fail(res,403,'forbidden','Update the operational fields without replacing private records.');
    if (what === 'add'){
      const c = store.collPath(body.coll); if (!c || !body.data || typeof body.data !== 'object') return fail(res, 400, 'invalid_argument', 'Bad path.');
      if(c==='leads')return fail(res,403,'use_command','Use Sales leads.');
      if(c==='deliveries')supplierMail.guard(body.data);
      const id = st.newId(), d = store.docPath(c + '/' + id); if(c==='jobs')cmds.guardJobWrite(d,body.data,true,user);st.setDoc(d, body.data); st.audit(user.id, 'add', d.path); broadcast(c); if(c==='jobs'){autoOrders.jobSaved(id);cmds.measureBooked(id);cmds.saleBooked(id);cmds.movedNotices(id);} return send(res, 200, {id:id});
    }
    const d = store.docPath(body.path); if (!d) return fail(res, 400, 'invalid_argument', 'Bad path.');
    if(d.coll==='leads')return fail(res,403,'use_command','Use Sales leads to preserve contact history.');
    if(['buyingPurchases','buyingComparisons','surplusLots'].includes(d.coll))return fail(res,403,'use_command','Use the buying and surplus controls to preserve the audit history.');
    if(d.coll==='deliveries'){const current=st.getDoc(d.path).data;if(what==='delete'&&current?.supplierSend)return fail(res,409,'supplier','Keep the supplier email history; close the delivery instead.');if(what!=='delete')supplierMail.guard(body.data,current);}
    if (what === 'delete'){ st.deleteDoc(d.path); st.audit(user.id, 'delete', d.path); broadcast(d.coll); return send(res, 200, {ok:true}); }
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) return fail(res, 400, 'invalid_argument', 'Nothing to save.');
    if(['settings/supplierMail','settings/supplierMailStatus'].includes(d.path))return fail(res,403,'use_command','Use the supplier mailbox controls.');
    /* money, messages and cutting have rules of their own, so these plain routes may not change them */
    if ((what === 'set' || what === 'update') && d.coll === 'jobs') cmds.guardJobWrite(d, body.data, what === 'set', user);
    if ((what === 'set' || what === 'update') && d.path === 'settings/main') cmds.guardSettings(d, body.data, what === 'set', user);
    if (what === 'set'){ st.setDoc(d, body.data); cmds.reconcile(d); st.audit(user.id, 'set', d.path); broadcast(d.coll); if(d.coll==='jobs'){autoOrders.jobSaved(d.id);cmds.measureBooked(d.id);cmds.saleBooked(d.id);cmds.movedNotices(d.id);} return send(res, 200, {ok:true}); }
    if (what === 'update'){
      if (!st.updateDoc(d, body.data)) return fail(res, 404, 'invalid_argument', 'That record does not exist.');
      cmds.reconcile(d); st.audit(user.id, 'update', d.path); broadcast(d.coll); if(d.coll==='jobs'){autoOrders.jobSaved(d.id);cmds.measureBooked(d.id);cmds.saleBooked(d.id);cmds.movedNotices(d.id);} return send(res, 200, {ok:true});
    }
    fail(res, 404, 'not_found', 'Not found.');
  }

  /* ---------- Shopify ---------- */
  async function shopifyRoute(req, res, user){
    const body = await readJson(req), kind = body.kind === 'mutation' ? 'mutation' : 'query', op = shopifyLib.allowed(body.query, kind);
    if (!op) return fail(res, 400, 'not_in_manifest', 'That Shopify request is not one this system makes.');
    if (kind === 'mutation') st.audit(user.id, 'shopify ' + op.name, JSON.stringify(body.variables || {}).slice(0, 600));
    try { send(res, 200, {body:rollEnds.decorate(await shop.graphql(body.query, rollEnds.query(op.name,body.variables)))}); }
    catch (e){ send(res, 502, {error:{code:e.code || 'upstream_error', message:e.message || 'Shopify did not answer.', retryable:!!e.retryable, retryAfterMs:e.retryAfterMs || 0}}); }
  }

  /* ---------- pictures ---------- */
  async function assetUpload(req, res, user){
    const type = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (IMAGE_TYPES.indexOf(type) === -1) return fail(res, 415, 'unsupported_type', 'Only photos can be stored.');
    const buf = await readBody(req, 20 * 1024 * 1024); if (!buf.length) return fail(res, 400, 'invalid_request', 'The picture was empty.');
    const id = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(dataDir, 'assets', id), buf); q.addAsset.run(id, type, buf.length, user.id, iso());
    send(res, 200, {id:id, url:'/_blob/' + id, sizeBytes:buf.length, contentType:type});
  }

  /* ---------- where a postcode district is, to tell how far apart two jobs are ----------
     Only the first half of a postcode (G84) is ever looked up, never a customer's full postcode. Answers are kept. */
  async function geoRoute(res, url){
    const codes = Array.from(new Set(String(url.searchParams.get('codes') || '').toUpperCase().split(',').map(x => x.trim()).filter(x => /^[A-Z]{1,2}\d[A-Z\d]?$/.test(x)))).slice(0, 40), out = {};
    for (const c of codes){
      const d = store.docPath('geo/' + c); let rec = st.getDoc(d.path);
      const old = rec.exists && rec.data.none && now() - Date.parse(rec.data.at) > 7 * 86400000;
      if (!rec.exists || old){
        try {
          const r = await fetchImpl('https://api.postcodes.io/outcodes/' + c, {headers:{accept:'application/json'}, signal:AbortSignal.timeout(6000)}), j = await r.json().catch(() => null);
          const ok = !!(j && j.result && Number.isFinite(j.result.latitude) && Number.isFinite(j.result.longitude));
          if (ok || r.status === 404){ const data = ok ? {lat:j.result.latitude, lng:j.result.longitude, at:iso()} : {none:true, at:iso()}; st.setDoc(d, data); rec = {exists:true, data:data}; }
        } catch (e) { /* not known this time: the screens carry on without a distance */ }
      }
      if (rec.exists && !rec.data.none) out[c] = {lat:rec.data.lat, lng:rec.data.lng};
    }
    return send(res, 200, {codes:out});
  }

  /* ---------- the router ---------- */
  async function handle(req, res){
    const url = new URL(req.url, 'http://x'), p = url.pathname, authUser=userOf(req);
    if(req.renewCookie)res.setHeader('set-cookie','ifd_s='+req.renewCookie+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+REMEMBER_DAYS*86400+(secure?'; Secure':''));
    res.financeRestricted=authUser?.role!=='owner';
    const trial=authUser?.role==='owner'&&/(?:^|;\s*)ifd_trial=1(?:;|$)/.test(req.headers.cookie||'');
    const user=trial?{...authUser,id:'trial_'+authUser.id,name:authUser.name+' - fitter trial',role:'fitter',trial:true}:authUser, shopUser=user&&SHOP_ROLES.includes(user.role);
    if(p.startsWith('/floor-plan/')&&req.method==='GET'){res.setHeader('referrer-policy','no-referrer');res.setHeader('cache-control','no-store');res.setHeader('x-robots-tag','noindex, nofollow');const html=require('./lib/customer-floor-plan').read(st,p.slice(12),now);return html?page(res,html):fail(res,404,'not_found','This floor plan link is not available. Please contact the shop.');}
    if(p.startsWith('/signed-copy/')){
      res.setHeader('referrer-policy','no-referrer');res.setHeader('cache-control','no-store');res.setHeader('x-robots-tag','noindex, nofollow');
      if(req.method!=='GET')return fail(res,405,'method','Method not allowed.');
      try{return page(res,signoffCopy.page(p.slice(13)));}
      catch(e){return page(res,'<html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:18px/1.6 Arial;max-width:600px;margin:40px auto;padding:24px"><h1>Innovation Flooring Direct</h1><p>'+require('./lib/quote-email').esc(e.message||'Please contact the shop.')+'</p></body></html>',e.status||500);}
    }
    if(p.startsWith('/feedback/')){
      res.setHeader('referrer-policy','no-referrer');res.setHeader('cache-control','no-store');
      const token=p.slice(10);
      try{
        if(req.method==='POST'){
          if(req.headers.origin&&req.headers.origin!=='null'&&new URL(req.headers.origin).host!==req.headers.host)return fail(res,403,'forbidden','Please use your feedback link.');
          const form=new URLSearchParams((await readBody(req,12000)).toString('utf8'));feedback.submit(token,Object.fromEntries(form));
          res.writeHead(303,{location:'/feedback/'+token,'cache-control':'no-store'});return res.end();
        }
        if(req.method!=='GET')return fail(res,405,'method','Method not allowed.');
        return page(res,feedback.page(token));
      }catch(e){return page(res,'<html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:18px/1.6 Arial;max-width:600px;margin:40px auto;padding:24px"><h1>Innovation Flooring Direct</h1><p>'+require('./lib/quote-email').esc(e.message||'Please contact the shop.')+'</p><a href="mailto:sales@innovationflooringdirect.com">Contact the shop</a></body></html>',e.status||500);}
    }
    if(p.startsWith('/quote/')){
      res.setHeader('referrer-policy','no-referrer');
      const token=p.slice(7);
      try{
        if(req.method==='POST'){
          if(req.headers.origin&&req.headers.origin!=='null'&&new URL(req.headers.origin).host!==req.headers.host)return fail(res,403,'forbidden','Please open the quote link and confirm there.');
          const form=new URLSearchParams((await readBody(req,2048)).toString('utf8'));
          if(form.get('confirm')!=='yes')return fail(res,400,'confirmation_required','Please tick the confirmation box.');
          quoteAcceptance.accept(token);res.writeHead(303,{location:'/quote/'+token,'cache-control':'no-store','referrer-policy':'no-referrer'});return res.end();
        }
        if(req.method!=='GET')return fail(res,405,'method','Method not allowed.');
        return page(res,quoteAcceptance.page(token));
      }catch(e){return page(res,'<html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:18px/1.6 Arial;max-width:600px;margin:60px auto;padding:24px"><h1>Innovation Flooring Direct</h1><p>'+require('./lib/quote-email').esc(e.message||'Please contact the shop.')+'</p><a href="mailto:sales@innovationflooringdirect.com">Contact our sales team</a></body></html>',e.status||500);}
    }
    if (p === '/healthz') return send(res, 200, 'ok', {'content-type':'text/plain'});
    if(p==='/fitting-team-link.js')return send(res,200,pub('fitting-team-link.js'),{'content-type':'text/javascript; charset=utf-8'});
    if(p==='/buying-link.js')return send(res,200,pub('buying-link.js'),{'content-type':'text/javascript; charset=utf-8'});
    if(p==='/inbox-alert.js')return send(res,200,pub('inbox-alert.js'),{'content-type':'text/javascript; charset=utf-8'});
    if(p==='/low-stock-link.js')return send(res,200,pub('low-stock-link.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/reschedule.js') return send(res,200,pub('reschedule.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/estimator-tools.js') return send(res,200,pub('estimator-tools.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/room-drawing-model.js') return send(res,200,fs.readFileSync(path.join(__dirname,'lib/room-drawing.js')),{"content-type":"text/javascript; charset=utf-8"});
    if (p === '/room-drawing-editor.js') return send(res,200,pub('room-drawing-editor.js'),{"content-type":"text/javascript; charset=utf-8"});
    if (p === '/estimator-handover.js') return send(res,200,pub('estimator-handover.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/room-drawing.css') return send(res,200,pub('room-drawing.css'),{"content-type":"text/css; charset=utf-8"});
    if (p === '/room-survey.js') return send(res,200,pub('room-survey.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/estimator-details.js') return send(res,200,pub('estimator-details.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/fitter-work.js') return send(res,200,pub('fitter-work.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/fitter-ratings.js') return send(res,200,pub('fitter-ratings.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/slot-alerts.js') return send(res,200,pub('slot-alerts.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/fitter-diary.js') return send(res,200,pub('fitter-diary.js'),{'content-type':'text/javascript; charset=utf-8'});
    if (p === '/crew-style.css') return send(res,200,pub('crew-style.css'),{'content-type':'text/css; charset=utf-8'});
    if (p === '/shop-after-dark.css') return send(res,200,pub('shop-after-dark.css'),{'content-type':'text/css; charset=utf-8'});
    if (p === '/after-dark.css') return send(res,200,pub('after-dark.css'),{'content-type':'text/css; charset=utf-8'});
    if (p === '/after-dark-wave.svg') return send(res,200,pub('after-dark-wave.svg'),{'content-type':'image/svg+xml'});
    if (p === '/shim.js') return send(res, 200, pub('shim.js'), {'content-type':'text/javascript; charset=utf-8'});
    /* a plain link back out of the owner's fitter trial: it only clears the trial, nothing else */
    if (p === '/leave-fitter-trial' && req.method === 'GET'){ const t = cookieOf(req), sess = t && q.session.get(hash(t)); if (sess && /^trial_/.test(sess.user)) q.dropSession.run(hash(t));   /* only a trial sign-in is ended here */
      res.writeHead(302, {location:'/', 'set-cookie':(sess && /^trial_/.test(sess.user) ? ['ifd_s=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(secure?'; Secure':'')] : []).concat(['ifd_trial=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(secure?'; Secure':'')]), 'cache-control':'no-store'}); return res.end(); }
    /* installing Floor Pilot as an app: these load before anyone signs in */
    if (p === '/manifest.webmanifest') return send(res, 200, pub('manifest.webmanifest'), {'content-type':'application/manifest+json; charset=utf-8', 'cache-control':'public, max-age=3600'});
    if (p === '/sw.js') return send(res, 200, pub('sw.js'), {'content-type':'text/javascript; charset=utf-8', 'cache-control':'no-cache'});
    if (p === '/sw-register.js') return send(res, 200, pub('sw-register.js'), {'content-type':'text/javascript; charset=utf-8'});
    if (p === '/offline.html') return page(res, pub('offline.html'));
    if (/^\/app-icons\/(icon-192|icon-512|icon-512-maskable|apple-touch-icon|favicon-32)\.png$/.test(p)) return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', p)), {'content-type':'image/png', 'cache-control':'public, max-age=86400'});
    if (p === '/favicon.ico') return send(res, 200, fs.readFileSync(path.join(__dirname, 'public/app-icons/favicon-32.png')), {'content-type':'image/png', 'cache-control':'public, max-age=86400'});
    if (['/fitter','/estimator'].includes(p) && req.method === 'GET') return page(res,pub('login.html'));
    if (req.method === 'GET' && (p === '/' || p === '/login')){
      if (!user) return page(res, pub('login.html'));
      if (p === '/login'){ res.writeHead(302, {location:'/'}); return res.end(); }
      return page(res, shopUser ? appHtml() : user.role==='warehouse'?pub('goods-in.html'):['fitter','estimator'].includes(user.role) ? pub('appointments.html') : pub('holding.html').replace('{{name}}', String(user.name).replace(/[<>&"]/g, '')));
    }
    if (p.startsWith('/api/') && req.method !== 'GET' && !sameSite(req)) return fail(res, 403, 'forbidden', 'That did not come from this system’s own pages.');
    if (p === '/api/login/code' && req.method === 'POST') return requestCode(req, res);
    if (p === '/api/login/verify' && req.method === 'POST') return verifyCode(req, res);
    if(p==='/api/login/password'&&req.method==='POST'){
      const body=await readJson(req),u=await shopPassword.verify(body,req.socket.remoteAddress);
      const prior=cookieOf(req);if(prior)q.dropSession.run(hash(prior));setSession(res,u,{remember:body.remember===true?true:body.remember===false?false:undefined});
      res.setHeader('set-cookie',[res.getHeader('set-cookie'),'ifd_trial=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(secure?'; Secure':'')]);
      return send(res,200,{ok:true,role:'shop'});
    }
    if (p === '/api/logout' && req.method === 'POST'){ const t = cookieOf(req); if (t) q.dropSession.run(hash(t)); res.setHeader('set-cookie', 'ifd_s=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (secure ? '; Secure' : '')); return send(res, 200, {ok:true}); }
    if (!user && p === '/appointments' && req.method === 'GET') return page(res, pub('login.html'));
    if (!user) return fail(res, 401, 'signed_out', 'Sign in first.');
    if(p==='/estimator-access'&&req.method==='GET'){if(user.role!=='owner')return fail(res,403,'forbidden','Only the owner can manage estimator access.');return page(res,pub('estimator-access.html'));}
    if(p==='/api/estimator-access'){
      if(user.role!=='owner')return fail(res,403,'forbidden','Only the owner can manage estimator access.');
      const access=require('./lib/estimator-access').make({st,q,ensureUser,appointments,now,broadcast,texter,baseUrl:env.PUBLIC_URL||env.APP_URL||env.RENDER_EXTERNAL_URL||'https://ifd-shop-operations.onrender.com'});
      return send(res,200,req.method==='GET'?access.list():await access.action(await readJson(req),user));
    }
    if(p==='/document'&&req.method==='GET'){
      if(!shopUser)return fail(res,403,'forbidden','Only shop staff can view quotes and invoices.');
      const id=url.searchParams.get('job')||'';if(!/^[\w-]+$/.test(id))return fail(res,400,'job','Choose a job.');
      const job=st.getDoc('jobs/'+id).data;if(!job)return fail(res,404,'job','Job not found.');
      if(url.searchParams.get('kind')==='invoice'){
        const inv=require('./lib/invoice').make({st,L,now,broadcast}).get(job);return page(res,require('./lib/invoice').html(inv,job,L));
      }
      const q=L.quoteOf(job);if(!q)return fail(res,404,'quote','No saved quote.');
      const shop={name:'Innovation Flooring Direct',email:'sales@innovationflooringdirect.com',phone:'0141 952 5200',words:st.getDoc('settings/main').data?.words||{}};
      return page(res,require('./lib/quote-email').html({job,q,L,body:L.quoteMessage(job,q,shop),action:'<style>@media print{.print-action{display:none!important}}</style><p class="print-action" style="text-align:center"><button onclick="window.print()" style="padding:12px 24px">Print / save PDF</button></p><p style="text-align:center">To go ahead, contact the shop quoting this reference.</p>'}));
    }
    if(p==='/house-practice'&&req.method==='GET'){if(user.role!=='owner')return fail(res,403,'forbidden','Owner practice only.');return page(res,require('./lib/house-practice').page);}
    if(p==='/api/house-practice'&&req.method==='POST'){if(user.role!=='owner')return fail(res,403,'forbidden','Owner practice only.');const result=require('./lib/house-practice').create({st,owner:user,now,L,broadcast});broadcast('jobs');return send(res,200,result);}
    if(['/job-layout','/fitter-sheet'].includes(p)&&req.method==='GET'){const id=url.searchParams.get('job')||'',j=st.getDoc('jobs/'+id).data;if(!j||!(shopUser||appointments.allowed(j,user)||Object.keys(j.pre||{}).some(k=>{const v=appointments.visitJob(j,k);return v&&appointments.allowed(v,user);})))return fail(res,403,'forbidden','This is not your assigned job.');if(p==='/fitter-sheet')return page(res,require('./lib/fitter-sheet-preview')({...j,id},L));return page(res,require('./lib/job-layout').render({...((shopUser?j:require('./lib/fitter-privacy').project(j))),id},L,{customer:url.searchParams.get('view')==='customer',owner:user.role==='owner'}));}
    if(p==='/api/practice-cutting'&&req.method==='POST'){if(user.role!=='owner')return fail(res,403,'forbidden','Owner practice only.');const b=await readJson(req);try{const M=require('./lib/practice-cutting'),result=b.action==='approve'?M.approve({st,L,user,now,id:b.jobId}):b.action==='create-house'?M.createHouse({st,L,user,now}):b.action==='skirting-practice'?require('./lib/skirting-practice').create({st,L,user,now}):b.action==='create-estimator-challenges'?require('./lib/estimator-challenges').create({st,L,user,now,users:q.users.all()}):null;if(!result)return fail(res,400,'action','Choose a practice action.');broadcast('jobs');return send(res,200,result);}catch(e){return fail(res,409,'practice',e.message);}}
    if(p==='/skirting-practice'&&req.method==='GET'){if(user.role!=='owner')return fail(res,403,'forbidden','Owner practice only.');return page(res,pub('skirting-practice.html'));}
    if(p==='/estimator-challenges'&&req.method==='GET'){if(user.role!=='owner')return fail(res,403,'forbidden','Owner practice only.');return page(res,pub('estimator-challenges.html'));}
    if(p==='/practice-cutting'&&req.method==='GET'){if(!shopUser)return fail(res,403,'forbidden','Shop access required.');const id=url.searchParams.get('job')||'',j=st.getDoc('jobs/'+id).data;if(!j||j.test!==true)return fail(res,404,'practice','Choose a practice job.');try{return page(res,require('./lib/practice-cutting').page({...j,id},L));}catch(e){return fail(res,409,'practice',e.message);}}
    if(p==='/continuous-carpet-plan'&&req.method==='GET'){if(!shopUser)return fail(res,403,'forbidden','Shop access required.');const j=st.getDoc('jobs/'+(url.searchParams.get('job')||'')).data;if(!j)return fail(res,404,'not_found','Job not found.');try{return page(res,require('./lib/continuous-preview')({...j,id:url.searchParams.get('job')},L));}catch(e){return fail(res,409,'cutting_review',e.message);}}
    /* A5 sales labels from stock search: the screen sends the name, price and RRP it found, this lays the label out */
    if(p==='/sales-label'&&req.method==='GET'){
      if(!shopUser)return fail(res,403,'forbidden','Only shop staff can print sales labels.');
      try{const q=Object.fromEntries(url.searchParams);
        /* a roll end label is printed from the stock list, never from what is typed into the address: the code decides what it says */
        if(q.kind==='rollend'){const r=rollEnds.label(user,q.code);return page(res,require('./lib/sales-label').render({kind:'rollend',code:r.code,name:r.name,colour:r.colour,len:r.length,wid:r.width,rrp:r.rrp,price:r.price,preview:q.preview}),200,true);}
        return page(res,require('./lib/sales-label').render(q),200,true);}catch(e){if(e&&e.code==='sales_label')return fail(res,400,'sales_label',e.message);if(e&&e.code==='roll_end')return fail(res,e.status||409,'roll_end',e.message);throw e;}
    }
    if(p==='/cutting-plan'&&req.method==='GET'){
      if(!shopUser)return fail(res,403,'forbidden','Only shop staff can print warehouse cutting plans.');
      const id=url.searchParams.get('job')||'';if(!/^[\w-]+$/.test(id))return fail(res,400,'invalid_job','Choose a job.');
      const rec=st.getDoc('jobs/'+id);if(!rec.exists)return fail(res,404,'not_found','Job not found.');
      if(!L.cuttingApproved(rec.data)||!rec.data.cuttingApproval?.plan?.bins?.length)return fail(res,409,'cutting_approval','Approve the current cutting plan before printing warehouse instructions.');
      const job={...rec.data,id};return page(res,require('./lib/cutting-print').render(job,{giveOut:L.giveOut(job,L.quoteOf(job))}));
    }
    if(p==='/api/my-availability'&&req.method==='POST'){const result=require('./lib/my-availability').save(st,user,await readJson(req),now());broadcast('timeoff');return send(res,200,result);}
    if(p==='/api/my-signin-link'&&req.method==='POST'){
      if(!['owner','shop','fitter','estimator'].includes(user.role))return fail(res,403,'forbidden','This account cannot request a sign-in link.');
      const dest=store.docPath('stafflinks/'+user.id),old=st.getDoc(dest.path).data||{};
      if(['sending','unsure'].includes(old.state))return fail(res,409,'pending','The earlier text needs checking before sending again.');
      if(old.at&&now()-Date.parse(old.at)<60000)return fail(res,429,'rate_limited','The link was just sent. Please check your texts.');
      const body='Welcome to Innovation Flooring Direct. Your fitter diary: '+String(env.PUBLIC_URL||env.RENDER_EXTERNAL_URL||'https://ifd-shop-operations.onrender.com').replace(/\/$/,'')+'/fitter Enter your mobile, tap Text me a code, then enter the new code to sign in. Your assigned jobs are ready to view.';
      st.setDoc(dest,{state:'sending',at:iso(),to:user.mobile});
      try{const result=await texter.send(user.mobile,body);st.setDoc(dest,{state:'sent',at:iso(),to:user.mobile,ref:result.ref});st.audit(user.id,'texted own sign-in link',result.ref);return send(res,200,{ok:true,state:'sent',ref:result.ref});}
      catch(e){st.setDoc(dest,{state:e.unsure?'unsure':'failed',at:iso(),to:user.mobile});return fail(res,502,'send_failed',e.message||'Text could not be sent.');}
    }
    if(p==='/api/fitter-practice'&&req.method==='POST'){
      const owner=user.role==='owner'?user:user.id.startsWith('trial_')?q.userById.get(user.id.slice(6)):null;
      if(!owner||owner.role!=='owner'||!owner.active)return fail(res,403,'forbidden','Practice jobs are only available for the owner trial.');
      const result=require('./lib/fitter-practice')(st,owner,now(),(await readJson(req)).scenario);st.audit(owner.id,'created fitter practice jobs','');broadcast('jobs');return send(res,200,result);
    }
    if(p==='/api/estimator-trial'&&req.method==='POST'){
      if(authUser.role!=='owner')return fail(res,403,'forbidden','Only the owner can open their estimator trial.');
      const id='ZZ-OWNER-ESTIMATOR-'+authUser.id,d=store.docPath('jobs/'+id),whoId='esttrial_'+authUser.id;
      if(!st.getDoc(d.path).exists){const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));st.setDoc(d,{test:true,status:'open',type:'Fitting',diary:false,ref:'ZZ ESTIMATOR TRIAL',customer:{name:'ZZ TEST - David estimator trial',phone:authUser.mobile,email:env.TEST_CUSTOMER_EMAIL||'',address:'TEST ONLY - no customer appointment',postcode:''},brief:{rooms:'Living room and bedroom',note:'TEST ONLY - measure rooms, accessories, preparation and concealed subfloor. No real order or stock.'},rooms:{},lines:{},total:0,notes:'OWNER ESTIMATOR TRIAL ONLY. No real appointment, stock or payment.',pre:{trial:{kind:'both',status:'booked',date,who:authUser.name+' - estimator trial',whoId,duration:60}}});broadcast('jobs');}
      q.dropSession.run(hash(cookieOf(req)));setSession(res,{...authUser,id:whoId,role:'estimator'});return send(res,200,{ok:true});
    }
    if(p==='/api/reminder-trial'&&req.method==='POST'){
      const action=(await readJson(req)).action,est=String(action||'').startsWith('est-');const result=require(est?'./lib/estimator-reminder-trial':'./lib/reminder-trial')(st,user,now(),est?action.slice(4):action);broadcast('jobs');return send(res,200,result);
    }
    if(p==='/api/fitter-trial/deadline'&&req.method==='POST'){
      if(user.role!=='owner')return fail(res,403,'forbidden','Only the signed-in shop owner can prepare this test.');
      const id='ZZ-OWNER-FITTER-'+user.id,d=store.docPath('jobs/'+id),j=st.getDoc(d.path).data;
      if(!j?.test||j.status!=='open'||j.fitterId!=='trial_'+user.id||j.total!==0||Object.values(j.lines||{}).some(x=>x.hold&&x.hold!=='none'))return fail(res,409,'test_only','This control only changes the unreserved, zero-value owner practice job.');
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));
      const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',hourCycle:'h23'}).format(new Date(now())));
      const date=hour>=12?new Date(Date.parse(today+'T12:00:00Z')+86400000).toISOString().slice(0,10):today;
      if(Object.values(j.msgs||{}).some(m=>m.snap?.date===date&&String(m.rev||'').startsWith('fit-slot:')&&['sent','delivered'].includes(m.state)))return fail(res,409,'already_sent','This practice date already has a sent slot. Its message history has been preserved.');
      st.updateDoc(d,{date,diary:true,customer:{phone:user.mobile},log:{['deadlineTrial_'+now()]:{at:iso(),by:user.name,text:'TEST ONLY: practice booking moved to '+date+' for the overdue time-slot demonstration. No stock or payment changed.'}}});broadcast('jobs');return send(res,200,{ok:true,id,date});
    }
    if(p==='/api/fitter-trial'&&req.method==='POST'){

      if(authUser.role!=='owner')return fail(res,403,'forbidden','Only the owner can open their fitter trial.');
      const b=await readJson(req);if(typeof b.enabled!=='boolean')return fail(res,400,'invalid_argument','Choose the shop or fitter trial.');
      const id='ZZ-OWNER-FITTER-'+authUser.id,d=store.docPath('jobs/'+id),fitterId='trial_'+authUser.id;
      if(b.enabled&&!st.getDoc(d.path).exists){const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));st.setDoc(d,{test:true,status:'open',type:'Fitting',diary:true,date,fitter:authUser.name+' - fitter trial',fitterId,ref:'ZZ FITTER TRIAL',customer:{name:'ZZ TEST - David fitter trial',phone:authUser.mobile,email:env.TEST_CUSTOMER_EMAIL||'',address:'TEST ONLY - no customer appointment'},sizeCheck:'verified',rooms:{lounge:{name:'Trial lounge',len:4,wid:3,area:12,status:'verified',source:'shop',verBy:'TEST ONLY',verRole:'shop',verOn:date}},lines:{floor:{title:'TEST ONLY laminate flooring',qty:4,unit:'packs',hold:'none'},beading:{title:'TEST ONLY beading',qty:6,unit:'lengths',hold:'none'},bars:{title:'TEST ONLY door bar',qty:1,unit:'each',hold:'none'}},total:0,fitterDue:0,notes:'OWNER FITTER TRIAL ONLY. No stock reserved, no real payment or appointment. Messages go to David only.',fitterWork:{profiles:['laminate'],version:0}});broadcast('jobs');}
      if(!b.enabled)return fail(res,403,'forbidden','Sign out and sign in separately for owner access.');
      q.dropSession.run(hash(cookieOf(req)));setSession(res,{...authUser,id:fitterId,role:'fitter'});
      res.setHeader('set-cookie',[res.getHeader('set-cookie'),'ifd_trial=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(secure?'; Secure':'')]);return send(res,200,{ok:true,enabled:true});
    }
    res.financeRestricted=user.role!=='owner';
    /* owner: staff logins, and their set-up texts */
    if(p==='/staff-logins'||p==='/api/staff-logins'){if(authUser.role!=='owner')return fail(res,403,'forbidden','Owner access only.');const sl=require('./lib/staff-logins').make({db,q,st,texter,now,newId:()=>'u_'+crypto.randomBytes(9).toString('hex'),url:env.PUBLIC_URL||env.RENDER_EXTERNAL_URL||'https://ifd-shop-operations.onrender.com'});
      try{if(p==='/staff-logins'&&req.method==='GET')return page(res,pub('staff-logins.html'));if(req.method==='GET')return send(res,200,url.searchParams.get('preview')?sl.preview(authUser,url.searchParams.get('preview')):sl.list(authUser));
        if(req.method==='POST'){const b=await readJson(req);if(b.action==='save')return send(res,200,sl.save(authUser,b));if(b.action==='off')return send(res,200,sl.off(authUser,b));if(b.action==='text')return send(res,200,await sl.sendText(authUser,b));return fail(res,400,'invalid_argument','Unknown action.');}}catch(e){if(e&&e.code==='staff')return fail(res,e.status||409,'staff',e.message);throw e;}return fail(res,405,'method','Not allowed.');}
    /* owner: clear the trial jobs, keeping the ones ticked; a backup is emailed first */
    if(p==='/clear-trial'||p==='/api/clear-trial'){if(user.role!=='owner')return fail(res,403,'forbidden','Owner access only.');try{if(p==='/clear-trial'&&req.method==='GET')return page(res,pub('clear-trial.html'));if(req.method==='GET')return send(res,200,trialClear.list(user));if(req.method==='POST')return send(res,200,await trialClear.clear(user,await readJson(req)));}catch(e){if(e&&e.code==='trial_clear')return fail(res,e.status||409,'trial_clear',e.message);throw e;}return fail(res,405,'method','Not allowed.');}
    if(p==='/backups'||p==='/api/backup'||p.startsWith('/api/backup/')){
      if(user.role!=='owner')return fail(res,403,'forbidden','Owner access only.');
      if(p==='/backups'&&req.method==='GET')return page(res,pub('backups.html'));
      if(p==='/api/backup'&&req.method==='GET')return send(res,200,{...backup.state(),to:backupTo,emailReady:!!mailer.ready,stale:backup.stale()});
      if(p==='/api/backup/run'&&req.method==='POST'){try{return send(res,200,await backup.run(user.id));}catch(e){return fail(res,502,'backup_failed',e.message||'The backup could not be sent.');}}
      if(p==='/api/backup/download'&&req.method==='GET'){const gz=backup.download();st.audit(user.id,'backup downloaded',String(gz.length));return send(res,200,gz,{'content-type':'application/gzip','content-disposition':'attachment; filename="floor-pilot-records-'+new Date(now()).toISOString().slice(0,10)+'.tar.gz"','cache-control':'no-store'});}
      if(p==='/api/backup/restore'&&req.method==='POST'){
        if(url.searchParams.get('confirm')!=='RESTORE')return fail(res,400,'confirm','Type RESTORE to confirm.');
        let r;try{r=require('./lib/backup').stage(dataDir,[await readBody(req,40*1024*1024)]);}catch(e){return fail(res,e.status||400,'restore',e.message||'That file could not be restored.');}
        st.audit(user.id,r.records?'backup records staged for restore':'backup pictures restored',JSON.stringify({pictures:r.pictures,check:r.check||null}));
        send(res,200,{...r,restarting:r.records});if(r.records)(opts.restart||(()=>setTimeout(()=>process.exit(0),1500)))();return;
      }
      return fail(res,405,'method','Not allowed.');
    }
    if(['/owner-overview','/api/owner-overview','/buying-report','/api/buying-report','/buying-comparison','/api/buying-comparison','/goods-in-office','/api/goods-in/office','/api/goods-in/cost','/api/goods-in/valuation'].includes(p)&&user.role!=='owner')return fail(res,403,'forbidden','Owner access only.');
    if(p==='/fitting-booking-practice'||p==='/api/fitting-booking-practice'){if(!SHOP_ROLES.includes(user.role))return fail(res,403,'forbidden','Shop access only.');if(req.method!=='GET')return fail(res,405,'method','Read only.');return p.startsWith('/api/')?send(res,200,require('./lib/fitting-booking-practice')(st,user,now)):page(res,pub('fitting-booking-practice.html'));}
    if(p==='/fitting-teams'&&req.method==='GET'){if(!SHOP_ROLES.includes(user.role))return fail(res,403,'forbidden','Shop access only.');return page(res,pub('fitting-teams.html'));}
    if(p==='/api/fitting-teams'){if(req.method==='GET')return send(res,200,teams.list(user));const b=await readJson(req);const actions={save:teams.save,recommend:teams.recommend,assign:teams.assign,review:teams.review,acknowledge:teams.acknowledge};if(!Object.hasOwn(actions,b.action))return fail(res,400,'invalid','Unknown action');return send(res,200,actions[b.action](user,b));}
    if(p==='/measure-approvals'&&req.method==='GET'){if(!['owner','shop'].includes(user.role))return fail(res,403,'forbidden','Shop access only.');return page(res,pub('measure-approvals.html'));}
    if(p==='/api/measure-travel'){const f=require('./lib/distant-measures').make({st,L,now,broadcast});try{if(req.method==='GET')return send(res,200,f.list(user));if(req.method==='POST')return send(res,200,f.decide(user,await readJson(req)));}catch(e){return fail(res,e.status||409,'travel_approval',e.message);}}
    if(p==='/owner-overview'&&req.method==='GET')return page(res,pub('owner-overview.html'));
    if(p==='/api/owner-overview'){const f=financePrivacy.make({st,L,now});try{if(req.method==='GET')return send(res,200,f.report(user,Object.fromEntries(url.searchParams)));if(req.method==='POST')return send(res,200,f.save(user,await readJson(req)));}catch(e){return fail(res,e.status||409,'owner_overview',e.message);}}
    if (p === '/api/me') return send(res, 200, {id:user.id, name:user.name, role:user.role});
    if(p==='/surplus-stock'||p==='/api/surplus-stock'){if(!shopUser)return fail(res,403,'forbidden','Shop access required.');if(p==='/surplus-stock'&&req.method==='GET')return page(res,pub('surplus-stock.html'));const surplus=require('./lib/surplus-stock').make({st,shop,L});try{if(req.method==='GET')return send(res,200,{rows:surplus.rows()});if(req.method==='POST')return send(res,200,await surplus.plan((await readJson(req)).lines));}catch(e){return fail(res,409,'surplus',e.message);}return fail(res,405,'method','Not allowed.');}
    if(p==='/buying-report'||p==='/api/buying-report'){if(!shopUser)return fail(res,403,'forbidden','Only shop staff can view sales and buying savings.');if(p==='/buying-report'&&req.method==='GET')return page(res,pub('buying-report.html'));const report=require('./lib/buying-report').make({st,L,now,broadcast});try{if(req.method==='GET')return send(res,200,report.report(url.searchParams.get('month')||''));if(req.method==='POST'){const b=await readJson(req);if(b.action==='confirm')return send(res,200,report.confirm(b,user));if(b.action==='void')return send(res,200,report.voidEntry(b,user));}}catch(e){return fail(res,409,'buying_report',e.message);}return fail(res,400,'action','Unknown reporting action.');}
    if(p==='/buying-comparison'||p==='/api/buying-comparison'){if(!shopUser)return fail(res,403,'forbidden','Only shop staff can view supplier costs.');if(p==='/buying-comparison'&&req.method==='GET')return page(res,pub('buying-comparison.html'));const buying=require('./lib/buying-comparison').make({st,L,now});if(req.method==='GET')return send(res,200,buying.get());if(req.method==='POST'){try{return send(res,200,buying.run(await readJson(req),user));}catch(e){return fail(res,409,'buying_comparison',e.message);}}return fail(res,405,'method','Not allowed.');}
    if (p === '/appointments' && req.method === 'GET') { if (!shopUser && !['fitter','estimator'].includes(user.role)) return fail(res,403,'forbidden','This page is for fitters, estimators and shop staff.'); return page(res,pub('appointments.html')); }
    if(p==='/api/my-messages'&&req.method==='GET')return send(res,200,fitterMessages.own(user));
    if(p==='/api/my-messages/action'&&req.method==='POST')return send(res,200,fitterMessages.action(user,await readJson(req)));
    if(p==='/api/fitter-messages/admin'&&req.method==='GET')return send(res,200,fitterMessages.admin(user,url.searchParams.get('fitterId')||''));
    if(p==='/api/fitter-messages/send'&&req.method==='POST')return send(res,200,fitterMessages.send(user,await readJson(req)));
    if(p==='/api/fitter-messages/review'&&req.method==='POST')return send(res,200,fitterMessages.review(user,await readJson(req)));
    if(p==='/api/slot-deadlines'&&req.method==='GET'){if(!shopUser)return fail(res,403,'forbidden','Only shop staff can see all fitter deadlines.');return send(res,200,{jobs:require('./lib/slot-deadline').shopList(st,now(),url.searchParams.get('tests')==='1',url.searchParams.get('outstanding')==='1'),checkedAt:iso()});}
    if(p==='/api/my-ratings'&&req.method==='GET')return send(res,200,performance.own(user,url.searchParams.get('month')||undefined));
    if(p==='/api/fitter-performance'&&req.method==='GET')return send(res,200,performance.admin(user));
    if(p==='/api/fitter-performance/contact'&&req.method==='POST')return send(res,200,performance.contact(user,await readJson(req)));
    if (p === '/api/appointments' && req.method === 'GET') return send(res,200,appointments.list(user));
    if(p === '/api/appointments/inspection' && req.method === 'POST')return send(res,200,appointments.inspections.save(await readJson(req),user));
    if (p === '/api/appointments/send' && req.method === 'POST') return send(res,200,await appointments.send(await readJson(req),user));
    if (p === '/api/appointments/signoff' && req.method === 'POST') return send(res,200,await appointments.signoff(await readJson(req),user));
    if (p.startsWith('/api/appointments/work/') && req.method === 'POST') {
      const action=p.slice('/api/appointments/work/'.length);
      if(!['checklist','issue','approve','diary','schedule','notify','reschedule','reviewMove','calendar','visitCalendar','visitReschedule','visitReview','estimatorDetails','planCarpet','stagedDone'].includes(action))return fail(res,404,'not_found','Unknown fitting action.');
      return send(res,200,await appointments.work[action](await readJson(req),user));
    }
    if (p === '/api/appointments/test' && req.method === 'POST') return send(res,200,appointments.createTest(user,await readJson(req)));
    if(p.startsWith('/api/appointments/estimator/')&&req.method==='POST'){const action=p.split('/').pop();if(!['catalogue','selectProduct','attachment','drawing','configureMeasure','submitMeasure','measureExample','prepareRooms','visitNotes','reviewMeasure'].includes(action))return fail(res,404,'not_found','Unknown estimator action.');return send(res,200,await estimatorTools[action](await readJson(req),user));}
    if(p.startsWith('/api/appointments/drawing/')&&req.method==='GET'){
      const bits=p.slice('/api/appointments/drawing/'.length).split('/'),jobId=decodeURIComponent(bits[0]||''),roomKey=decodeURIComponent(bits[1]||''),j=st.getDoc('jobs/'+jobId).data;
      if(!j||!(appointments.allowed(j,user)||Object.keys(j.pre||{}).some(k=>{const v=appointments.visitJob(j,k);return v&&appointments.allowed(v,user);})))return fail(res,403,'forbidden','This is not your assigned job.');
      const r=j.rooms?.[roomKey];if(!r?.drawing)return fail(res,404,'not_found','Room drawing not found.');
      return send(res,200,require('./lib/room-drawing').svg(r.drawing,r.name,require('./lib/room-plan-options')(j,r,L)),{'content-type':'image/svg+xml; charset=utf-8','cache-control':'private, no-store','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'"});
    }
    if(p.startsWith('/api/appointments/photo/')&&req.method==='GET'){
      const bits=p.slice('/api/appointments/photo/'.length).split('/'),jobId=decodeURIComponent(bits[0]||''),id=bits[1]||'';
      appointments.photo(jobId,id,user);const a=/^[0-9a-f]{32}$/.test(id)?q.asset.get(id):null;if(!a)return fail(res,404,'not_found','Photo not found.');
      return send(res,200,fs.readFileSync(path.join(dataDir,'assets',id)),{'content-type':a.type,'cache-control':'private, no-store'});
    }
    if(p==='/roll-ends'&&req.method==='GET'){if(!shopUser&&user.role!=='warehouse')return fail(res,403,'forbidden','Warehouse access required.');return page(res,pub('roll-ends.html'));}
    if(p==='/api/roll-ends'&&req.method==='GET')return send(res,200,await rollEnds.list(user,url.searchParams.get('q')||''));
    if(p==='/api/roll-ends'&&req.method==='POST')return send(res,200,await rollEnds.create(user,await readJson(req)));
    if(p==='/api/roll-ends/inspect'&&req.method==='GET')return send(res,200,await rollEnds.inspect(user,url.searchParams.get('variant')));
    /* roll end pieces: typed in for a sale label, on shop stock from then until a job carries them */
    if(p==='/api/roll-ends/pieces'&&req.method==='GET')return send(res,200,{rows:rollEnds.find(user,url.searchParams.get('q')||'',url.searchParams.get('stock')==='1')});
    if(p==='/api/roll-ends/piece'&&req.method==='POST')return send(res,200,rollEnds.createPiece(user,await readJson(req)));
    if(p==='/api/roll-ends/remove'&&req.method==='POST')return send(res,200,rollEnds.removePiece(user,await readJson(req)));
    /* the … menu on a roll end: move it, send it back to the supplier (with the email when collected), or delete it with the management code */
    /* sold orders waiting for collection or delivery: where the warehouse shelved them */
    if(p==='/api/shelving'){try{if(req.method==='GET')return send(res,200,shelving.list(user));if(req.method==='POST')return send(res,200,shelving.shelve(user,await readJson(req)));}catch(e){if(e&&e.code==='shelving')return fail(res,e.status||409,'shelving',e.message);throw e;}}
    if(p==='/api/roll-ends/move'&&req.method==='POST')return send(res,200,rollEnds.moveTo(user,await readJson(req)));
    if(p==='/api/roll-ends/send-back'&&req.method==='POST')return send(res,200,rollEnds.sendBack(user,await readJson(req)));
    if(p==='/api/roll-ends/collected'&&req.method==='GET')return send(res,200,rollEnds.collectedEmail(user,url.searchParams.get('code')));
    if(p==='/api/roll-ends/collected'&&req.method==='POST')return send(res,200,await rollEnds.collected(user,await readJson(req)));
    if(p==='/api/roll-ends/delete'&&req.method==='POST'){try{return send(res,200,rollEnds.deletePiece(user,await readJson(req)));}catch(e){if(e&&e.code==='management_code')return fail(res,e.status||403,'management_code',e.message);throw e;}}
    if(p==='/api/management-code'){try{if(req.method==='GET')return send(res,200,manage.status(user));if(req.method==='POST')return send(res,200,manage.set(user,await readJson(req)));}catch(e){if(e&&e.code==='management_code')return fail(res,e.status||403,'management_code',e.message);throw e;}}
    if(p==='/clearance'||p.startsWith('/api/clearance')){if(!shopUser)return fail(res,403,'forbidden','Shop access required.');try{if(p==='/clearance'&&req.method==='GET')return page(res,pub('clearance.html'));if(p==='/api/clearance'&&req.method==='GET')return send(res,200,await clearance.list(user));if(p==='/api/clearance/receive'&&req.method==='POST')return send(res,200,await clearance.receive(user,await readJson(req)));if(p==='/api/clearance/reconcile'&&req.method==='POST')return send(res,200,await clearance.reconcile(user,await readJson(req)));}catch(e){return fail(res,e.status||409,'clearance',e.message);}return fail(res,405,'method','Not allowed.');}
    if(p==='/low-stock'&&req.method==='GET'){if(!shopUser)return fail(res,403,'forbidden','Shop access required.');return page(res,pub('low-stock.html'));}
    if(p==='/api/low-stock'&&req.method==='GET')return send(res,200,lowStock.list(user));
    if(p==='/api/low-stock'&&req.method==='POST'){const b=await readJson(req);if(b.action==='check'){if(!shopUser)return fail(res,403,'forbidden','Shop access required.');await lowStock.scan();return send(res,200,lowStock.list(user));}return send(res,200,await lowStock.act(user,b));}
    if(p==='/goods-in'&&req.method==='GET'){if(!shopUser&&user.role!=='warehouse')return fail(res,403,'forbidden','Warehouse access required.');return page(res,pub('goods-in.html'));}
    if(p==='/api/goods-in'&&req.method==='GET')return send(res,200,goodsIn.list(user));
    if(p==='/api/goods-in/search'&&req.method==='GET')return send(res,200,await goodsIn.find(user,url.searchParams.get('q'),url.searchParams.get('after')));
    if(p==='/api/goods-in/receive'&&req.method==='POST')return send(res,200,await goodsIn.receive(user,await readJson(req)));
    if(p==='/api/goods-in/receive-job'&&req.method==='POST')return send(res,200,await goodsIn.receiveForJob(user,await readJson(req)));
    /* everything below is the shop's own screens. A fitter or estimator is refused here, whatever their page asks for. */
    if (!shopUser) return fail(res, 403, 'forbidden', 'This sign-in cannot use the shop’s screens.');
    if(p==='/shop-password'&&req.method==='GET'){
      if(user.role!=='owner')return fail(res,403,'forbidden','Only the owner can set the shop password.');
      return page(res,pub('shop-password.html'));
    }
    if(p==='/api/shop-password'&&req.method==='GET'){
      if(user.role!=='owner')return fail(res,403,'forbidden','Only the owner can manage passwords.');
      return send(res,200,shopPassword.status());
    }
    if(p==='/api/shop-password'&&req.method==='POST')return send(res,200,await shopPassword.set(user,await readJson(req)));
    if(p==='/goods-in-office'&&req.method==='GET')return page(res,pub('goods-in.html'));
    if(p==='/api/goods-in/office'&&req.method==='GET')return send(res,200,goodsIn.list(user,true));
    if(p==='/api/goods-in/cost'&&req.method==='POST')return send(res,200,await goodsIn.setCost(user,await readJson(req)));
    if(p==='/api/goods-in/valuation'&&req.method==='GET'){const v=await goodsIn.valuation(user),ends=rollEnds.value(user);return send(res,200,{...v,rollEnds:ends,knownValue:Math.round((v.knownValue+ends.knownCost)*100)/100,productsValue:v.knownValue});}
    if(p==='/inbox'&&req.method==='GET')return page(res,pub('operations-inbox.html'));
    if(p==='/api/operations-inbox/status'&&req.method==='GET')return send(res,200,operationsInbox.status(user));
    if(p==='/api/operations-inbox'&&req.method==='GET')return send(res,200,operationsInbox.list(user,Object.fromEntries(url.searchParams)));
    if(p==='/api/operations-inbox'&&req.method==='POST')return send(res,200,await operationsInbox.action(user,await readJson(req)));
    if(p==='/staff-help'&&req.method==='GET')return page(res,pub('staff-help.html'));
    if(p==='/api/staff-help'&&req.method==='GET')return send(res,200,require('./lib/staff-help.json'));
    if(p==='/still-to-pay'&&req.method==='GET')return page(res,pub('still-to-pay.html'));
    if(p==='/api/still-to-pay'&&req.method==='GET'){const channel=url.searchParams.get('channel'),tests=user.role==='owner'&&url.searchParams.get('tests')==='1';if(!['trade','retail'].includes(channel))return fail(res,400,'channel','Choose retail or trade.');return send(res,200,{channel,owner:user.role==='owner',rows:channel==='trade'?trade.outstanding(user,tests):outstanding.list(user,tests)});}
    if(p==='/api/still-to-pay'&&req.method==='POST'){const b=await readJson(req);if(b.channel==='retail')return send(res,200,await outstanding.action(user,b));if(b.channel!=='trade')return fail(res,400,'channel','Choose retail or trade.');const methods={preview:'reminderPreview',send:'reminderSend',resolve:'reminderResolve',pay:'payment',void:'voidPayment'};if(!methods[b.action])return fail(res,400,'action','Choose a payment action.');return send(res,200,await trade[methods[b.action]](user,b));}
    if(p==='/walkin-stairs-core.js'&&req.method==='GET')return send(res,200,fs.readFileSync(path.join(__dirname,'lib','walkin-stairs.js')),{'content-type':'application/javascript'});
    if(p==='/walkin-stairs.js'&&req.method==='GET')return send(res,200,fs.readFileSync(path.join(__dirname,'public','walkin-stairs.js')),{'content-type':'application/javascript'});
    if(p==='/walkin-measures.js'&&req.method==='GET')return send(res,200,fs.readFileSync(path.join(__dirname,'lib','walkin-measures.js')),{'content-type':'application/javascript'});
    if(p==='/trade'&&req.method==='GET')return page(res,pub('trade.html'));
    if(p==='/trade-link.js'&&req.method==='GET')return send(res,200,fs.readFileSync(path.join(__dirname,'public','trade-link.js')),{"content-type":"application/javascript"});
    if(p==='/api/trade/due'&&req.method==='GET')return send(res,200,trade.due(user,user.role==='owner'&&url.searchParams.get('tests')==='1'));
    if(p==='/api/trade'&&req.method==='GET')return send(res,200,{...trade.status(user),products:trade.products(user,url.searchParams.get('q')||''),invoices:trade.invoices(user,url.searchParams.get('q')||'',url.searchParams.get('tests')==='1'),documents:trade.documents(user),sender:mailer.from||'',emailReady:mailer.ready});
    if(p==='/api/trade'&&req.method==='POST'){
      const b=await readJson(req),methods={import:'importProducts',product:'saveProduct',invoice:'saveInvoice',updateInvoice:'updateInvoice',draft:'draft',issue:'issue',send:'sendDocument',accept:'acceptQuote',convert:'convertQuote',resolve:'resolveSend',void:'voidDocument',collection:'collection',paid:'paid'};if(!methods[b.action])return fail(res,400,'invalid_argument','Choose a trade action.');return send(res,200,await trade[methods[b.action]](user,b));
    }
    if(p.startsWith('/trade/document/')&&req.method==='GET')return page(res,trade.preview(user,p.slice('/trade/document/'.length)));
    if(p==='/trade-documents.js'&&req.method==='GET')return send(res,200,pub('trade-documents.js'),{'content-type':'application/javascript'});
    if(p.startsWith('/api/trade/invoice/')){const id=p.slice('/api/trade/invoice/'.length);if(req.method==='POST')return send(res,200,trade.attach(user,id,await readBody(req,10*1024*1024)));if(req.method==='GET'){const f=trade.download(user,id);return send(res,200,f.body,{'content-type':'application/pdf','content-disposition':'attachment; filename="'+f.name+'"','cache-control':'private, no-store'});}}
    if(p==='/api/supplier-ranges'&&req.method==='GET')return send(res,200,{rows:require('./lib/supplier-ranges').list()});
    if(p==='/api/sales-leads'&&req.method==='GET')return send(res,200,salesLeads.list(user));
    if(p==='/api/sales-leads'&&req.method==='POST')return send(res,200,salesLeads.action(user,await readJson(req)));
    if(p==='/api/sales-leads/convert'&&req.method==='POST'){const converted=salesLeads.convert(user,await readJson(req));cmds.measureBooked();return send(res,200,converted);}
    if(p==='/api/text-credit'&&req.method==='GET')return send(res,200,textCredit.status());
    if(p==='/api/text-credit'&&req.method==='POST')return send(res,200,await textCredit.check());
    if(p==='/api/supplier-mail'&&req.method==='POST'){const b=await readJson(req);if(['contacts','contact.save'].includes(b.action))return send(res,200,supplierMail.contacts(b,user));if(b.action==='send')return send(res,200,await supplierMail.send(b,user));if(b.action==='settle')return send(res,200,supplierMail.settle(b,user));if(['placed','eta'].includes(b.action))return send(res,200,supplierMail.record(b,user));if(b.action==='draft')return send(res,200,supplierMail.draft(b,user));if(b.action==='enable')return send(res,200,await supplierMail.enable(b,user));if(b.action==='check')return send(res,200,await supplierMail.poll());return fail(res,400,'invalid_argument','Unknown supplier action.');}
    if(p==='/api/fitter-access'&&req.method==='POST'){
      if(user.role!=='owner')return fail(res,403,'forbidden','Only the owner can manage fitter access.');
      const b=await readJson(req),name=String(b.name||'').trim(),mobile=sms.normaliseMobile(b.mobile);
      if(!name||name.length>60||!mobile)return fail(res,400,'invalid_argument','Enter the fitter name used in the diary and their mobile number.');
      const prior=q.userByMobile.get(mobile);
      if(prior&&prior.role!=='fitter')return fail(res,409,'forbidden','This number belongs to a different account role. No changes made.');
      if(q.users.all().some(x=>x.active&&x.role==='fitter'&&x.name===name&&x.id!==prior?.id))return fail(res,409,'duplicate','This fitter already has a sign-in. Use their existing number or ask the owner to review the account.');
      const id=ensureUser(name,mobile,'fitter');q.setUser.run(name,'fitter',1,id);q.dropSessionsOf.run(id);st.audit(user.id,'fitter access','Enabled fitter '+name+'; existing sessions revoked');
      return send(res,200,{ok:true,name});
    }
    if (p === '/api/users') return send(res, 200, {users:q.users.all().map(u => ({id:u.id, name:u.name, role:u.role, active:!!u.active}))});
    if (p.startsWith('/api/db/')) return dbRoute(req, res, url, user, p.slice(8));
    if (p === '/api/cmd' && req.method === 'POST'){ const body = await readJson(req); return send(res, 200, await cmds.run(String(body.cmd || ''), body, user)); }
    if (p === '/api/status') return send(res, 200, cmds.status());
    if (p === '/api/shopify' && req.method === 'POST') return shopifyRoute(req, res, user);
    if (p === '/api/shopify/status') return send(res, 200, {ready:shop.ready(), store:shop.store});
    if (p === '/api/geo' && req.method === 'GET') return geoRoute(res, url);
    if (p === '/api/assets' && req.method === 'POST') return assetUpload(req, res, user);
    if (p.startsWith('/api/assets/') && req.method === 'DELETE'){
      const id = p.slice(12); if (!/^[0-9a-f]{32}$/.test(id)) return fail(res, 400, 'invalid_request', 'Bad id.');
      const had = !!q.asset.get(id); q.dropAsset.run(id); try { fs.unlinkSync(path.join(dataDir, 'assets', id)); } catch (e) {}
      st.audit(user.id, 'picture removed', id); return send(res, 200, {deleted:had});
    }
    if (p.startsWith('/_blob/')){
      const id = p.slice(7), a = /^[0-9a-f]{32}$/.test(id) ? q.asset.get(id) : null; if (!a) return fail(res, 404, 'not_found', 'Not found.');
      return send(res, 200, fs.readFileSync(path.join(dataDir, 'assets', id)), {'content-type':a.type, 'cache-control':'private, max-age=86400'});
    }
    if (p === '/api/events'){
      res.writeHead(200, {'content-type':'text/event-stream', 'cache-control':'no-store', 'connection':'keep-alive', 'x-accel-buffering':'no'}); res.write(': connected\n\n');
      res.write('event: version\ndata: ' + JSON.stringify({v:VERSION}) + '\n\n');
      listeners.add(res); req.on('close', () => listeners.delete(res)); return;
    }
    fail(res, 404, 'not_found', 'Not found.');
  }
  const server = http.createServer((req, res) => {
    handle(req, res).catch(e => { if (res.headersSent) return res.end(); if (e && e.status) return send(res, e.status, {error:Object.assign({code:e.code, message:e.message}, e.more || {})}); log('ERROR ' + (e && e.stack || e)); fail(res, 500, 'server_error', 'Something went wrong on the server.'); });
  });
  const teams=require('./lib/fitting-teams').make({st,now,broadcast,cmds,texter});
  teams.seed();
  const teamBeat=setInterval(()=>teams.notify().catch(()=>log('Team notification check failed')),30000);teamBeat.unref();
  const backupBeat=setInterval(()=>backup.tick().catch(()=>{}),Number(env.BACKUP_CHECK_MS)||600000);backupBeat.unref();
  const costBeat=setInterval(()=>{try{financePrivacy.make({st,L,now}).refresh();}catch(e){log('Owner cost refresh failed');}},60000);costBeat.unref();
  const beat = setInterval(() => listeners.forEach(r => { try { r.write(': keep\n\n'); } catch (e) {} }), 25000); beat.unref();
  return { server, store:st, backup, ensureUser, version:VERSION, rules:L, commands:cmds, rollEnds, autoOrders, supplierMail, lowStock, dropLive(){ listeners.forEach(r => { try { r.end(); } catch (e) {} }); listeners.clear(); }, close(){ textCredit.stop();trade.close(); clearInterval(beat); clearInterval(backupBeat); clearInterval(costBeat); clearInterval(teamBeat); cmds.stop(); supplierMail.stop(); autoOrders.stop(); lowStock.stop(); operationsInbox.stop(); performance.stop(); listeners.forEach(r => { try { r.end(); } catch (e) {} }); server.closeAllConnections && server.closeAllConnections(); server.close(); st.close(); },
    /* for the owner's tools and the tests */
    disableUser(id){ const u = q.userById.get(id); if (u){ q.setUser.run(u.name, u.role, 0, id); q.dropSessionsOf.run(id); } } };
}

if (require.main === module){
  const app = create(), port = Number(process.env.PORT) || 3000;
  app.server.listen(port, () => console.log('IFD Shop Operations listening on ' + port));
}
module.exports = { create, ROLES, SHOP_ROLES };
