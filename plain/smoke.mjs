// Live check: with the plain server running on 127.0.0.1:25575 against a real game server,
// list the tools, then try each kind of act once. Fails on any isError. Positions assume the coordinates switch is off.
// Writes the tool names and every output to /data/smoke-plain.json.
import { writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({ name: "smoke", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:25575/mcp")));

const record = { tools: (await client.listTools()).tools.map((t) => t.name), calls: [] };
let failed = false;

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.map((c) => c.text ?? "").join("\n");
  record.calls.push({ name, args, isError: Boolean(result.isError), text });
  if (result.isError) failed = true;
  console.log(`--- ${name} ${JSON.stringify(args)}${result.isError ? " (ERROR)" : ""}\n${text}`);
}

await call("status");
await call("look");
await call("hold_keys", { keys: ["forward"], ticks: 10 });
await call("look");
await call("look", { pitch: -90 });
await call("dig", { spot: { east: 0, up: -1, south: 0 } });
await call("hold_keys", { keys: ["sneak"], ticks: 20 });
await call("status");
await call("look", { yaw: 0, pitch: -30 });
await call("walk_to", { spot: { east: 0, up: 0, south: 30 } });
await call("place", { against: { east: 1, up: 0, south: 0 }, face: "top" });
await call("hold_keys", { keys: ["jump", "forward"], ticks: 12 });
// Walk to the top of the nearest grass block that look reports.
const seen = record.calls.at(-1) && (await client.callTool({ name: "look", arguments: { pitch: -20 } })).content[0].text;
console.log(`--- look (for walk_to)\n${seen}`);
const m = /grass_block x\d+: \((-?\d+), (-?\d+), (-?\d+)\) \((-?\d+), (-?\d+), (-?\d+)\) \((-?\d+), (-?\d+), (-?\d+)\)/.exec(seen ?? "");
if (m) await call("walk_to", { spot: { east: Number(m[7]), up: Number(m[8]) + 1, south: Number(m[9]) } });
await call("swing");
await call("use");
await call("craft", { item: "stick" });
await call("equip", { to: "hand" });
await call("move_item", { from_slot: 0, to_slot: 1 });
await call("notebook_write", { text: "smoke  \n" });
await call("notebook_read");
await call("chat", { text: "smoke test" });
await call("status");

writeFileSync("/data/smoke-plain.json", JSON.stringify(record, null, 2));
await client.close();
if (failed) {
  console.error("smoke: a call returned isError");
  process.exit(1);
}
