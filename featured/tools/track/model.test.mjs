// node --test featured/tools/track/model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from './model.mjs';

const sample = readFileSync(new URL('./sample.track', import.meta.url), 'utf8');
const lines = t => t.split('\n');
// Lines in b that are not in a, and lines in a that are not in b.
const diff = (a, b) => ({ added: lines(b).filter(l => !lines(a).includes(l)), removed: lines(a).filter(l => !lines(b).includes(l)) });

test('the sample parses cleanly', () => {
  const d = M.parse(sample);
  assert.deepEqual(d.errors, []);
  assert.equal(d.title, 'Mobile app 1.0');
  assert.equal(d.nodes.length, 9);
  assert.equal(d.edges.length, 10);
  assert.equal(d.byId.get('push').status, 'blocked');
  assert.deepEqual(d.byId.get('api').note, ['Login is done; sync is in progress.']);
  assert.deepEqual(d.byId.get('app').prev.sort(), ['api', 'design']);
  assert.equal(d.edges.find(e => e.from === 'push').label, 'needed for review');
});

test('step lines: status, places, aliases and odd titles', () => {
  const d = M.parse('a: Ship it [doing] @120,-40\nb: Fix [urgent] bug\nc: 写文档 [进行中]\nd: Rename A -> B\ne: plain');
  assert.deepEqual([d.byId.get('a').status, d.byId.get('a').x, d.byId.get('a').y], ['doing', 120, -40]);
  assert.equal(d.byId.get('b').title, 'Fix [urgent] bug');
  assert.equal(d.byId.get('c').status, 'doing');
  assert.equal(d.byId.get('d').title, 'Rename A -> B');
  assert.equal(d.byId.get('e').status, 'todo');
  assert.equal(d.edges.length, 0);
});

test('arrows: chains, labels, unknown ids and problems', () => {
  const d = M.parse('a: A\nb: B\na -> b -> c: last\nx y -> b\na -> a\na -> b');
  assert.deepEqual(d.edges.map(e => [e.from, e.to, e.label]), [['a', 'b', ''], ['b', 'c', 'last']]);
  assert.ok(d.byId.get('c').implicit);
  const msgs = d.errors.map(e => [e.line, !!e.warn]);
  assert.deepEqual(msgs, [[3, false], [4, false], [5, true], [2, true]]);
});

test('layout: columns by the arrows, a branch below its start, places kept', () => {
  const pos = M.layout(M.parse(sample));
  assert.deepEqual(pos.get('brief'), { x: 0, y: 0 });
  assert.equal(pos.get('design').x, M.GAP_X);
  assert.equal(pos.get('app').x, 2 * M.GAP_X);
  assert.equal(pos.get('launch').x, 5 * M.GAP_X);
  const cols = new Map();
  for (const [, p] of pos) { const k = p.x + ',' + p.y; assert.ok(!cols.has(k), 'two steps in one place'); cols.set(k, 1); }
  const mixed = M.layout(M.parse(`a: A @0,0\nb: B @0,${M.GAP_Y}\nc: C\nd: D\na -> c\nb -> c`));
  assert.deepEqual(mixed.get('c'), { x: M.GAP_X, y: 0 });
  assert.deepEqual(mixed.get('d'), { x: 0, y: 2 * M.GAP_Y });
  M.layout(M.parse('a: A\nb: B\na -> b\nb -> a'));     // a loop does not hang
});

test('updateNode changes one step and its note only', () => {
  const t = M.updateNode(sample, 'push', { status: 'done', note: 'Approved on Dec 26.' });
  assert.deepEqual(diff(sample, t), {
    added: ['push: Push notifications [done]', '  Approved on Dec 26.'],
    removed: ['push: Push notifications [blocked]', '  Waiting for the Apple developer account to be approved.'],
  });
  const u = M.updateNode(sample, 'beta', { title: 'Beta with 50 users' });
  assert.deepEqual(diff(sample, u), { added: ['beta: Beta with 50 users [todo]'], removed: ['beta: Beta with 20 users [todo]'] });
  const v = M.updateNode('a: A\na -> b', 'b', { status: 'doing' });
  assert.equal(M.parse(v).byId.get('b').implicit, false);
  assert.equal(M.parse(v).errors.length, 0);
});

