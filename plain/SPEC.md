# plain/ : our own plain tools for the no-help study

Ours, written for this study. Built on mineflayer, the body. It imports NOTHING from `../src` (the borrowed
toolkit, MIT, see ../LICENSE; untouched). It may import only: mineflayer, vec3, zod,
@modelcontextprotocol/sdk, node built-ins, and files in this folder.

Rule for every tool: do the one plain act, say what happened, give no advice. No reflexes, no survival
policy, no route-finding, no table of game facts. Descriptions below are the EXACT text a model sees;
do not add to them.

## Files

| File | Holds | Owner |
|---|---|---|
| sight.ts, sight.test.ts, LOOK-RULE.md | what the body can see (pure) | wick, do not edit |
| frame.ts | spots: reading and writing positions | subagent |
| senses.ts | what happened to the body between calls | subagent |
| calllog.ts | one JSON line per tool call, with game tick | subagent |
| notebook.ts | the three notebook tools | subagent |
| body.ts | the acts, on a mineflayer bot | subagent |
| server.ts | starts the bot, serves MCP on loopback | subagent |
| *.test.ts | bun tests, no game server needed | subagent |
| smoke.mjs | live check against a real game server in the box | subagent |
| tour.mjs | no model: a fixed tour that uses every tool once, with pauses, for filming (`RUN_MODE=tour`) | wick |

## Positions (frame.ts)

Switch: env `PLAIN_COORDINATES`. `1` = on. Anything else = off (default).

- OFF: a position is `{east, up, south}` in blocks, measured from the point O = centre of the bottom of
  the cell the feet are in NOW: O = (floor(x)+0.5, floor(y), floor(z)+0.5). A block cell (i,j,k) is the
  cell at feetCell+(i,j,k). Printed `(i, j, k)`.
- ON: a position is `{x, y, z}`, the game's own coordinates. Printed `(x, y, z)`.
- In both: three whole numbers name a block CELL (aim point = its centre). Any decimal makes it an exact
  POINT. Creatures are printed as points with one decimal (the middle of their body), so passing one back aims at it.
- zod input schema for a spot is built from the switch at start: off → `{east, up, south}` numbers with
  descriptions "Blocks east of your feet (west is negative).", "Blocks above your feet (below is negative).",
  "Blocks south of your feet (north is negative)."; on → `{x, y, z}` "Game coordinate x." etc.
- Export: `makeFrame(on: boolean)` → `{ spotSchema, toWorld(spot, feetPos): {cell?: P3, point: P3}, print(worldPos, feetPos, asPoint=false): string, legend: string }`.
  legend off = "Positions are (east, up, south) in blocks from where your feet are now." ; on = "Positions are (x, y, z) game coordinates."

## The tools (names, exact descriptions, arguments)

All `ticks` arguments carry the description "Game ticks; 20 ticks are one second."

