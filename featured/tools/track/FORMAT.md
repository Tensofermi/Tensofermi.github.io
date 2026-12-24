# The .track format

A project plan is one plain-text file. Each line is one item, and the page draws exactly what the file says.
Every change made on the page is written back into the file as a one-line edit. That makes the file the
single source of truth: a person, a script or an LLM agent can change the plan by editing text, and the
picture follows.

```
project "Atlas 1.0 launch"
today 2026-12-24                      # optional: pin "today"; leave it out to use the real date

lane core "Core API" color=blue
step spec "API spec" start=2026-12-01 days=4 status=done owner=Lin
step sync "Sync engine" after=spec days=14 status=doing progress=60 pri=P1 plan=2026-12-05..2026-12-12
block ci "CI minutes used up" on=sync since=2026-12-21

lane sso "SSO for Northwind" color=amber
step saml "SAML login" after=spec+2 days=6 pri=P0

lane release "Release" color=green
milestone ga "1.0 launch" after=sync,saml

event northwind "Northwind needs SSO" date=2026-12-16 kind=request hits=sso,sync note="SSO jumps to P0"
```

## Lines

`<keyword> <id> "<title>" key=value key="value with spaces" …  # comment`

- One item per line. Blank lines and `#` comments are kept as they are.
- `id`: letters, digits, `-`, `_`, `.` (any script). Unique across the whole file. Other lines refer to items by id.
- Dates are `YYYY-MM-DD`. Durations are calendar days. A step occupies its start day through its end day.
- Unknown keys and unknown lines are kept and reported, never deleted.

| Keyword | Meaning | Keys |
|---|---|---|
| `project "Name"` | Title of the plan | |
| `today YYYY-MM-DD` | Pins today's date (for reviews and examples) | |
| `lane` (or `branch`) | A track of work, drawn as one row, like a branch | `color` (blue teal violet amber rose green cyan orange slate, or `#hex`), `state` (active parked done dropped), `note` |
| `step` (or `task`) | A piece of work with a start and a length | `lane`, `start`, `days` or `end`, `after`, `status`, `pri`, `progress`, `owner`, `plan`, `note` |
| `milestone` | A point in time, usually reached when other items finish | `lane`, `date` or `after`, `status` (todo done dropped), `pri`, `owner`, `plan`, `note` |
| `block` | Something that stops a step (卡点) | `on` (the step's id, required), `since`, `until` (set it when resolved), `owner`, `note` |
| `event` | Something that happened and changed the plan (突发事件) | `date` (required), `kind` (incident request change external note), `hits` (ids of steps, milestones or lanes it affected), `note` |

## Scheduling

- `after=a,b` makes a step start the day after the later of `a` and `b` ends. `after=a+2` adds two days of waiting, and `after=a-1` lets it overlap by a day.
- If `start=` is given, it wins. When it is earlier than an `after=` item finishes, the page shows a red dependency conflict.
- With no `start` and no `after`, a step goes to the earliest date in the plan (with a note).
- Length is `days=N`, or `end=YYYY-MM-DD`. If both are given, `end` wins. The default is 1 day.
- A step with no `lane=` belongs to the lane declared above it. If no lane is declared, it goes to an automatic `Main` lane.
- Prefer `after=` + `days=` over fixed dates: then a delay in one step moves everything that waits for it.

## Status

- `status`: todo (default), doing, blocked, done, dropped. `progress=0–100` is for doing steps.
- A step with an open `block` (no `until=`) shows as blocked until it is done or the blocker is resolved.
- A step in a lane with `state=dropped` is shown as dropped (an abandoned plan B stays visible, greyed out).
- `pri`: P0 (most urgent) to P3. Change it when priorities swap, and say why in an `event`.

## Plan versus actual

`plan=start..end` (for a milestone, `plan=date`) is the baseline: what was promised. The page draws it as a
thin line under the bar and shows the slip in days. When the page moves or stretches an item, it writes the
old dates into `plan=` the first time, so a delay is never silently forgotten. "Set baseline" writes every
item's current dates as its plan.

## Rules for agents editing this file

1. Edit lines in place. Keep ids, line order, comments and formatting, and touch only the lines the change needs.
   New items need new ids: lanes, steps, milestones, blockers and events share one set of ids, so a blocker and an event can't both be called `privacy`.
2. A delay: if the item has no `plan=`, first add `plan=` with its current dates. Then change `days=`/`start=`/`end=`. Let `after=` carry the rest; do not re-date items that follow.
3. A disruption (an incident, a customer request, a priority swap or an outside change): add an `event` line with `date=`, `kind=`, and `hits=` listing what it affected. Then make the changes it caused.
4. Something stuck: add `block <id> "<what>" on=<step> since=<date>`. When it is solved, add `until=<date>`; don't delete the line.
5. New side work, or a plan B: add a `lane`, plus steps whose `after=` points at the item they branch from. Abandoned work: set `status=dropped` (or `state=dropped` on the lane). Don't delete it.
6. Finished: `status=done`. If it finished on a different day than planned, set its real `end=`.
7. Never invent dates the user didn't give. Use `after=` or ask.
8. Check the result: `node cli.mjs check plan.track` lists errors and warnings with line numbers. `node cli.mjs json plan.track` prints the resolved schedule (dates, slips, blockers).
