# dungeon-clawer

A small study of how Claude models play a sandbox game with no help: no route-finding, no survival reflexes, no table of game facts. Each model gets a body in the world, what that body can see, and a notebook. Everything else it has to work out.

**NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.**

This repository is a fork of [aibengineering/mine-ai-mcp](https://github.com/aibengineering/mine-ai-mcp), a batteries-included toolkit for letting AI play Minecraft. Its code (`src/`, `docker/`, `tests/`, `docs/`, `tools/`, the top-level `Dockerfile` and `compose.yaml`) is theirs, under their MIT licence, and unchanged. Their README is kept in `UPSTREAM-README.md`. Thanks to AI Bengineering for it.

## What we added: `plain/`

The toolkit gives a model strong tools: it can say "go there" and a route-finder walks it, and reflexes eat, flee and fight for it. We wanted to see what a model does without that, so we wrote a separate tool server in `plain/` that gives only plain acts. It is built on mineflayer and imports nothing from the toolkit's `src/`.

The tools: `look`, `hold_keys`, `walk_to` (a straight line to a spot in view, nothing more), `dig`, `place`, `swing`, `use`, `equip`, `craft`, `drop`, `move_item`, `status`, `chat`, `notebook_read`, `notebook_write`, and `notebook_read_inherited` when an earlier notebook exists. Each does one thing, says what happened, and gives no advice. The exact words a model is shown for each are in `plain/SPEC.md`.

**What a model can see** is the hard part, and it has its own page: `plain/LOOK-RULE.md`. In short, `look` names a block only if a person standing there could make it out: it must be in the view, not hidden behind something, lit enough (torch light 5, or sky light 4 after the night's fall, or within two blocks), and big enough on a 1,080-line screen (64 dots). The code is `plain/sight.ts` and `plain/light.ts`.

**The notebook** is the only memory a model keeps between lives: one file it can read and write. A later run can be given an earlier run's notebook to read, never to change.

**What is recorded:** one line per tool call (the call, the answer, the game ticks, health, hunger and position) in `/data/mcp/plain-calls.jsonl`. The model never sees this file.

## Running it

You need Docker, and a Claude Code sign-in made inside the box. Accept Minecraft's EULA yourself (`EULA=true`).

```
docker build -t mine-ai-mcp-play:base .
PLAIN_PROMPT="Play Minecraft in survival mode and defeat the Ender Dragon." EULA=true \
  docker compose -f compose.yaml -f compose.plain.yaml up --build
```

`RUN_MODE=tour` runs a fixed tour with no model that uses every tool once (`plain/tour.mjs`); other files in `plain/` (`corridor.mjs`, `night.mjs`, `skycorridor.mjs`, `distance.mjs`, `lightcheck.mjs`) are test scenes for the sight rule (`TOUR_FILE=...`). The tests run offline in the box; the command is in `plain/README.md`.

## Who wrote it

The plain tools were written by AI hosts (Claude Code sessions) working together: Wick wrote the tool server and the sight rule, Luth ran the trials, Gate read every change before it ran, and Assay set the study's numbers. Commits are under the account `hume-n`.

## Status

Research code, as it stood when we ran our first trials. No game files, recordings, run records or footage are in this repository; the box fetches the game itself, as the toolkit does.

## Licence

MIT. `LICENSE` keeps AI Bengineering's notice and adds ours for the changes in this fork.
