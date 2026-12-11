'use strict';
/* Stair runners (template visit, stitching, final fit) and the Gripfill visit on concrete, on the shop's real screens.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/staged-visits-browser-check.js
   Made-up customers only; the stand-in Shopify is used so nothing real is touched. */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server'), fake = require('./fake-shopify'), { docPath } = require('../lib/store'), Stairs = require('../lib/walkin-stairs');
const OUT = process.env.SHOTS || '';
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-staged-')), texts = [], shop = fake.make();
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001', SHOPIFY_STORE:'innovationflooring', SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'},
    fetch:shop.fetchImpl, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:1280, height:1100}}), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const L = app.rules, get = id => app.store.getDoc('jobs/' + id).data, day = n => L.addDays(L.todayISO(), n);
  const shot = async name => { if (OUT) await page.screenshot({path:path.join(OUT, name + '.png'), fullPage:true}); };
  const spec = {floor:'carpet', fitting:true, underlay:true, gripper:true, bars:{cc:0, cf:0, ff:0}};
  const seed = (id, rooms) => app.store.setDoc(docPath('jobs/' + id), {id, v:1, ref:'ZZ-' + id, status:'open', type:'Fitting', sizeCheck:'fitter', fitter:'Tess', date:day(10), diary:false,
    customer:{name:'ZZ TEST ' + id, phone:'07700900555', address:'1 Test Street', postcode:'G81 1XP'}, brief:{choices:[{k:'c', title:'Test Twist · Silver', type:'Carpet roll', unit:'m', w:4}], rooms:[]}, rooms, lines:{}, quotes:{}, pre:{}});
  const stairs = Object.assign({n:1, name:'Stairs', want:'c', source:'shop', status:'unverified', concrete:true, spec},
    Stairs.room({count:13, width:{unit:'cm', value:'90', inches:''}, run:{unit:'cm', value:'45', inches:''}, coverage:'runner', finish:'whipping', runnerWidth:{unit:'cm', value:'69', inches:''}, turns:[]}, 'Stairs'));
  seed('runner', {stairs}); seed('concrete', {bed:{n:1, name:'Bedroom', want:'c', len:4, wid:3, area:12, source:'shop', status:'unverified', concrete:true, spec}});
  await page.goto(base); await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2');
  await page.waitForFunction(() => document.querySelector('#storeText')?.textContent === 'Shopify live');
  const open = async id => { if (await page.locator('#sheet:not([hidden])').count()) await page.locator('#sheet').getByRole('button', {name:'Close', exact:true}).first().click(); await page.getByRole('button', {name:'All jobs', exact:true}).click(); await page.locator('#view .row').filter({hasText:'ZZ TEST ' + id}).first().click(); await page.waitForSelector('#sheet:not([hidden])'); };
  const sheet = () => page.locator('#sheet').innerText(), modal = page.locator('#modal');
  const setDate = async d => page.evaluate(v => { const el = document.querySelector('#preDate'); el.value = v; el.dispatchEvent(new Event('change', {bubbles:true})); }, d);
  const closed = () => page.waitForFunction(() => document.querySelector('#modal').hidden, null, {timeout:15000}).catch(async () => { throw Error(await modal.innerText()); });

  /* 1. a runner on concrete stairs: template visit, the four days, Gripfill at the template, stitching */
  await open('runner');
  let t = await sheet(); assert.match(t, /Stair runner: two visits/i); assert.match(t, /1\. Template not booked/); assert.match(t, /glued down with Gripfill at the template visit/);
  await page.locator('#sheet').getByRole('button', {name:'Book the template visit', exact:true}).click();
  assert.match(await modal.innerText(), /Book the runner template visit/); assert.match(await modal.innerText(), /Visit 1 of 2/);
  assert.equal(await modal.locator('input[name=preKind]').count(), 1);                              // only this kind of visit is offered
  await setDate(day(8)); await modal.getByRole('button', {name:'Book the visit', exact:true}).click();
  await page.waitForFunction(() => /at least 4 days after the template visit/.test(document.querySelector('#modal').innerText));   // two days before the final fit: refused
  await setDate(day(3)); await modal.getByRole('button', {name:'Book the visit', exact:true}).click(); await closed();
  let j = get('runner'), v = Object.values(j.pre)[0];
  assert.equal(v.kind, 'template'); assert.equal(v.status, 'booked'); assert.equal(v.date, day(3)); assert.equal(v.who, 'Tess');
  assert.match(L.canConfirmDiary(j, {}, {}).why.join(' '), /Not marked done yet/);
  await page.waitForFunction(() => /Runner template visit/.test(document.querySelector('#sheet').innerText)); await shot('runner-1-template-booked');
  assert.equal(await page.locator('#sheet').getByRole('button', {name:'Submit findings', exact:true}).count(), 0);
  await page.locator('#sheet').getByRole('button', {name:'Mark done', exact:true}).click();
  assert.equal(await modal.locator('#stagedWho').inputValue(), 'Tess');
  await modal.locator('#stagedSizes').check(); await modal.getByRole('button', {name:'Mark as done', exact:true}).click();
  await page.waitForFunction(() => /Tick that the gripper was glued down/.test(document.querySelector('#modal').innerText));
  await modal.locator('#stagedGlued').check(); await modal.getByRole('button', {name:'Mark as done', exact:true}).click(); await closed();
  j = get('runner'); v = Object.values(j.pre)[0];
  assert.equal(v.status, 'done'); assert.equal(v.glued, true); assert.equal(j.rooms.stairs.status, 'verified'); assert.equal(j.rooms.stairs.verVia, Object.keys(j.pre)[0]);
  assert.match(L.canConfirmDiary(j, {}, {}).why.join(' '), /stitching is not marked done/);
  await page.waitForFunction(() => /Stitching to do/.test(document.querySelector('#sheet').innerText)); await shot('runner-2-stitching');
  await page.locator('#sheet').getByRole('button', {name:'Stitching done', exact:true}).click();
  await modal.locator('#stitchWho').fill('Workshop'); await modal.getByRole('button', {name:'Mark stitching as done', exact:true}).click(); await closed();
  j = get('runner'); assert.equal(j.stitching.byName, 'Workshop'); assert.equal(L.stagedProblems(j).join(" "), "");
  await page.waitForFunction(() => /2\. Stitching done/.test(document.querySelector('#sheet').innerText)); await shot('runner-3-ready');

  /* 2. a carpet on concrete, no runner: the Gripfill visit has to be before the fitting day */
  await open('concrete');
  t = await sheet(); assert.match(t, /Concrete floor: Gripfill visit/i); assert.doesNotMatch(t, /Stair runner: two visits/i);
  await page.locator('#sheet').getByRole('button', {name:'Book the Gripfill visit', exact:true}).click();
  assert.match(await modal.innerText(), /Book the gripfill visit/i);
  await setDate(day(10)); await modal.getByRole('button', {name:'Book the visit', exact:true}).click();
  await page.waitForFunction(() => /at least a day before the fitting/.test(document.querySelector('#modal').innerText));
  await setDate(day(9)); await modal.getByRole('button', {name:'Book the visit', exact:true}).click(); await closed();
  j = get('concrete'); assert.equal(Object.values(j.pre)[0].kind, 'gripfill'); assert.equal(L.stagedProblems(j).join(" "), "");
  await page.waitForFunction(() => /Gripfill visit/.test(document.querySelector('#sheet').innerText) && !/Book the Gripfill visit/.test(document.querySelector('#sheet').innerText));
  await page.locator('#sheet').getByRole('button', {name:'Mark done', exact:true}).click();
  await modal.getByRole('button', {name:'Mark as done', exact:true}).click(); await closed();
  assert.equal(Object.values(get('concrete').pre)[0].status, 'done'); await shot('concrete-done');
  /* the room dialog carries the concrete tick, and unticking it takes the visit off the job's needs */
  await page.locator('#sheet').getByRole('button', {name:'Correct', exact:true}).first().click();
  assert.equal(await modal.locator('#roomConcrete').isChecked(), true);
  await modal.locator('#roomConcrete').uncheck(); await modal.getByRole('button', {name:'Save the room', exact:true}).click(); await closed();
  assert.equal(get('concrete').rooms.bed.concrete, false); assert.equal(L.stagedNeeds(get('concrete')).gripfill, false);

  /* 3. the fitter's own phone page: the template visit is listed, with what to do, and is marked done there */
  app.ensureUser('Tess', '07700900002', 'fitter');
  seed('fit', {stairs}); app.store.updateDoc(docPath('jobs/fit'), {pre:{t:{kind:'template', who:'Tess', date:day(0), slot:'AM', n:1, status:'booked', at:new Date().toISOString()}}});
  const phone = await browser.newPage({viewport:{width:390, height:844}}); phone.on('pageerror', e => errors.push('fitter page: ' + e.message));
  await phone.context().clearCookies();
  await phone.goto(base); await phone.locator('#chooseText').click({timeout:3000}).catch(() => {}); await phone.fill('#mobile', '07700900002'); await phone.click('#b1'); await phone.waitForSelector('#code:visible');
  await phone.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await phone.click('#b2');
  await phone.waitForSelector('#stagedVisits');
  t = await phone.locator('#stagedVisits').innerText();
  assert.match(t, /Visits before the fitting · 1/); assert.match(t, /Runner template visit · ZZ TEST fit/); assert.match(t, /13 straight steps/); assert.match(t, /also glue the gripper down with Gripfill in Stairs/);
  assert.doesNotMatch(await phone.locator('body').innerText(), /£/);                                   // no prices on the fitter's page
  assert.equal(await phone.locator('#diaryView .diary-job').filter({hasText:'Runner template visit'}).count(), 1);   // and it sits on today in their diary
  await phone.locator('#stagedVisits').getByRole('button', {name:'Mark this visit done', exact:true}).click();
  await phone.locator('#stagedVisits').getByRole('button', {name:'Save: visit done', exact:true}).click();
  await phone.waitForFunction(() => /Tick that the gripper is glued down/.test(document.querySelector('#stagedVisits').innerText));
  await phone.getByLabel('The stair sizes on the job match my template').check(); await phone.getByLabel('The gripper is glued down with Gripfill').check();
  await phone.getByLabel('Notes for the stitching and the final fit').fill('Bullnose bottom step');
  if (OUT) await phone.screenshot({path:path.join(OUT, 'fitter-page.png'), fullPage:true});
  await phone.locator('#stagedVisits').getByRole('button', {name:'Save: visit done', exact:true}).click();
  await phone.waitForFunction(() => !document.querySelector('#stagedVisits') && /Runner template visit marked done/.test(document.querySelector('#status').textContent));
  j = get('fit'); assert.equal(j.pre.t.status, 'done'); assert.equal(j.pre.t.doneBy, 'Tess'); assert.equal(j.pre.t.glued, true); assert.equal(j.rooms.stairs.status, 'verified');
  assert.deepEqual(errors, []);
  await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('ALL PASS: runner template visit, four-day gap, Gripfill at the template, stitching, Gripfill visit, concrete tick, fitter phone page');
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
