/**
 * Starts the bot and serves the plain tools over MCP on loopback.
 *   bun plain/server.ts --minecraft-port 25565 --version 1.21.4 --username MineAI --listen-port 25575
 */
import { randomUUID } from "node:crypto";
import mineflayer from "mineflayer";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { makeFrame } from "./frame.js";
import { attachSenses } from "./senses.js";
import { makeCallLog, makeTicker } from "./calllog.js";
import { DARKNESS_OFF, makeTools, runTool, setLight, type Context } from "./body.js";
import { makeLight, type LightSource } from "./light.js";
import { VIEW } from "./sight.js";
import { changesLight, makeOptics, unscrambleX } from "./lightdata.js";
import { maybeCompare } from "./lightcompare.js";
import { Vec3 } from "vec3";
import { notebookConfigFromEnv, notebookTools } from "./notebook.js";

function flag(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : fallback;
}

const minecraftPort = Number(flag("minecraft-port", "25565"));
const version = flag("version", "1.21.4");
const username = flag("username", "MineAI");
const listenPort = Number(flag("listen-port", "25575"));

const coordinates = process.env.PLAIN_COORDINATES === "1";
const frame = makeFrame(coordinates);
const tools = [...makeTools(frame), ...notebookTools(notebookConfigFromEnv(process.env))];

const bot = mineflayer.createBot({ host: "127.0.0.1", port: minecraftPort, username, version, auth: "offline" });
let spawned = false;
bot.once("spawn", () => {
  spawned = true;
});
for (const event of ["end", "kicked"] as const) {
  bot.on(event, (reason: unknown) => {
    console.error(`bot ${event}: ${String(reason)}`);
    process.exit(1);
  });
}
bot.on("error", (error: Error) => console.error(`bot error: ${error.message}`));

// PLAIN_TRACE_PACKETS=1, for finding faults only: count what the game sends, and say what each light packet held.
if (process.env.PLAIN_TRACE_PACKETS === "1") {
  const counts: Record<string, number> = {};
  const started = Date.now();
  (bot as any)._client.on("packet", (data: any, meta: { name: string }) => {
    counts[meta.name] = (counts[meta.name] ?? 0) + 1;
    const late = true;
    if (meta.name === "update_light" || (late && (meta.name === "map_chunk" || meta.name === "multi_block_change" || meta.name === "block_change"))) {
      const shape = (v: unknown) => (Array.isArray(v) ? `array(${v.length})${v.length ? ":" + JSON.stringify(v[0]).slice(0, 60) : ""}` : typeof v);
      console.error(
        `trace ${Date.now() - started}ms ${meta.name} ` +
          JSON.stringify({ x: data.chunkX ?? data.x, z: data.chunkZ ?? data.z, keys: Object.keys(data), skyLightMask: shape(data.skyLightMask), blockLightMask: shape(data.blockLightMask), skyLight: shape(data.skyLight), blockLight: shape(data.blockLight) }),
      );
    }
    // A light packet for the body's own chunk: what the program holds around the body just before and just after it is taken in.
    const p = bot.entity?.position;
    if (meta.name === "update_light" && p && data.chunkX === Math.floor(p.x / 16) && data.chunkZ === Math.floor(p.z / 16)) {
      const read = () =>
        [0, 1, 2, 3].map((dz) => {
          const at = p.offset(0, 0.5, dz).floored();
          return `${bot.world.getBlockLight(at)}/${bot.world.getSkyLight(at)}`;
        });
      const before = read().join(" ");
      setImmediate(() =>
        console.error(`trace OWN ${Date.now() - started}ms y=${Math.floor(p.y)} block/sky at south 0..3 before [${before}] after [${read().join(" ")}] masks sky ${JSON.stringify(data.skyLightMask)} block ${JSON.stringify(data.blockLightMask)} empty ${JSON.stringify(data.emptySkyLightMask)} ${JSON.stringify(data.emptyBlockLightMask)}`),
      );
    }
  });
  setInterval(() => console.error(`trace counts ${JSON.stringify(counts)}`), 5000);
}

