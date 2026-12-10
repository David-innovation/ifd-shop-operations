'use strict';
/* Customer emails go out through a mailbox the shop already has, or any mail service, over SMTP.
   Until its details are in the environment nothing is sent, and the system says so rather than pretending.
   A message only counts as sent once the mail server has accepted it and given a reference. */
const net = require('node:net'), tls = require('node:tls'), crypto = require('node:crypto'), os = require('node:os');

function addrOf(s){ const m = /<([^<>\s]+@[^<>\s]+)>/.exec(String(s || '')); return (m ? m[1] : String(s || '')).trim(); }
function nameOf(s){ const m = /^\s*"?([^"<]*?)"?\s*<[^<>]+>\s*$/.exec(String(s || '')); return m ? m[1].trim() : ''; }
function validEmail(s){ s = String(s || ''); return s.length <= 254 && /^[^@\s<>"',;:\\]+@[^@\s<>"',;:\\]+\.[^@\s<>"',;:\\]{2,}$/.test(s); }
function encWord(s){ s = String(s || '').replace(/[\r\n]+/g, ' '); return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?='; }
const fail = (message, code) => Object.assign(new Error(message), {code:code || 'mail_failed'});

/* one reply from the mail server at a time, however the bytes arrive */
function talker(socket){
  let buf = '', lines = [], dead = null; const ready = [], waiting = [];
  const give = r => { const w = waiting.shift(); if (w) w.resolve(r); else ready.push(r); };
  const stop = e => { if (dead) return; dead = e || fail('The mail server closed the connection.'); waiting.splice(0).forEach(w => w.reject(dead)); };
  socket.on('data', chunk => {
    buf += chunk.toString('utf8');
    for (;;){
      const i = buf.indexOf('\n'); if (i === -1) break;
      const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); lines.push(line);
      if (/^\d{3}( |$)/.test(line)){ give({code:Number(line.slice(0, 3)), text:lines.join(' ')}); lines = []; }
    }
  });
  socket.on('error', e => stop(fail('The mail server could not be reached: ' + (e && e.message || e))));
  socket.on('timeout', () => { stop(fail('The mail server did not answer in time.')); socket.destroy(); });
  socket.on('close', () => stop());
  const read = () => ready.length ? Promise.resolve(ready.shift()) : dead ? Promise.reject(dead) : new Promise((resolve, reject) => waiting.push({resolve, reject}));
  return { read, alive: () => !dead, cmd: line => { if (dead) return Promise.reject(dead); socket.write(line + '\r\n'); return read(); } };
}
function want(reply, codes, step){
  if ([].concat(codes).indexOf(reply.code) !== -1) return reply;
  const text = String(reply.text || '').replace(/^\d{3}[ -]?/, '').slice(0, 200);
  if (step === 'sign-in') throw fail('The mail server refused the sign-in. Check the mailbox name and password in the hosting settings. (' + reply.code + ' ' + text + ')', 'mail_auth');
  if (step === 'recipient') throw fail('The mail server would not take that address: ' + reply.code + ' ' + text, 'mail_recipient');
  throw fail('The mail server refused the message at ' + step + ': ' + reply.code + ' ' + text);
}

