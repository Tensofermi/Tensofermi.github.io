# AI Werewolf

A Werewolf table, played in Chinese, whose other players are language models from any provider, local rule-based bots, or a mix. Static files only; open `featured/werewolf/` from any HTTP server.

```sh
python -m http.server 8000          # from the repository root
node --test featured/werewolf/werewolf.test.mjs js/llm/llm.test.mjs
```

## Files

| File | Role |
|---|---|
| `engine.mjs` | Rules as a deterministic state machine. A game is `{seed, size, humanSeat, humanRole}` plus a journal of accepted actions, so saves replay exactly. Events are structured and carry their audience (`all`, a list of seats, or `end`). |
| `narrate.mjs` | Event → Chinese text, shared by the record and the prompts. |
| `personas.mjs` | Twelve original table personas with Chinese names (name, manner, avatar colour). |
| `bot.mjs` | Local players. They read claims, reported checks, accusations and votes from the record (Chinese speech such as 我是预言家 / 验了3号是金水 / 查杀, and plain English claims), keep a suspicion score with its reason, and build every sentence from that. |
| `agent.mjs` | Model players. Builds a Chinese prompt from what one seat may see, asks for labelled lines (`NOTES:`, `SPEECH:`, `TARGET:`, `POTION:`), parses leniently (markdown, JSON, Chinese labels and names, 3号, 弃票, `<think>` blocks), and repairs once. |
| `runner.mjs` | Asks each seat's player for its action; simultaneous phases run in parallel, speeches stream; records notes, reasoning, usage and fallbacks. A transport error pauses the game instead of silently switching to a bot. |
| `app.mjs`, `index.html`, `styles.css` | The page, on `/css/lab.css`. |

Model connections come from the site-wide module `/js/llm/` (providers, a streaming client for the OpenAI and Anthropic wire formats, saved connections and the connect dialog), shared with Trajectory Lab.

## Keys and saves

Keys live in `sessionStorage` unless the user ticks “remember on this device”. Game saves (`werewolf.save.v3`) and exports store connection ids and model names, never keys.
