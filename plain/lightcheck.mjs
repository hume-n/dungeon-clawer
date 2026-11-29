// The torch check: NO MODEL. Does the light the body's program holds follow changes in the world?
// Run with RUN_MODE=tour TOUR_FILE=lightcheck.mjs. STAGE lines are a stagehand at the server console, as in tour.mjs.
// Steps: look in daylight; a stone box is shut round the body; look; place a torch; look; break it; look.
// If the light follows, "too dark" is low, high, low, high. Writes /data/lightcheck-plain.json.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BOT = process.env.BOT_NAME ?? "MineAI";
const CALL_LOG = process.env.PLAIN_CALL_LOG ?? "/data/mcp/plain-calls.jsonl";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = new Client({ name: "lightcheck", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:25575/mcp")));

const steps = [];
async function stage(command) {
  console.log(`STAGE ${command}`);
  steps.push({ stage: command });
  appendFileSync("/tmp/minecraft-input", `${command}\n`);
  await sleep(800);
}
async function call(label, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.map((c) => c.text ?? "").join("\n");
  const dark = /Too dark to make out: (\d+)%/.exec(text);
  steps.push({ label, name, args, text, too_dark_percent: name === "look" ? Number(dark?.[1] ?? 0) : undefined });
  console.log(`CALL ${label}: ${name} ${JSON.stringify(args)}\n${text}`);
  return text;
}
const LOOK = { yaw: 180, pitch: -10 };
// LIGHTCHECK_WAIT_MS (default 3000): how long the world is given to settle after each change, before the look.
const WAIT = Number(process.env.LIGHTCHECK_WAIT_MS ?? 3000);

await stage("time set 1000");
await stage("weather clear");
await sleep(WAIT);
await call("1 open, daylight", "look", LOOK);
// A shut stone room, inside 9 x 4 x 9, so its far walls are past the two blocks that are always made out.
await stage(`execute at ${BOT} run fill ~-5 ~-1 ~-5 ~5 ~4 ~5 stone hollow`);
await sleep(WAIT);
await call("2 shut in stone, no light", "look", LOOK);
await stage(`give ${BOT} torch 1`);
await call("equip torch", "equip", { to: "hand", item: "torch" });
await call("place torch", "place", { against: { east: 0, up: -1, south: 2 }, face: "top" });
await sleep(WAIT);
await call("3 torch placed", "look", LOOK);
await call("break torch", "dig", { spot: { east: 0, up: 0, south: 2 } });
await sleep(WAIT);
await call("4 torch broken", "look", LOOK);

// Each look's light numbers, from the call record (tour mode writes them there).
const lines = readFileSync(CALL_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.tool === "look");
steps.filter((s) => s.name === "look").forEach((s, i) => {
  const lights = lines[i]?.full_state?.lights ?? [];
  s.tick = lines[i]?.tick_start;
  s.seen = lights.length;
  s.count_by_rule_light = lights.reduce((h, b) => ((h[b[2]] = (h[b[2]] ?? 0) + 1), h), {});
  s.lights = lights;
});
writeFileSync("/data/lightcheck-plain.json", JSON.stringify(steps, null, 2));
await client.close();
console.log("\nRESULT");
for (const s of steps.filter((s) => s.name === "look")) console.log(`${s.label}: too dark ${s.too_dark_percent}%, saw ${s.seen}, by light ${JSON.stringify(s.count_by_rule_light)}`);
process.exit(0);