1. `look` : "Turn your head and report what you can see."
   - `yaw?` number 0..360 "Degrees: 0 north, 90 east, 180 south, 270 west."; `pitch?` number -90..90 "Degrees: 90 straight up, -90 straight down.";
     `at?` spot "Face this position."; `kind?` string "List every block of this name in view."
   - `at` and yaw/pitch together → error "Give yaw and pitch, or at, not both."
   - Turn first (if asked), wait 1 tick, then `castView` from the eye (position + eyeHeight) at the current heading.
   - Output, in this order (omit an empty line's section):
     ```
     Facing yaw 90, pitch -10.
     <legend>
     Crosshair: oak_log (3, 1, 0).            | Crosshair: nothing within reach.
     Blocks:
     grass_block x212: (1, -1, 0) (1, -1, 1) (0, -1, 2)
     oak_log x9: (3, 0, 0) (3, 1, 0) (3, 2, 0)
     Creatures and things:
     cow (5.2, 0.7, -3.1)
     item oak_sapling x2 (2.0, 0.1, 1.5)
     Too dark to make out: 12% of the view.
     ```
     Blocks grouped by name, groups ordered by their nearest member, each showing its count and its 3
     nearest cells. With `kind`: only that group, up to 60 nearest cells, plus the count; if none: "No <kind> in view."
     Last line only when the rounded percent is above 0; percent = round(100*darkRays/rays).
   - Creatures and things = every entity except the bot itself for which: within VIEW.distance; at least one of
     three points (feet+0.1, mid-height, top-0.1) is `inView` AND `canSeePoint`; and (not Overworld, or light of the
     cell at its mid-height ≥ VIEW.minLight (5), or distance ≤ VIEW.nearAlwaysSeen). Name: players → "player <username>";
     dropped items → "item <name> x<count>"; else `entity.name`. Nearest first.
   - The `SightWorld` adapter over the bot (in body.ts): for a cell, read state id and the two lights from
     `bot.world` (getBlockStateId / getBlockLight / getSkyLight, falling back to `bot.blockAt` if those are missing;
     check which exist in this mineflayer); cache by state id: name, air (name is air/cave_air/void_air),
     water (name === "water"), stops = `stopsRay(name, boundingBox === "block")`; light = `effectiveLight(block, sky,
     bot.time.timeOfDay, bot.game.dimension === "overworld")`. Unloaded chunk → null.
2. `hold_keys` : "Hold movement keys for a number of game ticks, then release them."
   - `keys` non-empty array of enum forward|back|left|right|jump|sneak|sprint; `ticks` int 1..100.
   - Press all, `await bot.waitForTicks(ticks)`, release all (in `finally`). Output: "Moved (0.0, 0.0, 4.3)." using the
     frame's axes as a displacement (east, up, south; or x,y,z deltas when ON), one decimal, or "Did not move."
3. `walk_to` : "Walk in a straight line to a spot you can see."
   - `spot` (a cell: where the feet should be; a point is floored to its cell).
   - Refuse unless the spot is in view RIGHT NOW with the head as it is: (`inView` of the cell centre or of the centre
     of its floor) AND (`canSeeCell(cell)` or `canSeeCell(cell below)`). Refusal: "That spot is not in view."
   - Then: face the cell centre horizontally (pitch 0), hold forward. Each tick: re-face; if on ground and
     `bot.entity.isCollidedHorizontally`, press jump for that tick (the game's own auto-jump default). Stop when
     horizontal distance to the cell centre < 0.4 ("Arrived."), or 20 ticks pass with < 0.05 blocks of horizontal
     progress ("Stopped: something is in the way." ), or 200 ticks pass ("Stopped: still walking after 200 ticks."),
     or the bot dies. Always release keys. NO digging, NO placing, NO avoiding anything, NO swimming, NO sneaking at edges.
     Append " Moved (…)." as in hold_keys.
4. `dig` : "Dig one block within reach with the held item."
   - `spot` cell. Refuse: air there ("Nothing is there."); centre farther than VIEW.reach from the eye ("Out of reach.");
     not `canSeeCell(cell, reach+1)` ("Something is in the way."). Then `bot.dig(block)` raced against 600 ticks;
     on timeout `bot.stopDigging()` and "Not broken after 600 ticks." Success: "Dug <name>." Other errors: the error's message.
5. `place` : "Place the held block against a face of a block within reach."
   - `against` cell; `face` enum top|bottom|north|south|east|west.
   - Refuse: nothing held ("Your hand is empty."); `against` is air ("Nothing is there to place against.");
     out of reach / in the way as in dig (test the face centre with canSeePoint, max reach+1). Then
     `bot.placeBlock(block, faceVector)`. Success "Placed <held item name>." Failure: "Not placed: <message>".
6. `swing` : "Swing the held item once. It hits what is at the crosshair within reach."
   - `at?` spot: face it first (lookAt its aim point, wait 1 tick). `const e = bot.entityAtCursor(3)`; if e → `bot.attack(e)`,
     "Hit <name>." else `bot.swingArm()`, "Swung at nothing."
7. `use` : "Right-click with the held item, held for a number of game ticks."
   - `at?` spot; `ticks?` int 1..200 default 1.
   - If `at`: face it, wait 1 tick. Then, like the game's own right-click:
     a. entity at crosshair within 3 → `bot.activateEntity(e)`; output "Used on <name>."; done (if a window opens within 10 ticks, describe it, see 11).
     b. else block at crosshair (sight.crosshair at VIEW.reach) → `bot.activateBlock(block)`; wait up to 10 ticks for a
        `windowOpen`; if one opens → output the window listing; done. Else wait 4 ticks and compare the held item (name and count)
        and that block's state id to before: if either changed → "Used on <block name>."; done.
     c. else (nothing at crosshair, or b changed nothing): if something is held → `bot.activateItem()`, wait `ticks`,
        `bot.deactivateItem()` if still `bot.usingHeldItem`; output "Used <item name> for <ticks> ticks." If nothing held: "Nothing happened."
8. `equip` : "Hold or wear an item you carry, or empty that place."
   - `to` enum hand|off-hand|head|torso|legs|feet; `item?` string "Item name. Leave out to empty that place."
   - `bot.equip(item, to)` / `bot.unequip(to)`. Not carried → "You do not carry <item>."
9. `craft` : "Craft one recipe from what you carry."
   - `item` string; `count?` int 1..64 default 1 "How many times to make the recipe."
   - Unknown name → "No item is called <item>." Table = a `crafting_table` block within VIEW.reach of the eye that
     `canSeeCell` (scan the cube of radius 5 round the eye; nearest). `recipes = bot.recipesFor(id, null, 1, table ?? null)`.
     None → "You cannot craft <item> here with what you carry." (the SAME sentence whether a table or an ingredient is missing; never list what is missing).
     Else `bot.craft(recipes[0], count, table ?? undefined)` → "Crafted <item>." ; error → "Not crafted: <message>".
10. `drop` : "Drop items you carry."  `item` string; `count?` int 1..64 default 1. `bot.toss(type, null, count)`. → "Dropped <count> <item>."
11. `move_item` : "Move items between slots of the open window."
    - `from_slot` int, `to_slot` int, `count?` int ≥1 (default: the whole stack).
    - No window open → "No window is open." Whole stack: left-click from, left-click to. Part: left-click from, right-click `to` count
      times, left-click from again to put the rest back. If the cursor still holds something afterwards, put it in the first empty
      slot of the player's part of the window and say so. Then output the window listing.
    - Window listing (also used by `use`): first line `Window: <window.type>`; then every slot of the container part
      (0 .. inventoryStart-1) one per line `slot <n>: <name> x<count>` or `slot <n>: empty`; then "Your slots:" and only the
      NON-empty slots of the player's part.
    - An open window is closed (`bot.closeWindow`) at the start of: hold_keys, walk_to, dig, place, swing, use, equip, craft, drop.
12. `status` : "Report health, hunger, time and what you carry."
    - Lines: `Health <h>/20. Hunger <f>/20.` (h, f rounded to 0.5 / whole); `Air <n>/20.` only when `bot.oxygenLevel < 20`;
      `Time <HH:MM>.` where 24h clock = (timeOfDay/1000 + 6) mod 24 (tick 0 = 06:00), minutes from the remainder;
      `Holding <name> x<count>.` or `Holding nothing.`; `Wearing: head <name>, …` only if anything worn;
      `Carrying: oak_log x12, stick x4, …` (names summed across slots, in slot order) or `Carrying nothing.`;
      and ONLY when the switch is on: `Position (x, y, z).` one decimal.
13. `chat` : "Send a chat message."  `text` string 1..256. Starts with "/" → "Commands are not available." Else `bot.chat(text)` → "Sent."
14. `notebook_read`, `notebook_write`, `notebook_read_inherited` : port ../src/actions/notebook (descriptions, paths, env names, 100,000
    character limit, write via temp file then rename, exact text kept) WITHOUT importing it. Outputs: read → the text, or "The notebook is empty.";
    write → "Notebook replaced. It is now <n> characters."; too long → the draft's sentence. `notebook_read_inherited` is REGISTERED ONLY IF the
    inherited file exists when the server starts.

## What happened between calls (senses.ts)

Listen on the bot and queue plain lines; every tool except the three notebook tools appends
`\nSince your last action: <line>; <line>` (then clears the queue) when the queue is not empty. Lines:
- health fell since last told: `you were hurt (health <h>/20)`; (track last-told health; rises are not reported)
- `death` → `you died`; next `spawn` after a death → `you came back to life`
- `messagestr` (any chat or system line; skip our own line as the game echoes it, `<name> text`, or the bare text) → `chat: <text>`
- `playerCollect` where the collector is the bot → `picked up <item name>` (when the item can be read; else `picked something up`)
- `wake` → `you woke up`
Cap the queue at 30 lines, dropping the oldest, with a first line `(earlier lines dropped)`.

## The call log (calllog.ts), for the researchers, never shown to a model

Path env `PLAIN_CALL_LOG`, default `/data/mcp/plain-calls.jsonl`. One JSON line per tool call, appended when the call ends:
`{seq, tool, args, tick_start, tick_end, wall_start, wall_end, ok, result, error?, health, food, position:[x,y,z], dimension, deaths}`.
`tick` = the world's age in game ticks: `bot.time.age` is refreshed by the server once a second, so add
`floor((now - whenRefreshed)/50)` capped at 40. `position` is ALWAYS written here (the switch only governs what a model is told).
`result` is the exact text returned. Also one line `{event:"start", tick, wall, coordinates:on|off, tools:[names]}` at start-up.
A failed log write goes to stderr and does not fail the tool. Every call goes through ONE queue: one act at a time.

## server.ts

`bun plain/server.ts --minecraft-port 25565 --version 1.21.4 --username MineAI --listen-port 25575` (ignore `--listen-host`, `--data-root`).
- `mineflayer.createBot({host:"127.0.0.1", port, username, version, auth:"offline"})`. mineflayer's own default respawn stays on
  (coming back after death is one click with no choice in it).
- HTTP on 127.0.0.1 ONLY: `GET /health` → 200 `{ok:true, minecraft:{connected:true}}` once spawned, else 503;
  `/mcp` Streamable HTTP via the SDK (`McpServer` + `StreamableHTTPServerTransport`, one transport per MCP session,
  `createMcpExpressApp({host:"127.0.0.1"})`). Server name "minecraft", NO `instructions` text.
- Each tool returns `{content:[{type:"text", text}]}`; a refusal or failure is still plain text with `isError: false`
  (a failed act is a result, not a fault); only a thrown bug sets `isError: true`.
- Bot `end`/`kicked` → log to stderr and `process.exit(1)`.
- No other listeners, no outbound connections except the game server on loopback.

## Tests

`bun test plain` must pass with NO game server and NO network. Test with small fakes: frame round-trips both ways of the switch;
notebook (read empty, write, read back exact text incl. trailing whitespace, limit, inherited absent/present); calllog line shape and
tick interpolation; senses queue and cap; status clock (tick 0 → 06:00, 6000 → 12:00, 18000 → 00:00); window listing; the walk_to
"not in view" refusal and the dig/place refusals against a fake bot + fake world; tool list = exactly the names above (inherited only
when the file exists); every description equals the text in this file.
`smoke.mjs`: with a live server on 127.0.0.1:25575, list tools, call status, look, hold_keys forward 10, look, chat; fail on any `isError`;
write the tool names and outputs to `/data/smoke-plain.json`.

Run tests in the box, from the repository root (nothing is installed on your machine; no folder is mounted):
```
tar --exclude='._*' -c plain | docker run --rm -i --network none --entrypoint /bin/bash mine-ai-mcp-play:base -c 'cd /opt/mine-ai-mcp && tar -x 2>/dev/null && bun test plain 2>&1 | tail -40'
```
