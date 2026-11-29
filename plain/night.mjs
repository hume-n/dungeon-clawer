// The night check: NO MODEL. Open ground under the sky at noon, dusk and full night, then at night with one torch.
// Run with RUN_MODE=tour TOUR_FILE=night.mjs (TOUR_SPOT honoured). STAGE lines are a stagehand at the server console.
//
// Why: the darkness floor (5) was read from caves. At full night the game puts open ground at light 4, below the floor,
// so look reports it as too dark. Does a person see moonlit ground? The film of this run, beside the record, answers it.
//
// The stagehand stops the sun where it is set (so the light holds still for the film), cuts a pad of grass open to the
// sky, and stands four single blocks on it in a row to the south, so there is something to tell apart:
//   4 south iron ore, 6 south stone, 8 south coal ore, 10 south oak log. The torch, when it comes, is 6 south and 3 east.
// Each time of day gets two looks: level, and down at the ground.
// Writes /data/night-plain.json: each look's text and, from the call record, every block it saw with its light
// [name, place as told, light the rule used, blocks from the eye, torch (block) light, sky light by day].
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BOT = process.env.BOT_NAME ?? "MineAI";
const CALL_LOG = process.env.PLAIN_CALL_LOG ?? "/data/mcp/plain-calls.jsonl";
const WAIT = Number(process.env.NIGHT_WAIT_MS ?? 4000); // held still this long before and after each look, for the film
const SPOT = (process.env.TOUR_SPOT ?? "").trim();
const ROW = [[4, "iron_ore"], [6, "stone"], [8, "coal_ore"], [10, "oak_log"]];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = new Client({ name: "night", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:25575/mcp")));

const steps = [];
async function stage(command, settle = 500) {
  console.log(`STAGE ${command}`);
  steps.push({ stage: command });
  appendFileSync("/tmp/minecraft-input", `${command}\n`);
  await sleep(settle);
}
const at = (command, settle) => stage(`execute at ${BOT} run ${command}`, settle);
async function look(label, args) {
  await sleep(WAIT);
  const result = await client.callTool({ name: "look", arguments: args });
  const text = result.content.map((c) => c.text ?? "").join("\n");
  steps.push({ label, name: "look", args, text });
  console.log(`CALL ${label}: look ${JSON.stringify(args)}\n${text}`);
  await sleep(WAIT);
}
async function both(when) {
  await look(`${when}, level`, { yaw: 180, pitch: 0 });
  await look(`${when}, down at the ground`, { yaw: 180, pitch: -25 });
}

if (SPOT) {
  if (!/^-?\d+(\.\d+)?( -?\d+(\.\d+)?){2}$/.test(SPOT)) {
    console.error(`TOUR_SPOT must be three numbers, "x y z"; got "${SPOT}"`);
    process.exit(2);
  }
  await stage(`tp ${BOT} ${SPOT}`, 5000);
}
await stage("gamerule doDaylightCycle false");
await stage("weather clear");
await stage("time set 6000");
// A pad of grass open to the sky, as in the tour, and the row of four blocks.
await at("fill ~-8 ~ ~-3 ~8 ~40 ~14 air", 1500);
await at("fill ~-8 ~-1 ~-3 ~8 ~-1 ~14 grass_block", 1500);
for (const [z, name] of ROW) await at(`setblock ~ ~ ~${z} ${name}`);
await at("kill @e[type=item,distance=..30]");

await both("1 noon");
await stage("time set 12500", 3000);
await both("2 dusk (12500)");
await stage("time set 13500", 3000);
await both("3 just after dark (13500)");
await stage("time set 18000", 3000);
await both("4 full night (18000)");
await at("setblock ~3 ~ ~6 torch", 2000);
await both("5 full night, one torch 6 south and 3 east");

// Each look's blocks and their light, from the call record (tour mode writes them there).
const lines = readFileSync(CALL_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.tool === "look");
const looks = steps.filter((s) => s.name === "look");
looks.forEach((s, i) => {
  const l = lines[lines.length - looks.length + i];
  s.tick = l?.tick_start;
  s.wall = l?.wall_start;
  s.lights = l?.full_state?.lights ?? [];
});
writeFileSync("/data/night-plain.json", JSON.stringify({ row: ROW.map(([south, name]) => ({ south, name })), torch: { south: 6, east: 3 }, steps }, null, 2));
await client.close();

console.log("\nRESULT");
for (const s of looks) {
  const dark = /Too dark to make out: (\d+)%/.exec(s.text)?.[1] ?? "0";
  const row = ROW.map(([z, name]) => {
    const hit = s.lights.find((b) => b[0] === name && new RegExp(`^\\(0, 0, ${z}\\)$`).test(b[1]));
    return `${name}@${z}:${hit ? hit[2] : "not named"}`;
  });
  const grass = s.lights.filter((b) => b[0] === "grass_block");
  const grassLights = [...new Set(grass.map((b) => b[2]))].sort((a, b) => a - b);
  console.log(`${s.label} (tick ${s.tick}): too dark ${dark}%; saw ${s.lights.length}; ${row.join(" ")}; grass blocks ${grass.length} at light ${JSON.stringify(grassLights)}`);
}
process.exit(0);
