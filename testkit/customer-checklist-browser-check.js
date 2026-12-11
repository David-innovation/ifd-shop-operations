'use strict';
/* The customer's sign-off screen: they go through the fitter's checklist item by item, cannot sign until every item is answered,
   and one "Not done" turns it into unfinished work with a do-not-pay notice. Made-up customers on the stand-in Shopify.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/customer-checklist-browser-check.js */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), fakeMail = require('./fake-mail'), fakeTwilio = require('./fake-twilio'), { docPath } = require('../lib/store'), fw = require('../lib/fitter-work');
const OUT = process.env.SHOTS || ''; let stage = '', pageRef = null;
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-checklist-')), texts = [], shop = fake.make(), mailbox = fakeMail.make(), twilio = fakeTwilio.make(), mailPort = await mailbox.listen();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret', SMTP_HOST:'127.0.0.1', SMTP_PORT:String(mailPort), SMTP_SECURE:'off', SMTP_USER:'shop@example.test', SMTP_PASS:'mail-test-pass', EMAIL_FROM:'Innovation Flooring Direct <shop@example.test>', ...twilio.env},
    fetch:(url, init) => twilio.handles(url) ? twilio.fetchImpl(url, init) : shop.fetchImpl(url, init), sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const L = app.rules, get = id => app.store.getDoc('jobs/' + id).data, ids = fw.checks(['laminate']).map(c => c.id);
  app.ensureUser('Tess', '07700900002', 'fitter');
  const seed = id => app.store.setDoc(docPath('jobs/' + id), {id, v:1, ref:'ZZ-' + id, source:'shop', status:'open', type:'Fitting', sizeCheck:'verified', fitter:'Tess', date:L.todayISO(), slot:'', diary:true, shopifyClosed:false, total:150, fitterDue:150, pay:{}, notes:'', quote:[], drafts:{}, log:{},
    customer:{name:'ZZ TEST ' + id, phone:'07700900555', email:'zz-' + id + '@example.test', address:'1 Test Street', postcode:'G81 1XP'}, pre:{},
    lines:{l1:{n:1, title:'Test laminate', sub:'', unit:'packs', qty:8, hold:'draft', holdRef:'#D1', state:'allocated', bay:'W4-01', picked:true, checked:true, price:0}},
    rooms:{r1:{n:1, name:'Lounge', len:3, wid:3.8, area:11.4, source:'shop', status:'verified', verBy:'Shop', verRole:'shop', verOn:L.todayISO()}},
    fitterWork:{profiles:['laminate'], checks:Object.fromEntries(ids.map(k => [k, {state:'done'}]))}});
  seed('refuse'); seed('happy'); app.store.setDoc(docPath('settings/main'), {msgs:{testOnly:false}});
  assert.deepEqual(fw.completionProblems(get('happy')), []); assert.equal(L.canComplete(get('happy')).why.join(' '), '');
  const page = await browser.newPage({viewport:{width:390, height:844}}), errors = []; page.on('pageerror', e => errors.push(e.message)); pageRef = page;
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900002'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2'); await page.waitForSelector('button.diary-job');
  const openJob = async id => { await page.locator('button.diary-job').filter({hasText:'ZZ TEST ' + id}).first().click(); const card = page.locator('[data-job-key]').filter({has:page.locator('h2', {hasText:'ZZ-' + id})}); await card.getByRole('button', {name:'Open customer sign-off', exact:true}).click(); await page.waitForSelector('dialog[open] .customer-check'); return card; };
  const dlg = page.locator('dialog[open]');
  const signIt = async name => { await dlg.getByLabel('Customer name').fill(name); await dlg.locator('canvas').scrollIntoViewIfNeeded(); const box = await dlg.locator('canvas').boundingBox(); await page.mouse.move(box.x + 30, box.y + 60); await page.mouse.down(); await page.mouse.move(box.x + 120, box.y + 30, {steps:6}); await page.mouse.move(box.x + 220, box.y + 70, {steps:6}); await page.mouse.up(); };

  /* 1. nothing can be signed until every item has an answer, and one "Not done" stops the sign-off and the payment */
  let card = await openJob('refuse');
  assert.equal(await dlg.locator('.customer-check-row').count(), ids.length);
  assert.equal(await dlg.getByLabel('Customer name').isVisible(), false);                               // no name, no signature box, no button yet
  assert.match(await dlg.innerText(), new RegExp(ids.length + ' still to check'));
  if (OUT) await page.screenshot({path:path.join(OUT, 'customer-checklist-start.png')});
  const yes = dlg.getByRole('button', {name:'Yes, done', exact:true}), no = dlg.getByRole('button', {name:'Not done', exact:true});
  for (let i = 0; i < ids.length - 1; i++) await yes.nth(i).click();
  assert.equal(await dlg.getByLabel('Customer name').isVisible(), false); assert.match(await dlg.innerText(), /1 still to check/);
  await yes.nth(ids.length - 1).click();
  assert.equal(await dlg.getByLabel('Customer name').isVisible(), true); assert.match(await dlg.innerText(), /Your finished floor\./);
  await no.nth(4).click();                                                                              // the customer finds one thing not done
  let t = await dlg.innerText();
  assert.match(t, /Your fitting is not finished\./); assert.match(t, /Do not pay the fitter\./); assert.match(t, /Under no circumstances pay the fitting charge until the fitter has been back and the job is 100% complete\./);
  assert.match(t, /Your fitter must agree a return visit with you now, before leaving/); assert.match(t, /Confirm: the work is not finished/);
  if (OUT) { await page.waitForTimeout(600); await page.screenshot({path:path.join(OUT, 'customer-checklist-not-done.png')}); await dlg.locator('.customer-check-warn').scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await page.screenshot({path:path.join(OUT, 'customer-checklist-do-not-pay.png')}); }
  await signIt('ZZ TEST refuse'); await dlg.getByRole('button', {name:'Confirm: the work is not finished', exact:true}).click();
  stage = 'wait 1'; await page.waitForFunction(() => /Do not pay the fitter\.\s+Your fitter must now agree a return visit/.test(document.querySelector('dialog[open]')?.innerText || ''));
  assert.match(await dlg.innerText(), /We have sent you this in writing as well\./);
  if (OUT) await page.screenshot({path:path.join(OUT, 'customer-checklist-thanks.png')});
  let j = get('refuse'), failed = ids[4];
  assert.equal(j.status, 'open'); assert.equal(j.ret, 'needed'); assert.equal(j.fitterWork.checks[failed].state, 'pending'); assert.equal(j.fitterWork.issues['check_' + failed].state, 'open');
  const rec = Object.values(j.customerSignoffs)[0]; assert.deepEqual(rec.failed, [failed]); assert.equal(rec.confirmed.length, ids.length - 1); assert.equal(rec.outcome, 'issues');
  await app.commands.poll(); await app.commands.poll();
  const sms = twilio.state.sent.filter(x => /your fitting is not finished/.test(x.body)); assert.equal(sms.length, 1, 'the customer is texted not to pay'); assert.match(sms[0].body, /Do not pay the fitter until the job is 100% complete/); assert.match(sms[0].body, /Your fitter must book a return visit with you before leaving/);
  const mail = mailbox.state.got.filter(m => /Your fitting is not finished yet/.test(m.subject || '')); assert.equal(mail.length, 1, 'and emailed'); assert.match(mail[0].text, /Under no circumstances pay the fitting charge until the fitter has been back and the job is 100% complete/);
  await dlg.getByRole('button', {name:'Return to fitter', exact:true}).click(); stage = 'wait 2'; await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await page.waitForTimeout(800); { const again = page.locator('button.diary-job').filter({hasText:'ZZ TEST refuse'}).first(); if (await again.isVisible().catch(() => false)) await again.click(); }   // the job normally stays open after the sign-off
  card = page.locator('[data-job-key]').filter({has:page.locator('h2', {hasText:'ZZ-refuse'})});
  stage = 'wait 3'; await page.waitForFunction(() => /Unfinished work is recorded on this job\. Agree the return visit with the customer and book it in your diary now, before you leave\./.test(document.body.innerText));
  assert.equal(await card.getByRole('button', {name:'Open customer sign-off', exact:true}).isDisabled(), true);     // it cannot be signed off as finished now

  /* 2. every item checked and agreed: the job signs off as before */
  await page.goto(base + '/appointments'); await page.waitForSelector('button.diary-job');
  await openJob('happy');
  for (let i = 0; i < ids.length; i++) await yes.nth(i).click();
  await signIt('ZZ TEST happy'); await dlg.getByRole('button', {name:'Confirm & sign off', exact:true}).click();
  stage = 'wait 4'; await page.waitForFunction(() => /Your completed fitting has been signed off/.test(document.querySelector('dialog[open]')?.innerText || ''));
  j = get('happy'); assert.equal(j.status, 'done'); assert.equal(Object.values(j.customerSignoffs)[0].confirmed.length, ids.length); assert.equal(Object.values(j.customerSignoffs)[0].checklist.length, ids.length);
  /* 3. the customer's own copy went to their phone, and opens as a page only they were sent */
  await app.commands.poll();
  const copySms = twilio.state.sent.filter(x => /was signed off as finished/.test(x.body)); assert.equal(copySms.length, 1, 'the customer is texted their copy');
  assert.match(copySms[0].body, /in the name of ZZ TEST happy\. Your copy: https:\/\/\S+\/signed-copy\/[A-Za-z0-9_-]{43} If you did not check and sign this yourself, call 01419525200\./);
  const copyPath = /(\/signed-copy\/[A-Za-z0-9_-]{43})/.exec(copySms[0].body)[1], copy = await browser.newPage({viewport:{width:390, height:844}}); copy.on('pageerror', e => errors.push(e.message));
  await copy.goto(base + copyPath); const ct = await copy.locator('body').innerText();
  assert.match(ct, /Your fitting was signed off as finished\./); assert.match(ct, /Name given: ZZ TEST happy/); assert.equal(ct.split('You confirmed: done').length - 1, ids.length); assert.match(ct, /Did you check and sign this yourself\?/);
  assert.ok(await copy.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the copy page fits a phone'); assert.ok(await copy.locator('svg polyline').count() >= 1);
  if (OUT) { await copy.screenshot({path:path.join(OUT, 'signed-copy-top.png')}); await copy.screenshot({path:path.join(OUT, 'signed-copy-full.png'), fullPage:true}); }
  await copy.close();
  /* 4. the quiet checks: nothing on the fitter's phone, plain on the shop's screens */
  const fitterSees = await page.evaluate(async () => (await (await fetch('/api/appointments', {headers:{'x-ifd':'1'}})).text()));
  assert.doesNotMatch(fitterSees, /"audit"|answered in|whole sign-off|signed-copy/); assert.doesNotMatch(await page.locator('body').innerText(), /Sign-off checks|answered in/);
  const flags = get('happy').customerSignoffs[Object.keys(get('happy').customerSignoffs)[0]].audit.flags.join(' | ');
  assert.match(flags, /checklist items were answered in \d+ seconds?/);                                  // this run tapped through the list far faster than a person reads it
  const shopPage = await browser.newPage({viewport:{width:1280, height:1100}}); shopPage.on('pageerror', e => errors.push(e.message)); pageRef = shopPage;
  await shopPage.goto(base); await shopPage.locator('#chooseText').click({timeout:3000}).catch(() => {}); await shopPage.fill('#mobile', '07700900001'); await shopPage.click('#b1'); await shopPage.waitForSelector('#code:visible');
  await shopPage.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await shopPage.click('#b2'); stage = 'shop home';
  await shopPage.getByLabel('Show test jobs').check(); await shopPage.getByRole('button', {name:'Review work', exact:true}).click(); await shopPage.waitForFunction(() => /Check this sign-off with the customer/.test(document.body.innerText), null, {timeout:15000});
  if (OUT) await shopPage.screenshot({path:path.join(OUT, 'shop-needs-attention.png'), fullPage:true});
  stage = 'shop sheet'; await shopPage.getByRole('button', {name:'View signed job', exact:true}).first().click(); await shopPage.waitForSelector('#sheet:not([hidden])');
  const st = await shopPage.locator('#sheet').innerText();
  assert.match(st, /Sign-off checks \(shop only\):/); assert.match(st, /checklist answered in \d+ sec/); assert.match(st, /copy texted to the customer/); assert.match(st, /Worth a call to the customer/); assert.match(st, /checklist items were answered in \d+ seconds?/);
  if (OUT) { await shopPage.locator('.signoff-checks').first().scrollIntoViewIfNeeded(); await shopPage.screenshot({path:path.join(OUT, 'shop-signoff-checks.png')}); }
  await shopPage.close();
  assert.deepEqual(errors, []);
  await browser.close(); app.close(); mailbox.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('ALL PASS: checklist shown to the customer, no signing until every item is answered, one Not done stops sign-off and payment, full agreement still signs off, the customer gets their own copy, and only the shop sees the checks');
})().catch(async e => { let extra = ''; try { extra = (await pageRef.locator('dialog[open]').innerText()).replace(/\s+/g, ' ').slice(-400); } catch (x) { try { extra = 'no dialog; body: ' + (await pageRef.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 1500) + ' | buttons: ' + (await pageRef.locator('nav button, .nav button, #nav button').allInnerTexts()).join(',').slice(0, 400) + ' | jobs: ' + (await pageRef.locator('button.diary-job').allInnerTexts()).join(' // ').replace(/\s+/g, ' ').slice(0, 500) + ' | tabs: ' + (await pageRef.locator('[role=tab], .diary-tab').allInnerTexts()).join(','); } catch (y) {} } console.error('FAILED at ' + stage + ':', e.message.split('\n')[0], '|', extra); process.exit(1); });
