# Project Tracker

A project as a map of steps and arrows, in one plain-text file (`.track`). Each step has a status (to do,
doing, blocked, done, dropped) and an optional note; arrows say what comes after what, so a step with two
arrows out is a branch. Every change made on the page (dragging a step, drawing an arrow, a field, a
button) is a change of a line or two in that text, so the text stays the single source of truth that
people, scripts and LLM agents can all edit.

- `GUIDE.md`: how to use the page (Chinese), shown by the 使用说明 button at the top right.
- `AGENT-GUIDE.md`: for agents and scripts: the format, how it is parsed, worked edits, the rules, the checker and the `model.mjs` API. Also `node cli.mjs spec`, and the second tab of the help window.
- `model.mjs`: parse, lay out and edit the text. No DOM: used by the page, `cli.mjs` and `model.test.mjs`.
- `cli.mjs`: `node cli.mjs check plan.track`, `node cli.mjs json plan.track`, `node cli.mjs spec`.
- `app.mjs`: the page. `sample.track`: the project shown on a first visit.

Projects live in the browser's localStorage. "Open a file on this computer (live)" (Chrome, Edge) links a local
file: edits on the page are written to it, and changes made to it by an editor or an agent show up within a
second or two.
