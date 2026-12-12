const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const L = require('../lib/rules').load(fs.readFileSync(path.join(__dirname, '../app/ifd-shop-operations.html'), 'utf8'));
const R = require('../lib/fitting-reminder');
const SHOP = {name:'Innovation Flooring Direct', phone:'0141 952 5200', email:'help@example.test', address:'2 South Elgin Place, Clydebank G81 1XP'};
const plain = x => JSON.parse(JSON.stringify(x));

function job(o = {}){
  return Object.assign({id:'cn1', ref:'M-CARE1', type:'Fitting', status:'open', date:'2026-12-20', customer:{name:'Jo Bloggs'},
    rooms:{r1:{n:1, name:'Lounge', len:4, wid:4, area:16, spec:{fitting:true, floor:'flooring', skirting:true, skirtingMetres:12}}},
    lines:{}, pay:{}, total:0,
    quotes:{q1:{n:1, at:'2026-12-01T09:00:00.000Z', lines:[{key:'prep', label:'Floor preparation materials', price:80}, {key:'skirting', label:'Skirting removal and refitting', price:60}]}}}, o);
}

test('screed and skirting notes are gentle and say what David asked', () => {
  assert.match(L.SCREED_NOTE, /up to 6 hours to set/); assert.match(L.SCREED_NOTE, /lighter colour/); assert.match(L.SCREED_NOTE, /plaster/);
  assert.doesNotMatch(L.SCREED_NOTE, /cup of tea/);
  assert.match(L.SKIRTING_NOTE, /fill the nail holes/); assert.match(L.SKIRTING_NOTE, /not part of our fitting/);
  for (const t of [L.SCREED_NOTE, L.SKIRTING_NOTE]) assert.doesNotMatch(t, /—|liable|unavoidable|between \d|o'clock|\bam\b|\bpm\b/i);
});

test('notes only show when the job has screed or skirting coming off', () => {
  assert.deepStrictEqual(plain(L.careNotes(job())).map(n => n.title), ['Your screed', 'Your skirting']);
  assert.deepStrictEqual(plain(L.careNotes(job({preparationRequired:{method:'plywood', area:10}}))).map(n => n.title), ['Your skirting']);
  const none = job({rooms:{r1:{n:1, name:'Lounge', len:4, wid:4, area:16, spec:{fitting:true, floor:'flooring'}}}, quotes:{q1:{n:1, at:'2026-12-01T09:00:00.000Z', lines:[{key:'fit', label:'Fitting', price:100}]}}});
  assert.deepStrictEqual(plain(L.careNotes(none)), []);
  assert.deepStrictEqual(plain(L.careNotes(job({type:'Collection'}))), []);
});

test('the quote, booking confirmation and reminder carry the notes', () => {
  const j = job(), q = L.quoteOf(j);
  const qm = L.quoteMessage(j, q, SHOP);
  assert.ok(qm.includes('Your screed\n' + L.SCREED_NOTE), qm); assert.ok(qm.includes(L.SKIRTING_NOTE));
  assert.doesNotMatch(qm, /marks and disturbed paintwork are unavoidable/);
  const cm = L.confirmMessage(j, SHOP);
  assert.ok(cm.includes('Your screed\n' + L.SCREED_NOTE)); assert.ok(cm.includes('Your skirting\n' + L.SKIRTING_NOTE));
  const body = R.text(j, plain(L.careNotes(j)));
  assert.ok(body.includes('Your screed\n' + L.SCREED_NOTE + '\n\nYour skirting\n' + L.SKIRTING_NOTE + '\n\nWe look forward'));
  const html = R.html(body); assert.match(html, /Your screed/); assert.match(html, /lighter colour/);
  assert.doesNotMatch(R.text(j), /Your screed|Your skirting/);
});

test('stair runner jobs explain the two visits in the quote, confirmation, reminder and quote email', () => {
  const j = job({rooms:{r1:{n:1, name:'Stairs', len:1, wid:1, area:1, spec:{fitting:true, floor:'carpet', runner:true}}}, quotes:{q1:{n:1, at:'2026-12-01T09:00:00.000Z', lines:[{key:'fit', label:'Fitting', price:100}]}}});
  assert.match(L.RUNNER_NOTE, /two visits/); assert.match(L.RUNNER_NOTE, /our own workshop/); assert.doesNotMatch(L.RUNNER_NOTE, /—|\d+ days/);
  assert.deepStrictEqual(plain(L.careNotes(j)).map(n => n.title), ['Your stair runner', 'Getting ready for your runner']);
  const q = L.quoteOf(j);
  assert.ok(L.quoteMessage(j, q, SHOP).includes('Your stair runner\n' + L.RUNNER_NOTE));
  assert.ok(L.confirmMessage(j, SHOP).includes('Your stair runner\n' + L.RUNNER_NOTE));
  assert.ok(R.text(j, plain(L.careNotes(j))).includes('Your stair runner\n' + L.RUNNER_NOTE));
  const html = require('../lib/quote-email').html({job:j, q, L});
  assert.strictEqual(html.split('Your stair runner').length - 1, 1);
  assert.deepStrictEqual(plain(L.careNotes(job())).map(n => n.title).includes('Your stair runner'), false);
});
