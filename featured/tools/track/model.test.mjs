// node --test featured/tools/track/model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from './model.mjs';

const day = M.toDay;
const sample = readFileSync(new URL('./sample.track', import.meta.url), 'utf8');

test('tokenize: words, quotes, key=value and comments', () => {
  const { tokens, comment } = M.tokenize('step a "Say \\"hi\\" # not a comment" lane=x note="two words" # real comment');
  assert.deepEqual(tokens.map(t => [t.key ?? null, t.value]), [[null, 'step'], [null, 'a'], [null, 'Say "hi" # not a comment'], ['lane', 'x'], ['note', 'two words']]);
  assert.equal(comment, '# real comment');
  assert.equal(M.tokenize('step a "open').error, 'Unclosed quote.');
});

test('dates', () => {
  assert.equal(M.fromDay(day('2026-12-24')), '2026-12-24');
  assert.equal(day('2026-02-30'), null);
  assert.equal(day('2027-01-01') - day('2026-12-31'), 1);
});

test('the sample parses without errors and schedules as expected', () => {
  const doc = M.load(sample);
  assert.deepEqual(doc.diags.filter(d => d.level !== 'info'), []);
  const j = M.toJSON(doc);
  const get = id => j.items.find(i => i.id === id);
  assert.equal(get('auth').start, '2026-12-05');
  assert.equal(get('sync').state, 'blocked');
  assert.equal(get('sync').slipDays, 5);
  assert.equal(get('offline').start, '2026-12-15');            // after ui (ends 12-14) and auth (12-10)
  assert.equal(get('store').start, '2026-12-28');              // after offline (12-26) and perf (12-27)
  assert.equal(get('poc').state, 'dropped');
  assert.equal(get('ga').start, '2027-01-02');
  assert.equal(j.finish, '2027-01-02');
  assert.equal(j.planFinish, '2026-12-30');
});

test('lanes: implicit membership, automatic Main lane, unknown lanes', () => {
  const doc = M.load('step a "A" start=2026-01-01\nlane x "X"\nstep b "B" after=a\nstep c "C" lane=nope after=b');
  assert.equal(doc.byId.get('a').lane, 'main');
  assert.ok(doc.lanes[0].virtual);
  assert.equal(doc.byId.get('b').lane, 'x');
  assert.equal(doc.byId.get('c').lane, 'main');
  assert.ok(doc.diags.some(d => d.level === 'error' && /lane=nope/.test(d.message)));
});

test('scheduling: lag, end, conflicts, loops, milestones', () => {
  const doc = M.load([
    'step a "A" start=2026-03-02 days=3',
    'step b "B" after=a+2 days=2',
    'step c "C" start=2026-03-03 end=2026-03-05 after=a',
    'step d "D" after=e', 'step e "E" after=d',
    'milestone m "M" after=b,c',
  ].join('\n'));
  const n = id => doc.byId.get(id);
  assert.equal(M.fromDay(n('b').s), '2026-03-07');
  assert.equal(n('c').e - n('c').s, 3);
  assert.ok(n('c').deps[0].conflict);
  assert.ok(doc.diags.some(d => /loop/.test(d.message)));
  assert.equal(M.fromDay(n('m').s), '2026-03-09');
});

test('blockers make a step blocked until resolved', () => {
  let doc = M.load('step a "A" start=2026-01-01 status=doing\nblock x "Stuck" on=a since=2026-01-02');
  assert.equal(doc.byId.get('a').state, 'blocked');
  doc = M.load('step a "A" start=2026-01-01 status=doing\nblock x "Stuck" on=a since=2026-01-02 until=2026-01-03');
  assert.equal(doc.byId.get('a').state, 'doing');
});

test('updateEntity rewrites one line and keeps comments and unknown keys', () => {
  const text = '# top\nstep a "A" start=2026-01-01 color=red  # mine\nstep b "B" after=a';
  const out = M.updateEntity(text, 'a', { title: 'Alpha "1"', kv: { status: 'done', start: null, days: 3 } });
  const lines = out.split('\n');
  assert.equal(lines[0], '# top');
  assert.equal(lines[1], 'step a "Alpha \\"1\\"" color=red days=3 status=done  # mine');
  assert.equal(lines[2], 'step b "B" after=a');
  assert.equal(M.parse(out).byId.get('a').title, 'Alpha "1"');
});

