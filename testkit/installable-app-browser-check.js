'use strict';
/* Chrome's own check that Floor Pilot can be installed as an app, before and after signing in, and that signing in
   still works with the background helper in place.
   Run with: PLAYWRIGHT=/opt/npm-tools/node_modules/playwright CHROME=/usr/bin/google-chrome node testkit/installable-app-browser-check.js */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright'), { create } = require('../server');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifd-pwa-b-')), texts = [];
  const app = create({env:{DATA_DIR:dir, INSECURE_COOKIES:'1', SESSION_PEPPER:'test', OWNER_NAME:'David', OWNER_MOBILE:'07700900001'}, sendText:async (to, body) => texts.push(body), log:() => {}});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://localhost:' + app.server.address().port;
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME || '/usr/bin/google-chrome', args:['--no-sandbox']});
  const ctx = await browser.newContext({viewport:{width:400, height:800}}), page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  const installable = async () => { const cdp = await ctx.newCDPSession(page); const r = await cdp.send('Page.getInstallabilityErrors'); return r.installabilityErrors.map(e => e.errorId).filter(id => id !== 'in-incognito'); };   /* the test browser is always private; a phone is not */
  await page.goto(base + '/'); await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller || navigator.serviceWorker.getRegistration().then(r => !!(r && r.active)), null, {timeout:15000});
  await page.waitForTimeout(500); assert.deepEqual(await installable(), [], 'Chrome can install it from the sign-in page');
  await page.locator('#chooseText').click({timeout:3000}).catch(() => {}); await page.fill('#mobile', '07700900001'); await page.click('#b1'); await page.waitForSelector('#code:visible');
  await page.fill('#code', /code: (\d{6})/.exec(texts.at(-1))[1]); await page.click('#b2'); await page.waitForSelector('#view', {timeout:15000});
  assert.equal(await page.locator('link[rel=manifest]').count(), 1); assert.deepEqual(await installable(), [], 'and from inside the app');
  assert.deepEqual(errors, []); await browser.close(); app.close(); fs.rmSync(dir, {recursive:true, force:true});
  console.log('PASS installable app: Chrome sees Floor Pilot as installable, signing in still works');
})().catch(e => { console.error(e); process.exit(1); });
