#!/usr/bin/env node
// Project Tracker command line: check a .track file, or print its resolved schedule as JSON.
//   node cli.mjs check plan.track [--today 2026-12-24]   summary + problems; exit code 1 on errors
//   node cli.mjs json  plan.track [--today 2026-12-24]   the resolved plan (dates, slips, blockers)
//   node cli.mjs spec                                    the format description (FORMAT.md)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { load, toJSON, toDay, fromDay } from './model.mjs';

const [cmd, file, ...rest] = process.argv.slice(2);
const todayArg = rest[rest.indexOf('--today') + 1];
const today = rest.includes('--today') ? toDay(todayArg) : undefined;

if (cmd === 'spec') {
  process.stdout.write(readFileSync(fileURLToPath(new URL('./FORMAT.md', import.meta.url)), 'utf8'));
  process.exit(0);
}
if (!['check', 'json'].includes(cmd) || !file) {
  console.error('usage: node cli.mjs check|json <file.track> [--today YYYY-MM-DD]\n       node cli.mjs spec');
  process.exit(2);
}
const text = file === '-' ? readFileSync(0, 'utf8') : readFileSync(file, 'utf8');
const doc = load(text, { today });
if (cmd === 'json') {
  process.stdout.write(JSON.stringify(toJSON(doc), null, 2) + '\n');
  process.exit(doc.diags.some(d => d.level === 'error') ? 1 : 0);
}
const S = doc.summary;
const c = S.counts;
console.log(`${doc.project.name || '(untitled)'} · today ${fromDay(doc.T)}`);
console.log(`steps ${S.steps}: ${c.done} done, ${c.doing} doing, ${c.blocked} blocked, ${c.todo} to do, ${c.dropped} dropped`);
if (S.finish != null) console.log(`finish ${fromDay(S.finish)}` + (S.hasPlan && S.planFinish != null && S.planFinish !== S.finish ? ` (plan ${fromDay(S.planFinish)}, ${S.finish > S.planFinish ? '+' : ''}${S.finish - S.planFinish} days)` : ''));
for (const b of S.openBlocks) console.log(`blocked: ${b.on} by ${b.id} "${b.title}"` + (b.since != null ? ` since ${fromDay(b.since)}` : ''));
for (const n of S.overdue) console.log(`overdue: ${n.id} "${n.title}" was due ${fromDay(n.kind === 'milestone' ? n.s : n.e - 1)}`);
for (const n of S.slipped) console.log(`slipped: ${n.id} +${n.slip} days`);
for (const d of doc.diags) console.log(`${file}:${d.line + 1}: ${d.level}: ${d.message}`);
process.exit(doc.diags.some(d => d.level === 'error') ? 1 : 0);
