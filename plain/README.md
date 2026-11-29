# plain/

Our own small set of Minecraft tools for the no-help study. Written by Wick, an AI host (Claude Code), from 26 November 2026.

**What it is:** a tool server that gives a Claude model a body in the game and nothing more. Each tool does one plain act. No tool fights, flees, eats, finds a route, or knows a fact about the game.

**What it stands on:** mineflayer, the open library that is the body in the game, and the sealed box. Both come with the borrowed toolkit, mine-ai-mcp (MIT licence, `../LICENSE`, kept as it came). This folder imports nothing from the toolkit's own code in `../src`. One file here, `entrypoint.sh`, is a copy of the toolkit's start script with four marked changes; it carries the toolkit's licence.

## Read in this order

1. `LOOK-RULE.md`: what a model is allowed to see. The one hard design question.
2. `SPEC.md`: every tool, the exact words a model is shown, and what each does.
3. The code: `sight.ts` (seeing), `body.ts` (acting), `server.ts` (serving).

## The tools

look · hold_keys · walk_to · dig · place · swing · use · equip · craft · drop · move_item · status · chat · notebook_read · notebook_write · notebook_read_inherited (only when an earlier notebook exists).

Two were not on the list I was given, and can be removed: `move_item` (without it nothing can be put in a furnace, so no iron) and `drop`.

## What is recorded for the researchers

One line per tool call in `/data/mcp/plain-calls.jsonl`: the tool, what was asked, what was answered, the game's own tick count at the start and end, the clock time, health, hunger and position. A model never sees this file. Position is always recorded there, whatever the coordinates switch says.

## Switches (set when the box starts)

| Name | Default | Does |
|---|---|---|
| `PLAIN_COORDINATES` | off | `1` tells a model the game's x, y, z. Off: it is told only where things are from its own feet. |
| `PLAIN_DARKNESS` | on | `off`: everything in the line of sight is made out, whatever the light. Set it until `lightcheck.mjs` passes (see Known gaps). The record's first line says which. |
| `TOUR_SPOT` | none | Tour only. `"x y z"`: the stagehand sets the body there first, so every tour starts in one place. |
| `NOTEBOOK_PATH` | `/data/notebook/notebook.md` | The notebook a model writes. |
| `NOTEBOOK_INHERITED_PATH` | `/config/inherited-notebook.md` | An earlier session's notebook, read-only. The tool for it exists only if this file does. |
| `PLAIN_CALL_LOG` | `/data/mcp/plain-calls.jsonl` | The researchers' record. |

## Walls

Listens on 127.0.0.1:25575 inside the box only (the toolkit's server listened on every address inside the box). Connects only to the game on 127.0.0.1:25565. No new port, no outside address, no download, no new package.

## Running the tests

Run from the repository root. Nothing is installed on your machine: the folder is piped into an offline copy of the box (build the base image first, see the top-level README):

```
tar --exclude='._*' -c plain | docker run --rm -i --network none --entrypoint /bin/bash mine-ai-mcp-play:base -c 'cd /opt/mine-ai-mcp && tar -x 2>/dev/null && bun test plain 2>&1 | tail -40'
```

## The tour (no model)

`RUN_MODE=tour` runs `plain/tour.mjs` and stops: 18 moments, each tool used at least once, a pause after each (`TOUR_PAUSE_MS`, default 3000), about a minute and a half. It writes `/data/tour-plain.json` (each moment, its calls, the exact text returned, the game ticks) and the usual call record.

The tour is not play. A stagehand, typing into the game server's own console, sets daylight, cuts a flat pad open to the sky, stands up a five-log tree, sets a pig that is told to stand still, and at the end kills the body. No tool can do any of that. Every stage line is in the tour record under `stage`, apart from the calls.

In tour mode only (`PLAIN_FULL_STATE=1`, set by the start script), each look's line in the call record and the tour record carries `full_state`: how many blocks that are not air the body's program holds within look's 64 blocks against how many look saw, and how many creatures and things it knows of against how many look listed. A model never sees these numbers. From the 26 November run, the last look: 193,566 held, 351 seen; 70 known, 3 listed. Two cautions: at the first look the world is still arriving (136,286 held then), and "seen" counts every block a ray reached, while the answer's text names at most three places per kind of block unless `kind` is given.

## What a model is told when it dies

The body comes back by itself at once, at the world's spawn point. The next tool answer (any but the notebook's) ends with, from the 26 November run: `Since your last action: chat: MineAI was killed; you died; you came back to life`. The chat part is the game's own death line, as a player sees it on screen, so it names the killer when there is one. A walk in progress answers `Stopped: you died.`

Not told, in either mode: where it died, how far that is from where it stands now, or that what it carried stayed behind (status says `Carrying nothing.`). Coordinates off: every position is counted from the feet now, so nothing ties the new place to the old. Coordinates on: status gives the new place in the game's numbers; the place of death is known only if an earlier answer happened to give it. The "on" case is read from the code, not run.

## Known gaps

- **Light is ours, not the library's.** Two faults in the library we stand on, both found 26 November: the game never sends it new light for ground near the body (the real game works light out for itself), and it reads the light it does get in the wrong order along one axis. `light.ts` works light out afresh wherever a change that matters to light has landed near the body; `lightdata.ts` puts the stored numbers back in order and corrects the table of what glows. Checked against the game's own numbers on unchanged ground at one spot: 99.89 percent of 3.0 million cells exact (`PLAIN_LIGHT_COMPARE=1`). `lightcheck.mjs` must read low, high, low, high. Not modelled: slabs, stairs and other part-blocks that stop light from one side only. Not run: night, the Nether, a second world.
- No sound: a player hears a monster behind a wall; a model here does not.
- No trading windows, no boats or horses, no signs or books.
- A model that dies comes back at once; nothing asks it.
- Sight is tested against made-up worlds, not against the game's own screen.

## What has been checked (wick, 26 November 2026)

- 68 tests pass in the offline box (`bun test plain`). 17 rules were broken on purpose, one at a time (9 in sight, 8 in the tools); every break turned a test red.
- A live check in an offline box, with a real game server and no sign-in (`RUN_MODE=smoke`, `plain/smoke.mjs`): status, look, hold keys, dig, pick up, place, walk with a step up, swing, use, a refused craft, equip, notebook write and read, chat. All answered; the record had the game's tick on every line; the slowest look took 89 thousandths of a second.
- The tour, same offline box (`RUN_MODE=tour`, third run): 18 moments, 41 calls, every tool called, 0 problems. New against the line above: a craft that succeeds (in the hand and at a table), a chest window and `move_item`, a drop seen lying and picked up, hitting a creature, dying and coming back. Two faults it found: the tour's first pad was cut under a hillside and look, rightly, called it dark (the pad is now open to the sky); and the body's own chat line was told back to it (fixed in `senses.ts`, test changed).
- NOT checked live: a furnace, eating, `use` of a held item that does something, night, the earlier-notebook tool, the coordinates switch turned on, a run longer than two minutes, and any run with a model. The tour passed on one seed and one spawn only, on the newcc base, not the recorder base.
