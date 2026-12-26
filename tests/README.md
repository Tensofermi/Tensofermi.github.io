# Tests

Unit tests, browser smoke tests, the piano's tuning tests and live AI tests.

## 1. Unit tests (Node, no browser, no key)

```sh
node --test featured/werewolf/werewolf.test.mjs js/llm/llm.test.mjs featured/piano/piano.test.mjs featured/tools/track/model.test.mjs
```

- `featured/tools/track/model.test.mjs`: the .track format: steps, statuses, notes, arrows and chains, the automatic layout, and the text edits behind every button and drag (only the needed lines change, chains are kept on delete).

- `js/llm/llm.test.mjs`: the shared model client: SSE parsing for both wire formats, tool calls, reasoning, usage, error mapping and retries, model lists.
- `featured/piano/piano.test.mjs`: the 88-key layout, equal-temperament frequencies, the choice of recording for each key, and the pitch estimator on synthetic piano tones.
- `featured/werewolf/werewolf.test.mjs`: the rules engine (boards, witch, hunter, run-offs, replayable saves, private events), 90 bot-only games, Chinese speech reading and reply parsing, prompts that leak nothing, and the runner with mocked models.

## 2. Smoke test (browser, no key)

```sh
python tests/e2e/smoke.py                 # against a local server on the repo root
python tests/e2e/smoke.py --base https://tensofermi.github.io
```

Loads every page linked from `featured.html` plus the four top pages in light, dark and phone layouts. A page fails on any script error, failed request or sideways scrolling. With `E2E_DUMP_TEXT=1` it also writes all small print to `$E2E_OUT/small-text.md` (default `/tmp/site-e2e`) for proofreading.

## 3. Grand Piano (browser, no key)

```sh
python tests/e2e/piano.py [--only tuning,pitch,play]
E2E_WRITE_TUNING=1 python tests/e2e/piano.py --only tuning   # re-measure and rewrite samples/tuning.json
```

| Test | What it checks |
|---|---|
| `tuning` | Each of the 30 recordings is measured again and must match `featured/piano/samples/tuning.json` within 0.5 cent. |
| `pitch` | All 88 keys rendered through the page's own resampling and measured: within ±5 cents of equal temperament, C2–C7 within ±2, median within 0.5, A4 at 440 Hz. |
| `play` | Clicking a key sounds it and moves it, dragging plays a glissando, the computer keyboard and Space pedal work, the views switch, the waterfall draws, no errors on desktop or phone. |

## 4. Project Tracker (browser, no key)

```sh
python tests/e2e/track.py [--only render,panel,drag,connect,keys,arrows,source,projects,layout]
```

| Test | What it checks |
|---|---|
| `render` | The sample draws every step, arrow and label; statuses, the legend and the overview; the first view shows the whole map; zoom. |
| `panel` | Status, title and note fields change one step's lines; arrows added and removed from the panel; next step; delete keeps the chain; undo; reload. |
| `drag` | A drag writes the places of all steps, so nothing jumps; a second drag changes one line; tidy up and undo; a click is not a drag; panning. |
| `connect` | Dragging a step's dot to another step draws an arrow; to an empty spot it adds the next step there. |
| `keys` | Double-click adds a step; Tab, number keys 1–5 for the status, Delete, Ctrl+Z, Ctrl+Shift+Z, Escape, ? for the guide. |
| `arrows` | Select an arrow by its label or its line; label, reverse, delete. |
| `source` | Typing in the source draws at once; problems are listed and lead to their line; caret and selection follow each other. |
| `projects` | New, rename, download, switch, kept after reload, delete; the guide (top right) and the agent guide, from the bar, the source pane and the overview. |
| `layout` | Dark and phone: no sideways scrolling, one-row toolbar, a readable zoom (the phone opens on the work in progress), the source editor. |

## 5. Live AI tests (browser, real DeepSeek key)

```sh
DEEPSEEK_API_KEY=sk-... python tests/e2e/live_ai.py [--base URL] [--only connect,tools,chat,mulit,slate,archive,werewolf_human,werewolf]
```

| Test | What it checks |
|---|---|
| `connect` | First visit opens the (Chinese) connect dialog; the model list loads; a test message is answered; the key ends up in `sessionStorage` only. |
| `tools` | Every browser tool runs with sample arguments; the network tools reach their public APIs. |
| `chat` | Send and stream, regenerate into a second branch, a calculator tool call whose result reaches the answer, ATIF export, reload, Open in Slate. |
| `mulit` | Evidence pooling (private material, three calls), Router (non-matching specialists skipped), Writer and reviewer; run exported as ATIF. |
| `slate` | The DeepSeek reference model with the token-level rebuild (local count must match API usage), a saved connection, and an agent turn with a tool. |
| `archive` | Opens the sample and the ATIF files that Chat and Mulit exported in the same run. |
| `werewolf_human` | You play seat 1 against the model: speech and vote turns arrive and are recorded. |
| `werewolf` | A whole 9-seat all-AI game: finishes, every speech is Chinese, replies parse, notes are revealed, exports carry no key. |

The key is read from the environment and put into each test page's `sessionStorage` by an init script. It is never written to a file, a save, an export or a screenshot, and the tests fail if it shows up in any export or in `localStorage`. All live runs made while building these tests (three full werewolf games plus repeated runs of every other group) cost ¥0.51 in total on `deepseek-flash`; a 9-seat game alone is about 50 calls, 120k input and 40k output tokens.

## Requirements

```sh
pip install playwright && python -m playwright install chromium
```

On a machine without Chromium's system libraries, point `E2E_LD_LIBRARY_PATH` at them and pass extra flags in `E2E_CHROMIUM_ARGS` (for example `--disable-gpu --use-angle=swiftshader`).