function make(env, log){
  const host = env.SMTP_HOST || '', port = Number(env.SMTP_PORT) || 465, user = env.SMTP_USER || '', pass = env.SMTP_PASS || '';
  const from = env.EMAIL_FROM || user, fromAddr = addrOf(from), fromName = nameOf(from) || env.EMAIL_NAME || '', replyTo = addrOf(env.EMAIL_REPLY_TO || '');
  const mode = env.SMTP_SECURE || (port === 587 ? 'starttls' : 'tls');            /* tls, starttls, or off (tests only) */
  const ready = !!(host && validEmail(fromAddr) && (mode === 'off' || (user && pass)));
  const helo = (env.SMTP_HELO || fromAddr.split('@')[1] || os.hostname() || 'localhost').replace(/[^A-Za-z0-9.-]/g, '');
  const open = (wait = 20000) => new Promise((resolve, reject) => {
    const s = mode === 'tls' ? tls.connect({host, port, servername:host}) : net.connect({host, port});
    s.setTimeout(wait);
    s.once('error', e => reject(fail('The mail server could not be reached: ' + (e && e.message || e))));
    s.once(mode === 'tls' ? 'secureConnect' : 'connect', () => resolve(s));
  });
  const b64 = buf => buf.toString('base64').replace(/(.{76})/g, '$1\r\n');
  /* files go after the message in a multipart/mixed wrapper; only plain names reach the header */
  function withFiles(msg, files){
    const cut = msg.indexOf('\r\n\r\n'), head = msg.slice(0, cut).split('\r\n'), body = msg.slice(cut + 4), outer = 'ifd-files-' + crypto.randomBytes(12).toString('hex');
    const keep = head.filter(h => !/^Content-(Type|Transfer-Encoding):/i.test(h)), inner = head.filter(h => /^Content-(Type|Transfer-Encoding):/i.test(h));
    keep.push('Content-Type: multipart/mixed; boundary="' + outer + '"');
    let out = keep.join('\r\n') + '\r\n\r\n--' + outer + '\r\n' + inner.join('\r\n') + '\r\n\r\n' + body;
    for (const f of files){
      const name = String(f.filename || 'file').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120), type = /^[a-z]+\/[a-z0-9.+-]+$/i.test(f.type || '') ? f.type : 'application/octet-stream';
      out += '\r\n--' + outer + '\r\nContent-Type: ' + type + '; name="' + name + '"\r\nContent-Disposition: attachment; filename="' + name + '"\r\nContent-Transfer-Encoding: base64\r\n\r\n' + b64(Buffer.from(f.data));
    }
    return out + '\r\n--' + outer + '--';
  }
  function build(m, id){ const msg = buildOne(m, id); return Array.isArray(m.attachments) && m.attachments.length ? withFiles(msg, m.attachments) : msg; }
  function buildOne(m, id){
    const boundary='ifd-'+crypto.randomBytes(12).toString('hex');
    const head = ['From: ' + (fromName ? encWord(fromName) + ' ' : '') + '<' + fromAddr + '>', 'To: <' + m.to + '>', 'Subject: ' + encWord(m.subject || ''), 'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
      'Message-ID: <' + id + '>', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64'];
    if (/^<[^<>\s\r\n]{1,990}>$/.test(m.inReplyTo||'')) { head.push('In-Reply-To: '+m.inReplyTo); head.push('References: '+m.inReplyTo); }
    if (validEmail(replyTo)) head.push('Reply-To: <' + replyTo + '>');
    const body = Buffer.from(String(m.text || '').replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
    if(m.html){
      const heads=head.filter(h=>!/^Content-(Type|Transfer-Encoding):/i.test(h));heads.push('Content-Type: multipart/alternative; boundary="'+boundary+'"');
      const html=Buffer.from(require('./email-brand').harden(m.html),'utf8').toString('base64').replace(/(.{76})/g,'$1\r\n');
      return heads.join('\r\n')+'\r\n\r\n--'+boundary+'\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n'+body+'\r\n--'+boundary+'\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n'+html+'\r\n--'+boundary+'--';
    }
    return head.join('\r\n') + '\r\n\r\n' + body;
  }
  /* resolves with the reference the mail server gave once it has taken the message; rejects with a plain reason otherwise */
  async function send(m){
    if (!ready) throw fail('Email sending has not been set up yet.', 'not_set_up');
    if (!validEmail(m.to)) throw fail('That is not an email address.', 'mail_recipient');
    const id = crypto.randomBytes(12).toString('hex') + '@' + (fromAddr.split('@')[1] || 'localhost');
    const big = Array.isArray(m.attachments) && m.attachments.length;
    let sock = await open(big ? 180000 : 20000), t = talker(sock);
    try {
      want(await t.read(), 220, 'hello');
      want(await t.cmd('EHLO ' + helo), 250, 'hello');
      if (mode === 'starttls'){
        want(await t.cmd('STARTTLS'), 220, 'securing the line');
        sock = await new Promise((resolve, reject) => { const s = tls.connect({socket:sock, servername:host}); s.once('error', e => reject(fail('The line to the mail server could not be secured: ' + (e && e.message || e)))); s.once('secureConnect', () => resolve(s)); });
        t = talker(sock); want(await t.cmd('EHLO ' + helo), 250, 'hello');
      }
      if (user){
        want(await t.cmd('AUTH LOGIN'), 334, 'sign-in');
        want(await t.cmd(Buffer.from(user, 'utf8').toString('base64')), 334, 'sign-in');
        want(await t.cmd(Buffer.from(pass, 'utf8').toString('base64')), 235, 'sign-in');
      }
      want(await t.cmd('MAIL FROM:<' + fromAddr + '>'), 250, 'the sender');
      want(await t.cmd('RCPT TO:<' + m.to + '>'), [250, 251], 'recipient');
      want(await t.cmd('DATA'), 354, 'the message');
      /* from here the message is in the mail server's hands. If its answer never comes back, it may or may not have gone:
         that is reported as not known, never as failed, so nobody sends it again blind. */
      if (!t.alive()) throw fail('The mail server closed the connection before the message was handed over.');
      let reply;
      try { reply = await t.cmd(build(m, id) + '\r\n.'); }
      catch (e){ throw Object.assign(fail('The message was handed to the mail server but its answer did not come back, so it is not known whether it went.', 'mail_unsure'), {unsure:true, ref:'<' + id + '>'}); }
      const done = want(reply, 250, 'the message');
      t.cmd('QUIT').catch(() => {});
      return {ref:'<' + id + '>', server:String(done.text || '').slice(0, 160)};
    } finally { setTimeout(() => { try { sock.destroy(); } catch (e) {} }, 200); }
  }
  return { ready, from:fromAddr, send };
}
module.exports = { make, validEmail, addrOf };
