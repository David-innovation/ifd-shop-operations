'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs');
const S = require('../lib/walkin-stairs'), L = require('../lib/rules').load(fs.readFileSync('app/ifd-shop-operations.html', 'utf8'));
const plain = x => JSON.parse(JSON.stringify(x));
const choice = {k:'c', title:'Test carpet', unit:'m', w:4, variantId:'v'};

function walkin(rods, width = '69'){
  const s = S.blank(); s.count = 13; s.width.value = '90'; s.run.value = '45'; s.coverage = 'runner'; s.finish = 'taping'; s.runnerWidth.value = width; if (rods) s.rods = rods;
  return {type:'Fitting', walkin:true, rooms:{stairs:{name:'Stairs', status:'unverified', want:'c', spec:{floor:'carpet', underlay:true, gripper:true}, ...S.room(s, 'Stairs')}}, brief:{choices:[choice]}};
}
function measured(runner){
  return {type:'Fitting', rooms:{hsl:{name:'Hall, stairs and landing', status:'verified', want:'c', spec:{floor:'carpet', underlay:true, gripper:true},
    hsl:{hall:{on:true, len:3, wid:1}, landing:{on:false}, stairs:Object.assign({on:true, n:13, wid:0.9, tread:25, riser:20, winders:0, wdepth:0}, runner || {})}}}, brief:{choices:[choice]}};
}

test('a classic runner is 69 cm at most, as the rods are 70 cm', () => {
  assert.throws(() => S.room(Object.assign(S.blank(), {count:13, width:{unit:'cm', value:'90', inches:''}, run:{unit:'cm', value:'45', inches:''}, coverage:'runner', runnerWidth:{unit:'cm', value:'70', inches:''}}), 'Stairs'), /69 cm/);
  assert.doesNotThrow(() => walkin(null, '69'));
  assert.equal(L.RUNNER_MAX, 0.69);
});

test('walk-in runner with gold rods: £17.99 a rod and £5 a stair to fit, the fitting paid to the fitter', () => {
  const j = walkin({colour:'Gold', n:'13'});
  assert.deepEqual(plain(L.stairRods(j)), [{name:'Stairs', colour:'Gold', n:13}]);
  const keys = L.quoteRows(j).map(r => r.key); assert.ok(keys.includes('stairRods') && keys.includes('rodFit'));
  const c = L.catalogue(j, {}, {c:{ppm:20}}, {});
  assert.equal(c.stairRods.amount, 233.87); assert.equal(c.rodFit.amount, 65);
  assert.equal(L.isFitting('Stair rod fitting'), true); assert.equal(L.isFitting('Stair rods'), false);
  assert.deepEqual(plain(L.stairRods(walkin({colour:'', n:''}))), []);
});

test('estimator stairs can be a runner with taping, rods, and the hall still fitted as carpet', () => {
  const j = measured({runner:true, runnerWid:0.69, finish:'whipping', rods:{colour:'Black', n:13}});
  const r = j.rooms.hsl;
  assert.equal(L.isRunnerRoom(r), true); assert.equal(L.runnerOnly(r), false);
  assert.equal(L.runnerEdge(j, 'whipping'), L.round2(2 * L.stairRun(r.hsl.stairs))); assert.equal(L.runnerEdge(j, 'taping'), 0);
  const keys = L.quoteRows(j).map(x => x.key);
  for (const k of ['runnerWhip', 'runnerTemplate', 'runnerFit', 'stairRods', 'rodFit', 'fitting']) assert.ok(keys.includes(k), k);
  const c = L.catalogue(j, {}, {c:{ppm:20}}, {});
  assert.ok(c.runnerWhip.amount > 0); assert.equal(c.stairRods.amount, 233.87); assert.equal(c.rodFit.amount, 65); assert.ok(c.fitting.amount > 0);
  assert.ok(L.hslArea(r.hsl) < L.hslArea(measured().rooms.hsl.hsl));
  const notes = plain(L.careNotes(j)).map(n => n.title); assert.ok(notes.includes('Getting ready for your runner'));
  const plainStairs = measured(); assert.equal(L.isRunnerRoom(plainStairs.rooms.hsl), false); assert.deepEqual(plain(L.careNotes(plainStairs)), []);
});

test('measure booking offers a stair runner and the painting note is the chosen wording', () => {
  assert.equal(L.BRIEF_ALSO[0], 'Stair runner');
  assert.match(L.RUNNER_PAINT_NOTE, /paint or varnish/); assert.match(L.RUNNER_PAINT_NOTE, /fully dry before your fitter comes to template/); assert.doesNotMatch(L.RUNNER_PAINT_NOTE, /—/);
});
