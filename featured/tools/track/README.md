# Project Tracker

A project plan as one plain-text file (`.track`), drawn as branching lanes on a timeline and as a board.
Every edit made on the page (dragging a bar, a field, a button, the Agent tab) is a one-line change to that
text, so the text stays the single source of truth that people, scripts and LLM agents can all edit.

- `FORMAT.md`: the format, plus the rules agents follow. The Agent tab sends it as the system prompt.
- `model.mjs`: parse, schedule, edit, diff. No DOM: used by the page, `cli.mjs` and `model.test.mjs`.
- `cli.mjs`: `node cli.mjs check plan.track`, `node cli.mjs json plan.track`, `node cli.mjs spec`.
- `timeline.mjs`: the SVG timeline. `app.mjs`: everything else on the page.
- `sample.track`: the project shown on a first visit.

Projects live in the browser's localStorage. "Open a file on this computer (live)" (Chrome, Edge) links a local
file: edits on the page are written to it, and changes made to it by an editor or an agent show up within a
second. `?src=<url>` opens a plan from a URL (for example a raw file in a repository) on each visit.
