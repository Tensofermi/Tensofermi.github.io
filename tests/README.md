# Tests

Three layers, from fastest to most real.

## 1. Unit tests (Node, no browser, no key)

```sh
node --test featured/werewolf/werewolf.test.mjs js/llm/llm.test.mjs
```

- `js/llm/llm.test.mjs`: the shared model client: SSE parsing for both wire formats, tool calls, reasoning, usage, error mapping and retries, model lists.
- `featured/werewolf/werewolf.test.mjs`: the rules engine (boards, witch, hunter, run-offs, replayable saves, private events), 90 bot-only games, Chinese speech reading and reply parsing, prompts that leak nothing, and the runner with mocked models.

## 2. Smoke test (browser, no key)

```sh
python tests/e2e/smoke.py                 # against a local server on the repo root
python tests/e2e/smoke.py --base https://tensofermi.github.io
```

Loads every page linked from `featured.html` plus the four top pages in light, dark and phone layouts. A page fails on any script error, failed request or sideways scrolling. With `E2E_DUMP_TEXT=1` it also writes all small print to `$E2E_OUT/small-text.md` (default `/tmp/site-e2e`) for proofreading.

## 3. Live AI tests (browser, real DeepSeek key)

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
