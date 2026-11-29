// The corridor: NO MODEL. One picture that holds light 14 down to 0, for choosing the darkness floor.
// Run with RUN_MODE=tour TOUR_FILE=corridor.mjs. STAGE lines are a stagehand at the server console, as in tour.mjs.
//
// The stagehand shuts the body in a stone corridor running south: 1 wide, 2 high, 18 long, sealed, no light.
// One torch stands at the far end, 17 blocks south. The floor is iron ore and stone in turn (ore at even
// distances south, stone at odd), and the east wall at eye height is coal ore and stone in turn (coal at odd).
// So the question a person answers from the film is the study's own: at what light can ore be told from stone?
// The air above the floor block N blocks south holds light N - 3 (14 beside the torch, 0 from 3 blocks south and nearer).
// Writes /data/corridor-plain.json: each look's text and, from the call record, every block it saw with its light.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BOT = process.env.BOT_NAME ?? "MineAI";
const CALL_LOG = process.env.PLAIN_CALL_LOG ?? "/data/mcp/plain-calls.jsonl";
const WAIT = Number(process.env.CORRIDOR_WAIT_MS ?? 4000); // held still this long before and after each look, for the film
const SPOT = (process.env.TOUR_SPOT ?? "").trim();
const LENGTH = 17; // the torch's distance south
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = new Client({ name: "corridor", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:25575/mcp")));

const steps = [];
async function stage(command, settle = 300) {
  console.log(`STAGE ${command}`);
  steps.push({ stage: command });
  appendFileSync("/tmp/minecraft-input", `${command}\n`);
  await sleep(settle);
}
const at = (command) => stage(`execute at ${BOT} run ${command}`);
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
await stage("time set 1000");
await sleep(2000);
// The sealed corridor: a hollow stone box whose inside is 1 wide, 2 high and LENGTH + 1 long.
await at(`fill ~-1 ~-1 ~-1 ~1 ~2 ~${LENGTH + 1} stone hollow`, 1500);
for (let z = 2; z <= LENGTH; z += 2) await at(`setblock ~ ~-1 ~${z} iron_ore`);
for (let z = 1; z <= LENGTH; z += 2) await at(`setblock ~1 ~1 ~${z} coal_ore`);
await look("1 sealed, no torch", { yaw: 180, pitch: -10 });
await at(`setblock ~ ~ ~${LENGTH} torch`, 1500);
await look("2 torch at the far end, looking level", { yaw: 180, pitch: 0 });
await look("3 the same, looking down the floor", { yaw: 180, pitch: -12 });
await look("4 the same, iron ore only", { yaw: 180, pitch: -12, kind: "iron_ore" });
await look("5 the same, coal ore only", { yaw: 180, pitch: 0, kind: "coal_ore" });

// Each look's blocks and their light, from the call record (tour mode writes them there).
const lines = readFileSync(CALL_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.tool === "look");
const looks = steps.filter((s) => s.name === "look");
looks.forEach((s, i) => {
  const l = lines[lines.length - looks.length + i];
  s.tick = l?.tick_start;
  s.wall = l?.wall_start;
  // [name, place as a model is told it, light the rule used, blocks from the eye, game block light, game sky light]
  s.lights = l?.full_state?.lights ?? [];
});
const expected = [];
for (let z = 1; z <= LENGTH; z++) expected.push({ south: z, floor: z % 2 === 0 ? "iron_ore" : "stone", wall: z % 2 === 1 ? "coal_ore" : "stone", light_of_the_air_there: Math.max(0, z - 3) });
writeFileSync("/data/corridor-plain.json", JSON.stringify({ built: expected, steps }, null, 2));
await client.close();

console.log("\nRESULT");
for (const s of looks) {
  const ore = s.lights.filter((b) => /_ore$/.test(b[0])).sort((a, b) => a[3] - b[3]);
  console.log(`${s.label} (tick ${s.tick}): saw ${s.lights.length} blocks; ore, nearest first, as name@south:light -> ${ore.map((b) => `${b[0].replace("_ore", "")}@${/, (-?\d+)\)$/.exec(b[1])?.[1]}:${b[2]}`).join(" ")}`);
}
process.exit(0);
