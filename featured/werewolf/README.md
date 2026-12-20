# Night Council · AI Werewolf

Lumine has invited friends to a game of Werewolf. You take one seat and AI plays the rest. GitHub Pages serves the page as static files from the site repository; the Games card on Featured is only a link, and the game loads once you enter this directory. Any static HTTP server works for a preview. Run the example commands from the repository root.

```sh
python -m http.server 8000
node --test featured/werewolf/*.test.mjs
```

Then open `http://localhost:8000/featured/werewolf/`. You can **take a seat** yourself or start **all-AI spectating**, and switch at any time between the mystery view and the all-cards view.

- **Local play** uses rule-based strategy bots; nothing leaves the browser.
- **Model play** uses any Chat Completions-compatible endpoint. It has one-click presets for DeepSeek, OpenAI, SiliconFlow, OpenRouter and a local Ollama, and the default model is `deepseek-chat`. It retries `429` and 5xx errors with exponential back-off, and it tolerates `<think>` blocks and text wrapped around the JSON. Every seat also gets a public ledger of votes and role claims (`boardLedger`) and keeps a private tactical note (`note`) between turns.
- **Keys:** the API key is kept only in the current tab's `sessionStorage` by default. It survives a reload and is destroyed when the tab closes; untick the option to keep it in page memory only. It is never written into the long-term save, and a saved model game can switch to local play at any time.

## How a game runs

- **Tables:**
  - 6 players: 2 wolves, 2 villagers, a seer and a witch.
  - 9 players: 3 wolves, 3 villagers, a seer, a witch and a hunter.
  - 12 players: 4 wolves, 5 villagers, a seer, a witch and a hunter.
- **Characters:**
  - Each public character card fixes one friend's voice, appetite for risk and reasoning habit.
  - The 6- and 9-player tables draw the seats they need from 11 friends; at 12 everyone sits down. Seats and roles are shuffled independently.
  - Default portraits are fan illustrations that allow reposting or use with credit, and each card links to the artist's original post.
  - The player can choose Lumine or a generic portrait, or upload a portrait for any character. Uploads are stored only in the current browser.
- **Night:**
  - The wolves talk once, each living wolf at most once, then vote on a kill together; ties go to the lowest seat number.
  - Then the seer checks a seat and the witch decides on her potions.
- **Potions:** the witch has one antidote and one poison per game and uses at most one per night. She may save herself on the first night. The antidote cancels the wolves' kill; the poison eliminates. A poisoned hunter cannot shoot.
- **Day speeches:**
  - There is no sheriff. Each day the host draws clockwise or anticlockwise, and speeches go around the table, skipping eliminated seats.
  - If someone died in the night, the lowest of those seats is the anchor, and the first speaker is the first living player next to it in that direction. After a peaceful night the first speaker is drawn at random from the living.
  - The host announces the start and the order at dawn.
- **Voting:**
  - All living seats vote in the first banishment round.
  - Candidates tied for the top each speak once in the day's original order, and the living off-stage seats then revote among them.
  - A second tie, or no off-stage voters, means nobody is banished.
  - Saves from earlier versions keep the speaking and voting rules they started with.
- **Last words:** a banished player gives last words before the hunter's ability resolves. Seats lost at night or to the hunter's shot get no last words. Deaths resolve in a fixed order, and the replay reveals every role and night action.
- **Winning:** the winner is decided after last words and ability chains are resolved. The good side wins when every wolf is gone. The wolves win when the living wolves equal or outnumber the living good players.
- **Reading pace:**
  - By default you advance one entry at a time. Dawn, speeches, votes, banishments and the ending each take one visible event or group.
  - Auto-play times each entry by its length; fast mode skips the reading pauses.
  - A reload keeps your reading position.

## Where to change things

| Change | Files and conventions |
| --- | --- |
| Roles, night order, resolution, winning | `roles.mjs` holds the configuration and descriptions. `rules.mjs` creates games, advances phases, lists legal actions and accepts submissions. A new role also needs an action type, authoritative validation, a visibility branch and a page control. Protect the resolution order of new and existing abilities with rule tests. |
| Who can know what | `observe` in `visibility.mjs` is the only channel that feeds both the model input and the human's live view. When you change what is shown, check each role in turn. The visibility of the wolf chat, checks and the wolves' target all lives here. |
| Character cards, portraits, prompts, speech length | `characters.mjs` defines the public characters and fallback icons. `portraits.mjs` stores the default portrait paths and artist credits. The AI system prompt, action schema and private memory are in `ai.mjs`. When you limit speech length, change the rule validation and the input control together. |
| Request format and service | `model.mjs` turns messages and the output limit into a model request. An adapter provides two async methods, `generate(messages, {signal, maxTokens})` and `test({signal})`, and can be swapped for one that calls your own proxy. |
| Concurrency, budget, recovery | `DEFAULT_LIMITS` in `scheduler.mjs` controls the per-game call count, concurrency, input length, output length and repair attempts. When you adjust history truncation, observation summaries or private judgements, check `ai.mjs` as well. The scheduler builds each request through `observe`, and the engine still validates every model proposal. |
| Save, restore, pause | `save.mjs` holds the save version and the writable fields. `app.mjs` wires the rules, scheduler, interface and save together. When the save shape changes, update the load validation and version handling with it. |
| Submission and playback | `view.mjs` receives only the human-visible view. `playback.mjs` builds the reading queue from visible events, and `app.mjs` handles manual advance, auto-play and saving. Whispers and private observations are kept apart from the public log. |

At the end of the game, the observation panel shows the latest model messages actually sent to each seat. The same record is available in developer mode once you explicitly switch it on. Local seats never send requests to an external model. The replay shows the call count and the tokens the service reported; the cost is left out unless pricing is configured.