test('addNode and addEdge append in the right places', () => {
  const { text, id } = M.addNode(sample, { title: 'QA pass', after: 'app' });
  assert.equal(id, 'qa-pass');
  const d = M.parse(text);
  assert.ok(d.byId.get('qa-pass').line < d.edges[0].line, 'steps stay above the arrows');
  assert.deepEqual(d.byId.get('qa-pass').prev, ['app']);
  assert.deepEqual(diff(sample, text).added, ['qa-pass: QA pass [todo]', 'app -> qa-pass']);
  assert.equal(M.newId(text, 'QA pass'), 'qa-pass1');
  assert.equal(M.newId(text, '上线'), 's1');
  const empty = M.addNode('', { title: 'First' });
  assert.equal(empty.text, 'first: First [todo]');
  const titled = M.addEdge(M.addNode(M.addNode('# P', { id: 'a', title: 'A' }).text, { id: 'b', title: 'B' }).text, 'a', 'b');
  assert.equal(titled, '# P\n\na: A [todo]\nb: B [todo]\n\na -> b\n');
  assert.throws(() => M.addNode(sample, { id: 'brief' }), /taken/);
  assert.throws(() => M.addEdge(sample, 'brief', 'brief'), /itself/);
  assert.equal(M.addEdge(sample, 'brief', 'design'), sample);
});

test('removeEdge splits a chain only when it has to', () => {
  const t = M.removeEdge(sample, 'design', 'app');
  assert.deepEqual(diff(sample, t), { added: ['brief -> design'], removed: ['brief -> design -> app'] });
  const u = M.setEdgeLabel(sample, 'beta', 'store', 'two weeks');
  assert.ok(lines(u).includes('app -> beta') && lines(u).includes('beta -> store: two weeks') && lines(u).includes('store -> launch'));
  assert.equal(M.parse(u).edges.length, 10);
  assert.equal(M.setEdgeLabel(sample, 'push', 'store', 'needed for review'), sample);
});

test('removeNode keeps the chain and removes its note', () => {
  const t = M.removeNode(sample, 'beta');
  const d = M.parse(t);
  assert.equal(d.byId.has('beta'), false);
  assert.ok(d.edges.some(e => e.from === 'app' && e.to === 'store'));
  assert.equal(d.errors.length, 0);
  const u = M.removeNode(sample, 'push');
  assert.ok(!u.includes('Apple developer'));
  assert.ok(M.parse(u).edges.some(e => e.from === 'app' && e.to === 'store'));
  const v = M.removeNode(sample, 'push', { reconnect: false });
  assert.equal(M.parse(v).edges.length, 8);
});

test('positions: set, clear, and the title', () => {
  const t = M.setPositions(sample, new Map([['brief', { x: 10, y: 20 }], ['api', { x: 260, y: 120 }]]));
  assert.deepEqual(diff(sample, t).added, ['brief: Product brief [done] @10,20', 'api: Backend API [doing] @260,120']);
  assert.equal(M.parse(t).byId.get('api').note.length, 1);
  assert.equal(M.clearPositions(t), sample);
  assert.equal(M.setTitle(sample, 'App 1.0').split('\n')[0], '# App 1.0');
  assert.equal(M.setTitle('a: A', 'P'), '# P\n\na: A');
});

test('summary and JSON', () => {
  const d = M.parse(sample);
  assert.deepEqual(M.summary(d), { count: { todo: 3, doing: 2, blocked: 1, done: 2, dropped: 1 }, total: 9, live: 8, pct: 25 });
  const j = M.toJSON(d);
  assert.equal(j.format, 'project-track/2');
  assert.deepEqual(j.steps.find(s => s.id === 'app').next.sort(), ['beta', 'push']);
});
