// The tour: NO MODEL. A fixed script that uses every plain tool once, in a sensible order,
// with a pause between moments so each can be filmed. Started by RUN_MODE=tour (plain/entrypoint.sh).
//
// Two kinds of line, kept apart in the record:
//   CALL  a real tool call over MCP, exactly what a model would send. It lands in the call record
//         (/data/mcp/plain-calls.jsonl) with the game's ticks, like any other call.
//   STAGE a stagehand's command typed into the game server's own console (/tmp/minecraft-input).
//         No tool can do this and no model ever could. It sets the scene so the tour is the same
//         on any ground: daylight, a flat pad, a five-log stage tree, a pig that stands still,
//         and the death. Every stage line is written to the tour record.
//
// Positions assume the coordinates switch is OFF. Writes /data/tour-plain.json.
// TOUR_PAUSE_MS (default 3000): the pause after each moment.
// TOUR_SPOT="x y z" (default: wherever the game sets the body, which differs run to run): start here.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const PAUSE = Number(process.env.TOUR_PAUSE_MS ?? 3000);
const BOT = process.env.BOT_NAME ?? "MineAI";
const CONSOLE = "/tmp/minecraft-input";
const CALL_LOG = process.env.PLAIN_CALL_LOG ?? "/data/mcp/plain-calls.jsonl";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const client = new Client({ name: "tour", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:25575/mcp")));
const toolNames = (await client.listTools()).tools.map((t) => t.name);

const record = { tools: toolNames, pause_ms: PAUSE, moments: [], problems: [] };
const used = new Set();
let moment = null;

/** Start a moment: one thing worth a picture. */
function begin(title) {
  moment = { n: record.moments.length + 1, title, stage: [], calls: [] };
  record.moments.push(moment);
  console.log(`\n===== ${moment.n}. ${title}`);
}
const end = () => sleep(PAUSE);

/** STAGE: type one command into the server console, relative to where the body stands. */
async function stage(command, settleMs = 600) {
  moment.stage.push(command);
  console.log(`STAGE ${command}`);
  appendFileSync(CONSOLE, `${command}\n`);
  await sleep(settleMs);
}
const at = (command) => stage(`execute at ${BOT} run ${command}`);

/** CALL: one real tool call. */
async function call(name, args = {}) {
  const wall = Date.now();
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.map((c) => c.text ?? "").join("\n");
  used.add(name);
  moment.calls.push({ name, args, wall, isError: Boolean(result.isError), text });
  if (result.isError) problem(`${name} returned an error`);
  console.log(`CALL ${name} ${JSON.stringify(args)}${result.isError ? " (ERROR)" : ""}\n${text}`);
  return text;
}

function problem(text) {
  record.problems.push(`moment ${moment?.n}: ${text}`);
  console.log(`PROBLEM ${text}`);
}
/** The tour says aloud when a moment did not show what it was meant to. */
function expect(text, pattern, what) {
  if (!pattern.test(text)) problem(`expected ${what}`);
}

const triple = (m, i) => ({ east: Number(m[i]), up: Number(m[i + 1]), south: Number(m[i + 2]) });
/** The cells of one block name that look lists, within two blocks to the side, lowest first. */
function cellsOf(lookText, kind) {
  const line = lookText.split("\n").find((l) => l.startsWith(`${kind} x`)) ?? "";
  return [...line.matchAll(/\((-?\d+), (-?\d+), (-?\d+)\)/g)]
    .map((m) => triple(m, 1))
    .filter((c) => Math.hypot(c.east, c.south) <= 2)
    .sort((a, b) => a.up - b.up);
}
/** The exact point of the first creature or thing whose line starts with this name. */
function pointOf(lookText, name) {
  const m = new RegExp(`^${name}[^(]*\\((-?[\\d.]+), (-?[\\d.]+), (-?[\\d.]+)\\)`, "m").exec(lookText);
  return m ? triple(m, 1) : null;
}
/** The window slot holding an item, among "Your slots". */
function slotOf(windowText, item) {
  const mine = windowText.split("Your slots:")[1] ?? "";
  const m = new RegExp(`slot (\\d+): ${item} x`).exec(mine);
  return m ? Number(m[1]) : null;
}

// ---- the tour ------------------------------------------------------------------------

begin("Status: what the body is told about itself");
// TOUR_SPOT="x y z": the stagehand first sets the body at this place, so every tour starts where the last did.
const SPOT = (process.env.TOUR_SPOT ?? "").trim();
if (SPOT) {
  if (!/^-?\d+(\.\d+)?( -?\d+(\.\d+)?){2}$/.test(SPOT)) {
    console.error(`TOUR_SPOT must be three numbers, "x y z"; got "${SPOT}"`);
    process.exit(2);
  }
  await stage(`tp ${BOT} ${SPOT}`, 5000); // time for the ground there to arrive
}
await call("status");
await end();

begin("Look in the open: the ground as the game made it, before any stage is set");
await call("look", { yaw: 180, pitch: 0 });
await end();

begin("Stage set: daylight, a flat pad, a five-log tree six blocks south");
await stage("time set 1000");
await stage("weather clear");
// Open to the sky: a pad cut under a hillside is a cave, and look reports a cave as dark.
await at("fill ~-6 ~ ~-2 ~6 ~40 ~10 air");
await at("fill ~-6 ~-1 ~-2 ~6 ~-1 ~10 grass_block");
await at("fill ~-1 ~4 ~5 ~1 ~5 ~7 oak_leaves[persistent=true]");
await at("fill ~ ~ ~6 ~ ~4 ~6 oak_log");
await at("kill @e[type=item,distance=..24]"); // seeds and saplings the cut shook loose
await sleep(1000);
expect(await call("look", { yaw: 180, pitch: 0 }), /oak_log x/, "the tree in view");
await end();

begin("Walk to a spot in view: the grass one block short of the tree");
expect(await call("walk_to", { spot: { east: 0, up: 0, south: 5 } }), /^Arrived/, "to arrive");
await end();

begin("Look for one kind of block: every oak log in view");
let logs = cellsOf(await call("look", { yaw: 180, pitch: 0, kind: "oak_log" }), "oak_log");
if (logs.length === 0) problem("no oak_log listed");
await end();

begin("Dig: one log at a time, bare-handed, lowest first");
for (let i = 0; i < 5; i++) {
  // Ask again each time: after a dig the next log up is the lowest one left.
  if (i > 0) logs = cellsOf(await call("look", { yaw: 180, pitch: i < 2 ? -30 : 60, kind: "oak_log" }), "oak_log");
  if (logs.length === 0) break;
  expect(await call("dig", { spot: logs[0] }), /^Dug oak_log/, "a log dug");
}
await end();

begin("Hold a key: forward for 8 ticks, onto the fallen logs, which are picked up by walking over them");
await call("hold_keys", { keys: ["forward"], ticks: 8 });
await sleep(500);
expect(await call("status"), /oak_log x5/, "five logs carried");
await end();

begin("Craft, in the hand: planks, then a crafting table");
expect(await call("craft", { item: "oak_planks", count: 5 }), /^Crafted/, "planks");
expect(await call("craft", { item: "crafting_table" }), /^Crafted/, "a crafting table");
await end();

begin("Equip and place: the crafting table in the hand, then on the grass");
await call("equip", { to: "hand", item: "crafting_table" });
expect(await call("place", { against: { east: 1, up: -1, south: 1 }, face: "top" }), /^Placed/, "the table placed");
await end();

begin("Craft, at the table: sticks, a wooden pickaxe, a chest");
expect(await call("craft", { item: "stick" }), /^Crafted/, "sticks");
expect(await call("craft", { item: "wooden_pickaxe" }), /^Crafted/, "a pickaxe");
expect(await call("craft", { item: "chest" }), /^Crafted/, "a chest");
await end();

begin("Place the chest, then use it: right-click opens its window");
await call("equip", { to: "hand", item: "chest" });
expect(await call("place", { against: { east: -1, up: -1, south: 1 }, face: "top" }), /^Placed/, "the chest placed");
const opened = await call("use", { at: { east: -1, up: 0, south: 1 } });
expect(opened, /^Window:/, "the chest window");
await end();

begin("Move an item: two planks from the body's slots into the chest");
const from = slotOf(opened, "oak_planks");
if (from === null) problem("no planks among the body's slots");
else expect(await call("move_item", { from_slot: from, to_slot: 0, count: 2 }), /slot 0: oak_planks x2/, "two planks in the chest");
await end();

begin("Equip the pickaxe (this also closes the chest)");
await call("equip", { to: "hand", item: "wooden_pickaxe" });
expect(await call("status"), /Holding wooden_pickaxe/, "the pickaxe held");
await end();

begin("Drop one plank to the east, see it lying there, walk over it to pick it up");
await call("look", { yaw: 90, pitch: 0 });
await call("drop", { item: "oak_planks", count: 1 });
await sleep(2500); // the game will not let a dropped item be picked up for 40 ticks
const lying = pointOf(await call("look", { yaw: 90, pitch: -25 }), "item oak_planks");
if (!lying) problem("the dropped plank is not in view");
else await call("walk_to", { spot: lying });
await sleep(500);
expect(await call("status"), /Since your last action:.*picked up oak_planks|oak_planks x/, "the plank picked up");
await end();

begin("Swing: a pig is set two blocks north (it is told to stand still); one hit with the pickaxe");
await at("summon pig ~ ~ ~-2 {NoAI:1b}");
const pig = pointOf(await call("look", { yaw: 0, pitch: -15 }), "pig");
if (!pig) problem("the pig is not in view");
else expect(await call("swing", { at: pig }), /^Hit pig/, "the pig hit");
await end();

begin("Chat");
await call("chat", { text: "hello from the tour" });
await end();

begin("The notebook: write it, read it back");
await call("notebook_write", { text: "Tour note: logs come from trees. The chest is beside the crafting table.\n" });
await call("notebook_read");
if (toolNames.includes("notebook_read_inherited")) await call("notebook_read_inherited");
await end();

begin("Death and return: the stagehand kills the body; the next call says what a model is told");
await stage(`kill ${BOT}`, 4000);
expect(await call("status"), /you died/, "the death told");
await call("look");
await end();

// ---- the record ------------------------------------------------------------------------

// Join each call to its line in the call record, for the game's ticks. This script is the only caller, so the order is the same.
try {
  const lines = readFileSync(CALL_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.seq);
  const mine = record.moments.flatMap((m) => m.calls);
  const tail = lines.slice(-mine.length);
  mine.forEach((c, i) => {
    const l = tail[i];
    if (l && l.tool === c.name) Object.assign(c, { seq: l.seq, tick_start: l.tick_start, tick_end: l.tick_end, ...(l.full_state ? { full_state: l.full_state } : {}) });
    else record.problems.push(`call ${i + 1} (${c.name}) has no matching line in the call record`);
  });
} catch (cause) {
  record.problems.push(`call record not read: ${cause.message}`);
}
const missed = toolNames.filter((t) => !used.has(t));
if (missed.length > 0) record.problems.push(`tools never called: ${missed.join(", ")}`);

writeFileSync("/data/tour-plain.json", JSON.stringify(record, null, 2));
await client.close();
console.log(`\n${record.moments.length} moments, ${record.moments.flatMap((m) => m.calls).length} calls, ${record.problems.length} problems`);
for (const p of record.problems) console.log(`PROBLEM ${p}`);
process.exit(record.problems.length > 0 ? 1 : 0);