// Our own light engine: the game sends no light updates near the player, so the program works it out from block changes.
// emitLight / filterLight are the registry's own numbers for each block state. blockUpdate fires once per changed block
// (mineflayer unpacks a multi_block_change, which is what /fill sends, into one setBlockStateId each).
let opticsMade: ReturnType<typeof makeOptics> | null = null;
const optics = () => (opticsMade ??= makeOptics(bot.registry as any));
const lightScratch = new Vec3(0, 0, 0);
const scratchAt = (x: number, y: number, z: number): Vec3 => {
  lightScratch.x = x;
  lightScratch.y = y;
  lightScratch.z = z;
  return lightScratch;
};
let lastState = { x: NaN, y: NaN, z: NaN, id: 0 };
const stateAt = (x: number, y: number, z: number): number => {
  if (lastState.x !== x || lastState.y !== y || lastState.z !== z) {
    lightScratch.x = x;
    lightScratch.y = y;
    lightScratch.z = z;
    lastState = { x, y, z, id: bot.world.getBlockStateId(lightScratch) };
  }
  return lastState.id;
};
const lightSource: LightSource = {
  minY: () => (bot.game as any)?.minY ?? 0,
  height: () => (bot.game as any)?.height ?? 256,
  hasSky: () => String(bot.game?.dimension).replace("minecraft:", "") === "overworld",
  loaded: (cx, cz) => !!bot.world.getColumn(cx, cz),
  emit: (x, y, z) => optics().emit(stateAt(x, y, z)),
  filter: (x, y, z) => optics().filter(stateAt(x, y, z)),
  // The game's stored light, read at the unscrambled x (see unscrambleX in lightdata.ts).
  storedBlock: (x, y, z) => bot.world.getBlockLight(scratchAt(unscrambleX(x), y, z)) ?? 0,
  storedSky: (x, y, z) => bot.world.getSkyLight(scratchAt(unscrambleX(x), y, z)) ?? 0,
  // Fast path: read a whole section from the chunk's own palette container, without a position object per cell.
  readSection(cx, sy, cz, emitOut, filterOut) {
    const section = (bot.world.getColumn(cx, cz) as any)?.sections?.[sy];
    const o = optics();
    if (!section) {
      emitOut.fill(0);
      filterOut.fill(0);
      return;
    }
    const data = section.data;
    if (data?.constructor?.name === "SingleValueContainer") {
      emitOut.fill(o.emit(data.value));
      filterOut.fill(o.filter(data.value));
      return;
    }
    for (let i = 0; i < 4096; i++) {
      const id = data.get(i);
      emitOut[i] = o.emit(id);
      filterOut[i] = o.filter(id);
    }
  },
};
const light = makeLight(lightSource);
// PLAIN_LIGHT=off: no light layer; the game's stored light is used as it was before light.ts (for comparing runs only).
if (process.env.PLAIN_LIGHT !== "off") setLight(light);
// PLAIN_LIGHT_COMPARE=1 (faults only, default off): one comparison of our light with the game's stored light; see lightcompare.ts.
maybeCompare(bot, light, lightSource, optics, stateAt);
// A change counts only if the block's light behaviour changed (what it gives off or takes away); the game makes
// hundreds of small changes a minute (crops, fluids, doors) that do not move light.
bot.on("blockUpdate" as any, (old: any, now: any) => {
  const p = now?.position;
  if (!p) return;
  if (!old || changesLight(optics(), old.stateId, now.stateId)) light.noteChange(p.x, p.y, p.z);
  else light.noteNeutral();
});
bot.on("chunkColumnLoad" as any, (corner: Vec3) => light.noteChunkLoaded(Math.floor(corner.x / 16), Math.floor(corner.z / 16)));

const senses = attachSenses(bot as any);
const tick = makeTicker(bot as any);
const log = makeCallLog({
  tick,
  snapshot: () => {
    const p = bot.entity?.position;
    return {
      health: bot.health,
      food: bot.food,
      position: p ? [p.x, p.y, p.z] : [0, 0, 0],
      dimension: String(bot.game?.dimension),
      deaths: senses.deaths,
      extra: takeExtra(),
    };
  },
});
const ctx: Context = { bot, frame, senses };
function takeExtra(): Record<string, unknown> | undefined {
  const extra = ctx.extra;
  ctx.extra = undefined;
  return extra;
}

function buildServer(): McpServer {
  const server = new McpServer({ name: "minecraft", version: "0.1.0" });
  for (const tool of tools) {
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.schema }, async (args: unknown) => {
      try {
        const text = await runTool(tool, args, ctx, log);
        return { content: [{ type: "text" as const, text }], isError: false };
      } catch (cause) {
        // Only a bug gets here: a failed act is a plain-text result above.
        return {
          content: [{ type: "text" as const, text: cause instanceof Error ? cause.message : String(cause) }],
          isError: true,
        };
      }
    });
  }
  return server;
}

const app = createMcpExpressApp({ host: "127.0.0.1" });
const transports = new Map<string, StreamableHTTPServerTransport>();

app.get("/health", (_req: any, res: any) => {
  if (spawned) res.status(200).json({ ok: true, minecraft: { connected: true } });
  else res.status(503).json({ ok: false, minecraft: { connected: false } });
});

app.post("/mcp", async (req: any, res: any) => {
  const id = req.headers["mcp-session-id"] as string | undefined;
  try {
    let transport = id ? transports.get(id) : undefined;
    if (!transport) {
      if (id || !isInitializeRequest(req.body)) {
        res.status(400).json({ jsonrpc: "2.0", error: { code: -32000, message: "Bad Request: no valid session" }, id: null });
        return;
      }
      const created: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          transports.set(sid, created);
        },
      });
      created.onclose = () => {
        if (created.sessionId) transports.delete(created.sessionId);
      };
      await buildServer().connect(created);
      transport = created;
    }
    await transport.handleRequest(req, res, req.body);
  } catch (cause) {
    console.error(`mcp error: ${cause instanceof Error ? cause.message : String(cause)}`);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
  }
});

const sessionRequest = async (req: any, res: any) => {
  const id = req.headers["mcp-session-id"] as string | undefined;
  const transport = id ? transports.get(id) : undefined;
  if (!transport) {
    res.status(400).send("No valid session");
    return;
  }
  await transport.handleRequest(req, res);
};
app.get("/mcp", sessionRequest);
app.delete("/mcp", sessionRequest);

app.listen(listenPort, "127.0.0.1", () => {
  console.error(`plain tools on 127.0.0.1:${listenPort}`);
  void log.start(
    coordinates,
    tools.map((t) => t.name),
    !DARKNESS_OFF,
    VIEW.minLight,
    VIEW.minSkyLight,
    VIEW.minFaceDots,
  );
});
