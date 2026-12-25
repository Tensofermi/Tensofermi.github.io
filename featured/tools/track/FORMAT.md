# The .track format

A project map in plain text: steps, arrows between them, and where each step stands. The page at
`featured/tools/track/` draws it; every change made on the page is a change to this text. One line is one
thing, so a person or an agent can change a map by editing a few lines.

```track
# Mobile app 1.0

brief: Product brief [done]
api: Backend API [doing]
  Login is done; sync is in progress.
push: Push notifications [blocked] @500,100
  Waiting for the Apple developer account.

brief -> api -> push
api -> beta: after QA
```

## Lines

| Line | Meaning |
|---|---|
| `# Name` | The project's name (the first `#` line). |
| `id: Title [status]` | A step. The id is one word; the title is any text. |
| `  indented text` | A note on the step above it. Several indented lines make a longer note. |
| `a -> b` | An arrow: b comes after a. `a -> b -> c` is two arrows on one line. |
| `a -> b: label` | An arrow with a short label. |
| `// text` | A comment. Blank lines are ignored. |

## Status

| Status | Meaning |
|---|---|
| `todo` | Not started (also when there is no `[...]`). |
| `doing` | In progress: this is where the project is now. |
| `blocked` | Stuck. Say what it waits for in the note. |
| `done` | Finished. |
| `dropped` | Given up: a plan B that was not taken, or work that is no longer needed. It stays on the map. |

The Chinese words 待办, 进行中, 卡住, 完成 and 放弃 are read too; the page writes the English ones.

## Places

`@x,y` at the end of a step line is where the page draws it (in pixels, x to the right, y down). It is
added when someone drags a step. Steps without one are placed automatically: in columns from left to
right by the arrows, or, when the other steps have places, to the right of the step before them.
"Tidy up" on the page removes all places.

## Rules for agents

1. Change only the lines you need, and keep every other line exactly as it is, including comments,
   notes and `@x,y` places.
2. Ids are unique. A new step gets a short new id made of letters, digits and `-` (for example `qa` or
   `store-2`); never reuse an id for something else.
3. To record progress, change the `[status]` of the step. To say why something is stuck or changed,
   write or update its indented note.
4. When plans change, prefer marking the old step `[dropped]` and adding the new path over deleting
   history. Delete a step only when it was a mistake; then also delete its arrows and connect what came
   before it to what came after it.
5. A branch is two or more arrows out of one step. Work that has to wait for two things gets an arrow
   from each.
6. Leave out `@x,y` on new steps; the page places them.
7. Check the result with `node cli.mjs check plan.track` (exit code 1 means there are errors).
