// The sky corridor: NO MODEL. One picture that holds SKY light 15 down to 0, at noon and at full night.
// Run with RUN_MODE=tour TOUR_FILE=skycorridor.mjs (TOUR_SPOT honoured). STAGE lines are a stagehand at the server console.
//
// The torch corridor (corridor.mjs) was the ruler for torch light. This is the same ruler for the sky's light, which has
// its own floor (4, after the night's fall is taken off). The stagehand shuts the body in a stone corridor running south,
// 1 wide, 2 high, roofed, with NO torch, then opens its far end onto a grass pad under the open sky.
// The floor is iron ore and stone in turn (ore at even distances south), the east wall at eye height coal ore and stone
// in turn (coal at odd), as in the torch corridor.
// The ruler: the air N blocks south holds sky light N - 3 (15 on the open pad from 18 south, 14 under the roof's edge at
// 17 south, 0 from 3 south and nearer). At full night the game takes 11 off, so only the open pad stays at 4.
// Writes /data/skycorridor-plain.json.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BOT = process.env.BOT_NAME ?? "MineAI";
const CALL_LOG = process.env.PLAIN_CALL_LOG ?? "/data/mcp/plain-calls.jsonl";
const WAIT = Number(process.env.CORRIDOR_WAIT_MS ?? 4000); // held still this long before and after each look, for the film
const SPOT = (process.env.TOUR_SPOT ?? "").trim();
const END = 17; // the last roofed cell; the open pad starts one further south
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = new Client({ name: "skycorridor", version: "0.0.0" });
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
  console.log(`CALL ${label}: look ${JSON.stringify(args)}\n${text}`);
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
// The open pad beyond the far end first (so nothing falls in), then the roofed corridor, then its far end opened.
await at(`fill ~-4 ~ ~${END + 1} ~4 ~40 ~${END + 9} air`, 1500);
await at(`fill ~-4 ~-1 ~${END + 1} ~4 ~-1 ~${END + 9} grass_block`, 1000);
await at(`fill ~-1 ~-1 ~-1 ~1 ~2 ~${END} stone hollow`, 1500);
await at(`fill ~ ~ ~${END} ~ ~1 ~${END} air`, 1000);
for (let z = 2; z <= END; z += 2) await at(`setblock ~ ~-1 ~${z} iron_ore`);
for (let z = 1; z <= END; z += 2) await at(`setblock ~1 ~1 ~${z} coal_ore`);
await at("kill @e[type=item,distance=..40]");

await look("1 noon, level", { yaw: 180, pitch: 0 });
await look("2 noon, down the floor", { yaw: 180, pitch: -12 });
await stage("time set 18000", 3000);
await look("3 full night, level", { yaw: 180, pitch: 0 });
await look("4 full night, down the floor", { yaw: 180, pitch: -12 });

const lines = readFileSync(CALL_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.tool === "look");
const looks = steps.filter((s) => s.name === "look");
looks.forEach((s, i) => {
  const l = lines[lines.length - looks.length + i];
  s.tick = l?.tick_start;
  s.wall = l?.wall_start;
  // [name, place as a model is told it, light the rule used, blocks from the eye, torch (block) light, sky light by day]
  s.lights = l?.full_state?.lights ?? [];
});
const built = [];
for (let z = 1; z <= END + 4; z++) {
  built.push({
    south: z,
    floor: z > END ? "grass_block" : z % 2 === 0 ? "iron_ore" : "stone",
    wall: z > END ? "none" : z % 2 === 1 ? "coal_ore" : "stone",
    sky_light_of_the_air_there_by_day: Math.max(0, Math.min(15, z - 3)),
    at_full_night: Math.max(0, Math.min(15, z - 3) - 11),
  });
}
writeFileSync("/data/skycorridor-plain.json", JSON.stringify({ built, steps }, null, 2));
await client.close();

console.log("\nRESULT");
for (const s of looks) {
  const dark = /Too dark to make out: (\d+)%/.exec(s.text)?.[1] ?? "0";
  const seen = s.lights.filter((b) => /_ore$|grass_block/.test(b[0])).sort((a, b) => a[3] - b[3]);
  console.log(`${s.label} (tick ${s.tick}): too dark ${dark}%; as name@south:rule light/sky by day -> ${seen.map((b) => `${b[0].replace("_ore", "").replace("_block", "")}@${/, (-?\d+)\)$/.exec(b[1])?.[1]}:${b[2]}/${b[5]}`).join(" ").slice(0, 600)}`);
}
process.exit(0);
