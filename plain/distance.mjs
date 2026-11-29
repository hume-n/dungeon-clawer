// The distance check: NO MODEL. How far off can iron ore, coal ore and plain stone be told apart, face on and in a flat floor?
// Run with RUN_MODE=tour TOUR_FILE=distance.mjs (TOUR_SPOT honoured). STAGE lines are a stagehand at the server console.
//
// Why: look's second pass names a block face only if it is big enough on a screen (VIEW.minFaceDots). That number (64) was
// read from this run's film by Assay on 27 November 2026. This run, filmed, is the picture: the same three blocks at 8, 16, 24, 32, 40, 48, 56 and 62
// blocks from the body (62, not 64: look sees nothing past 64), at noon under an open sky, on a floor of smooth stone
// (so nothing else looks like ore).
//
// The body faces south. Each distance has one group, each on a bearing of its own so that no group stands in front of
// another (degrees east of south: 0, 19, -17, -27, 30, 37, -35, -42, nearest first).
//   STANDING, at the distance D:        iron ore, coal ore, stone, side by side from west to east, one block high.
//   IN THE FLOOR, 3 blocks nearer:      iron ore, coal ore, stone, side by side from west to east, level with the floor.
// Two looks: level, and tipped 10 degrees down. The record gives each block's exact distance from the eye.
// Writes /data/distance-plain.json.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BOT = process.env.BOT_NAME ?? "MineAI";
const CALL_LOG = process.env.PLAIN_CALL_LOG ?? "/data/mcp/plain-calls.jsonl";
const WAIT = Number(process.env.DISTANCE_WAIT_MS ?? 4000); // held still this long before and after each look, for the film
const SPOT = (process.env.TOUR_SPOT ?? "").trim();
const GROUPS = [[8, 0], [16, 19], [24, -17], [32, -27], [40, 30], [48, 37], [56, -35], [62, -42]]; // [distance, degrees east of south]
const KINDS = ["iron_ore", "coal_ore", "stone"];
const place = (distance, bearing) => ({
  east: Math.round(distance * Math.sin((bearing * Math.PI) / 180)),
  south: Math.round(distance * Math.cos((bearing * Math.PI) / 180)),
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = new Client({ name: "distance", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:25575/mcp")));

const steps = [];
async function stage(command, settle = 300) {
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
  console.log(`CALL ${label}: look ${JSON.stringify(args)}\n${text.slice(0, 400)}`);
  await sleep(WAIT);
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
// The pad, cut in slices (the game fills at most 32,768 blocks at once): 89 wide, 68 long, open to the sky.
for (let z = -2; z <= 65; z += 8) await at(`fill ~-48 ~ ~${z} ~40 ~40 ~${Math.min(65, z + 7)} air`, 900);
for (let z = -2; z <= 65; z += 24) await at(`fill ~-48 ~-1 ~${z} ~40 ~-1 ~${Math.min(65, z + 23)} smooth_stone`, 600);
const built = [];
for (const [distance, bearing] of GROUPS) {
  const s = place(distance, bearing);
  const f = place(distance - 3, bearing);
  for (let k = 0; k < 3; k++) {
    await at(`setblock ~${s.east - 1 + k} ~ ~${s.south} ${KINDS[k]}`, 150);
    await at(`setblock ~${f.east - 1 + k} ~-1 ~${f.south} ${KINDS[k]}`, 150);
    built.push({ group: distance, set: "standing", name: KINDS[k], east: s.east - 1 + k, up: 0, south: s.south });
    built.push({ group: distance, set: "floor", name: KINDS[k], east: f.east - 1 + k, up: -1, south: f.south });
  }
}
await at("kill @e[type=item,distance=..90]", 3000);

await look("1 level", { yaw: 180, pitch: 0 });
await look("2 tipped 10 degrees down", { yaw: 180, pitch: -10 });

const lines = readFileSync(CALL_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.tool === "look");
const looks = steps.filter((s) => s.name === "look");
looks.forEach((s, i) => {
  const l = lines[lines.length - looks.length + i];
  s.tick = l?.tick_start;
  s.wall = l?.wall_start;
  // [name, place as a model is told it, light the rule used, blocks from the eye, torch (block) light, sky light by day]
  s.lights = l?.full_state?.lights ?? [];
  // For each block that was built: did this look name it, and how far from the eye did it say it was?
  s.named = built.map((b) => {
    const row = s.lights.find((r) => r[0] === b.name && r[1] === `(${b.east}, ${b.up}, ${b.south})`);
    return { ...b, named: Boolean(row), blocks_from_eye: row ? row[3] : null };
  });
});
writeFileSync("/data/distance-plain.json", JSON.stringify({ built, steps }, null, 2));
await client.close();

console.log("\nRESULT");
for (const s of looks) {
  for (const set of ["standing", "floor"]) {
    const row = GROUPS.map(([distance]) => {
      const got = s.named.filter((b) => b.set === set && b.group === distance);
      return `${set === "standing" ? distance : distance - 3}:${got.map((b) => (b.named ? b.name[0] : "-")).join("")}`;
    });
    console.log(`${s.label}, ${set} (i iron, c coal, s stone, - not named), by blocks from the body -> ${row.join("  ")}`);
  }
}
process.exit(0);
