#!/usr/bin/env node
// Project Tracker command line: check a .track file, or print it as JSON.
//   node cli.mjs check plan.track    summary and problems; exit code 1 on errors
//   node cli.mjs json  plan.track    steps and arrows as JSON
//   node cli.mjs spec                the format description (FORMAT.md)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse, summary, toJSON } from './model.mjs';

const [cmd, file] = process.argv.slice(2);
if (cmd === 'spec') {
  process.stdout.write(readFileSync(fileURLToPath(new URL('./FORMAT.md', import.meta.url)), 'utf8'));
  process.exit(0);
}
if (!['check', 'json'].includes(cmd) || !file) {
  console.error('usage: node cli.mjs check|json <file.track>   (use - for stdin)\n       node cli.mjs spec');
  process.exit(2);
}
const doc = parse(readFileSync(file === '-' ? 0 : file, 'utf8'));
const bad = doc.errors.some(e => !e.warn);
if (cmd === 'json') {
  process.stdout.write(JSON.stringify(toJSON(doc), null, 2) + '\n');
  process.exit(bad ? 1 : 0);
}
const { count, live, pct } = summary(doc);
console.log(`${doc.title || '(untitled)'}: ${doc.nodes.length} steps, ${doc.edges.length} arrows`);
console.log(`${count.done} of ${live} done (${pct}%), ${count.doing} doing, ${count.blocked} blocked, ${count.todo} to do, ${count.dropped} dropped`);
for (const n of doc.nodes) if (n.status === 'doing' || n.status === 'blocked') console.log(`${n.status}: ${n.id} "${n.title}"${n.note.length ? ' (' + n.note.join(' ') + ')' : ''}`);
for (const e of doc.errors) console.log(`${file}:${e.line + 1}: ${e.warn ? 'warning' : 'error'}: ${e.msg}`);
process.exit(bad ? 1 : 0);