test('insertEntity places steps in their lane and lanes at the end', () => {
  const text = 'lane x "X"\nstep a "A" start=2026-01-01\nlane y "Y"\nstep b "B" after=a';
  const r1 = M.insertEntity(text, 'step', { title: 'New step', kv: { lane: 'x', after: 'a', days: 2 } });
  assert.equal(r1.text.split('\n')[2], `step ${r1.id} "New step" lane=x after=a days=2`);
  const r2 = M.insertEntity(r1.text, 'lane', { title: 'Hotfix', kv: { color: 'rose' } });
  assert.equal(r2.id, 'hotfix');
  assert.match(r2.text.trim().split('\n').pop(), /^lane hotfix "Hotfix" color=rose$/);
  assert.equal(M.parse(r2.text).byId.get('b').lane, 'y');
  const r3 = M.insertEntity('step a "A" start=2026-01-01', 'step', { title: 'B', kv: { lane: 'main' } });
  assert.match(r3.text, /^lane main "Main"\nstep a/);
});

test('removeEntity keeps chains and cleans references', () => {
  const text = 'step a "A" start=2026-01-01\nstep b "B" after=a+1\nstep c "C" after=b+2,a\nblock k "K" on=b\nevent e "E" date=2026-01-02 hits=b,c';
  const out = M.removeEntity(text, 'b');
  assert.equal(out, 'step a "A" start=2026-01-01\nstep c "C" after=a+3\nevent e "E" date=2026-01-02 hits=c');
  const lanes = 'lane x "X"\nstep a "A" start=2026-01-01\nlane y "Y"\nstep b "B" after=a';
  assert.equal(M.removeEntity(lanes, 'x'), 'lane y "Y"\nstep b "B"');
});

test('shiftNode records the plan once and moves followers by themselves', () => {
  const text = 'step a "A" start=2026-01-01 days=3\nstep b "B" after=a days=2';
  const once = M.shiftNode(text, 'a', 2);
  assert.equal(once.split('\n')[0], 'step a "A" start=2026-01-03 days=3 plan=2026-01-01..2026-01-03');
  const twice = M.shiftNode(once, 'a', 1);
  assert.match(twice, /start=2026-01-04 days=3 plan=2026-01-01\.\.2026-01-03/);
  const doc = M.load(twice);
  assert.equal(M.fromDay(doc.byId.get('b').s), '2026-01-07');
  assert.equal(doc.byId.get('a').slip, 3);
  const derived = M.shiftNode(text, 'b', 1);
  assert.equal(derived.split('\n')[1], 'step b "B" after=a+1 days=2 plan=2026-01-04..2026-01-05');
  assert.equal(M.fromDay(M.load(derived).byId.get('b').s), '2026-01-05');
});

test('resizeStep and baselines', () => {
  const text = 'step a "A" start=2026-01-01 end=2026-01-03\nmilestone m "M" after=a';
  const r = M.resizeStep(text, 'a', 5);
  assert.equal(r.split('\n')[0], 'step a "A" start=2026-01-01 days=5 plan=2026-01-01..2026-01-03');
  const b = M.setBaseline(text);
  assert.match(b, /milestone m "M" after=a plan=2026-01-04/);
  assert.equal(M.clearBaseline(b), text);
});

test('newId avoids clashes and handles non-Latin titles', () => {
  const doc = M.parse('step sync "Sync"\nstep s1 "x"');
  assert.equal(M.newId(doc, 'step', 'Sync'), 'sync-1');
  assert.equal(M.newId(doc, 'step', '数据同步'), 's2');
  assert.equal(M.newId(doc, 'step', 'New step'), 's2');
});

test('renameProject and setToday', () => {
  assert.equal(M.renameProject('project "A"\nstep a "A"', 'B "x"'), 'project "B \\"x\\""\nstep a "A"');
  assert.equal(M.setToday('project "A"\nstep a "A"', day('2026-05-05')), 'project "A"\ntoday 2026-05-05\nstep a "A"');
  assert.equal(M.setToday('project "A"\ntoday 2026-05-05\nstep a "A"', null), 'project "A"\nstep a "A"');
});

test('diffLines and extractTrack', () => {
  const d = M.diffLines('a\nb\nc', 'a\nB\nc\nd');
  assert.deepEqual(d.map(x => x.type + x.text), ['samea', 'addB', 'delb', 'samec', 'addd']);
  assert.equal(M.extractTrack('Here:\n```track\nstep a "A"\n```\nDone.'), 'step a "A"\n');
  assert.equal(M.extractTrack('no code'), null);
});

test('garbage in, no throw', () => {
  const doc = M.load('step\nfoo bar\nstep "x"\nstep a "A" start=nope days=-1 progress=200 pri=P9 status=wat\nevent e "E"\nblock b "B"');
  assert.ok(doc.diags.length >= 7);
  assert.equal(doc.nodes.length, 1);
});
