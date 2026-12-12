'use strict';
/* A carpet that only comes 4 m wide in a room wider than that both ways: the job plans a join by itself, says so on
   the job, lets the shop allow three pieces as a last resort, and prints the join on the cutting sheet.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/carpet-joins-browser-check.js [screenshot folder]
   Made-up customers only; the stand-in Shopify is used so nothing real is touched. */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store');
const OUT = process.argv[2] || process.env.SHOTS || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-joins-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  app.store.setDoc(docPath('settings/main'), {fitters:['Tess'], estimators:['Davy Snr'], bays:['W4-01']});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:1100}}), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const L = app.rules, get = id => app.store.getDoc('jobs/' + id).data, now = new Date().toISOString();
  const shot = async (name, sel, pg) => { if (!OUT) return; const p = pg || page; if (sel) await p.locator(sel).first().screenshot({path:path.join(OUT, name + '.png')}); else await p.screenshot({path:path.join(OUT, name + '.png'), fullPage:true}); };
  const spec = {floor:'carpet', fitting:true, underlay:true, gripper:true, bars:{cc:0, cf:0, ff:0}};
  const room = (n, name, len, wid, extra) => Object.assign({n, name, want:'c', len, wid, area:Math.round(len * wid * 100) / 100, source:'estimator', status:'verified', verBy:'Davy Snr', verAt:now, spec:Object.assign({}, spec, extra)});
  app.store.setDoc(docPath('jobs/join'), {id:'join', v:1, ref:'ZZ-JOIN', status:'open', type:'Fitting', sizeCheck:'estimator', diary:false, date:'', fitter:'',
    customer:{name:'ZZ TEST Mrs Wide', phone:'07700900555', address:'1 Test Street', postcode:'G81 1XP'},
    brief:{choices:[{k:'c', title:'Sirius · Silver Grey', type:'Carpet roll', unit:'m', w:4, widths:[4]}], rooms:[]},
    rooms:{lounge:room(1, 'Lounge', 5.0, 4.6), bed:room(2, 'Bedroom 1', 3.4, 3.0), bed2:room(3, 'Bedroom 2', 3.2, 2.6)}, lines:{}, quotes:{}, pre:{}});
  await app.commands.planCuts('join');
  let j = get('join'); assert.ok(j.cuttingApproval && j.cuttingApproval.auto, 'the plan made itself');
  let joins = j.cuttingApproval.plan.joins; assert.equal(joins.length, 1); assert.equal(joins[0].name, 'Lounge'); assert.ok(joins[0].strip.pieces <= 2);
  const all = j.cuttingApproval.plan.bins.flatMap(b => b.pieces);
  assert.ok(all.filter(p => p.join).every(p => p.pile === all.find(q => q.join && q.join.role === 'main').pile), 'main piece and strip share one pile direction');
  assert.ok(all.every(p => p.w <= 396), 'nothing is planned wider than the usable roll');

  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const open = async id => { await page.waitForFunction(i => { window.dispatchEvent(new CustomEvent('ifd-open-job', {detail:i})); return !document.querySelector('#sheet').hidden; }, id, {timeout:15000}); };
  const sheet = page.locator('#sheet');

  /* 1. the job says the lounge is joined, on the cutting plan and beside the room */
  await open('join'); await page.waitForSelector('#cutJoins');
  assert.match(await sheet.locator('#cutJoins').innerText(), /Wider than the roll, so joined with the pile the same way: Lounge \(join strip in (one piece|2 pieces)\)\./);
  await sheet.locator('#pricingMore > summary').click();
  let t = await sheet.innerText();
  assert.match(t, /Wider than the 4 m roll both ways\. Joined on the cutting plan: main piece the full width of the roll, plus a join strip 0\.84 m wide/);
  assert.match(t, /Wider than the 4 m roll both ways: planned with a join/); assert.match(t, /Joined on the cutting plan: main piece the full width of the roll, plus a join strip 0\.84 m wide/); assert.match(t, /Pile runs the same way in every piece/);
  assert.doesNotMatch(t, /needs a join or a fitting review|needs a reviewed join plan/i);
  await shot('1-job-joined', '#sheet');

  /* 2. three pieces is there as a last resort, and only when a person picks it */
  const pick = sheet.locator('#pjoin-lounge'); assert.equal(await pick.count(), 1); assert.equal(await pick.inputValue(), '2');
  assert.equal(await sheet.locator('#pjoin-bed').count(), 0, 'a room that is not joined is not offered it');
  await pick.selectOption('3');
  await page.waitForFunction(() => /three pieces allowed as a last resort/i.test(document.querySelector('#sheet').innerText), null, {timeout:15000});
  assert.equal(get('join').rooms.lounge.spec.joinPieces, 3);
  await app.commands.planCuts('join'); j = get('join'); assert.ok(L.cuttingApproved(j), 'the plan is made again for the new choice');
  assert.ok(j.cuttingApproval.plan.joins[0].strip.pieces <= 3);
  await sheet.locator('#pjoin-lounge').selectOption('2'); await page.waitForFunction(() => /one or two pieces only/i.test(document.querySelector('#sheet').innerText), null, {timeout:15000});
  assert.equal(get('join').rooms.lounge.spec.joinPieces ?? null, null);
  await app.commands.planCuts('join'); j = get('join'); assert.ok(j.cuttingApproval.plan.joins[0].strip.pieces <= 2);

  /* 3. the cutting sheet: join strips named, JOIN on the pieces, and the pile instruction */
  const print = page; await print.goto(base + '/cutting-plan?job=join'); const html = await print.content();
  assert.match(html, /Joined rooms\./); assert.match(html, /Lounge main piece/); assert.match(html, /Lounge join strip/); assert.match(html, /never turn a join strip/); assert.match(html, /Join pieces on this cut\./);
  if (OUT){ const pages = print.locator('section.page'); for (let i = 0; i < await pages.count(); i++) await pages.nth(i).screenshot({path:path.join(OUT, '2-sheet-' + (i + 1) + '.png')}); }

  assert.deepEqual(errors, []);
  await browser.close(); await new Promise(r => app.server.close(r));
  console.log('PASS carpet joins: planned by itself, shown on the job, three pieces only when picked, printed on the cutting sheet');
})().catch(e => { console.error(e); process.exit(1); });
