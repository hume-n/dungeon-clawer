/**
 * Body: the acts, on a mineflayer bot.
 *
 * Every tool does the one plain act and says what happened. No advice, no
 * reflexes, no route-finding. Descriptions are the exact text a model sees.
 */
import { Vec3 } from "vec3";
import { z } from "zod";
import type { Bot } from "mineflayer";
import type { Frame } from "./frame.js";
import type { Light } from "./light.js";
import { unscrambleX } from "./lightdata.js";
import type { Senses } from "./senses.js";
import { half } from "./senses.js";
import type { makeCallLog } from "./calllog.js";
import {
  VIEW,
  canSeeCell,
  canSeePoint,
  castView,
  crosshair,
  effectiveLight,
  headingTo,
  inView,
  isLit,
  madeOut,
  stopsRay,
  type P3,
  type SightWorld,
} from "./sight.js";

export interface Context {
  bot: Bot;
  frame: Frame;
  senses: Senses;
  /** For the researchers' record only, never in an answer: set by a tool, taken by the call log. */
  extra?: Record<string, unknown>;
}

/**
 * PLAIN_FULL_STATE=1 (the tour sets it): how much the body's program holds against how much look saw.
 * Counts every loaded block that is not air, and every creature or thing known, within look's distance.
 */
function fullState(bot: Bot, eye: P3, seen: { name: string; light: number; raw?: readonly [number, number]; distance: number; told: string }[], listedThings: number): Record<string, unknown> {
  const air = new Set(["air", "cave_air", "void_air"].map((n) => bot.registry.blocksByName[n]?.defaultState));
  const R = VIEW.distance;
  const pos = new Vec3(0, 0, 0);
  let held = 0;
  for (let x = Math.floor(eye.x - R); x <= eye.x + R; x++)
    for (let z = Math.floor(eye.z - R); z <= eye.z + R; z++) {
      pos.set(x, 0, z);
      if (!bot.world.getColumnAt(pos)) continue;
      const flat = (x + 0.5 - eye.x) ** 2 + (z + 0.5 - eye.z) ** 2;
      if (flat > R * R) continue;
      const reach = Math.sqrt(R * R - flat);
      const top = Math.min(319, Math.floor(eye.y + reach));
      for (let y = Math.max(-64, Math.floor(eye.y - reach)); y <= top; y++) {
        pos.set(x, y, z);
        if (!air.has(bot.world.getBlockStateId(pos))) held++;
      }
    }
  const known = (Object.values(bot.entities) as any[]).filter(
    (e) => e !== bot.entity && distance(eye, middleOf(e)) <= R,
  ).length;
  return {
    blocks_held_within_view_distance: held,
    blocks_look_saw: seen.length,
    things_known_within_view_distance: known,
    things_look_listed: listedThings,
    // Our own light: how long its last working-out took, and over how many chunks. Zeros: nothing has changed yet.
    light_worked_out: lightLayer ? { ...lightLayer.last } : null,
    // Every block look saw: [name, the place as a model is told it, the light the rule used (0 to 15),
    // blocks from the eye, the game's block light, the game's sky light].
    lights: seen.map((b) => [b.name, b.told, b.light, Math.round(b.distance * 10) / 10, b.raw?.[0] ?? null, b.raw?.[1] ?? null]),
  };
}

export interface Tool {
  name: string;
  description: string;
  schema: z.ZodRawShape;
  handler: (args: any, ctx: Context) => Promise<string>;
}

/** Run a tool through the call log; every tool but the notebook's gets the senses appended. */
export function runTool(tool: Tool, args: unknown, ctx: Context, log: ReturnType<typeof makeCallLog>): Promise<string> {
  return log.run(tool.name, args, async () => {
    const text = await tool.handler(args, ctx);
    return tool.name.startsWith("notebook_") ? text : text + ctx.senses.take();
  });
}

const RAD = Math.PI / 180;
const TICKS = "Game ticks; 20 ticks are one second.";

// ---- reading the body and the world ------------------------------------------------

const eyeOf = (bot: Bot): P3 => {
  const p = bot.entity.position;
  return { x: p.x, y: p.y + (bot.entity as any).eyeHeight, z: p.z };
};
const feetOf = (bot: Bot): P3 => bot.entity.position;

/** Heading in sight's convention: degrees, yaw clockwise from north, 0..360. */
function headingOf(bot: Bot): { yaw: number; pitch: number } {
  const yaw = (((-bot.entity.yaw / RAD) % 360) + 360) % 360;
  return { yaw, pitch: bot.entity.pitch / RAD };
}

const centre = (c: P3): P3 => ({ x: c.x + 0.5, y: c.y + 0.5, z: c.z + 0.5 });
const cellOf = (p: P3): P3 => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });
const distance = (a: P3, b: P3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * PLAIN_DARKNESS=off: everything in the line of sight is made out, whatever the light.
 * Why it exists: the light this program holds is not renewed when the world changes
 * (lightcheck.mjs shows it), so the darkness rule is wrong wherever a model digs, builds or lights.
 * Until lightcheck passes, a run should set this and say so.
 */
export const DARKNESS_OFF = process.env.PLAIN_DARKNESS === "off";

/**
 * Our own light layer (light.ts). The server sets it once, at start. Where it answers, its numbers are used;
 * where it says null (nothing there has changed since the chunk arrived) the game's stored light is used.
 * A module-level setter, so makeWorld's seven callers stay as they are.
 */
let lightLayer: Light | null = null;
export function setLight(light: Light | null): void {
  lightLayer = light;
}

/** The world as sight reads it. An unloaded chunk is null. */
export function makeWorld(bot: Bot): SightWorld {
  // Only changes within 96 blocks of the body are worked out into light.
  if (lightLayer && bot.entity) lightLayer.focus(bot.entity.position.x, bot.entity.position.z);
  const kinds = new Map<number, { name: string; air: boolean; water: boolean; stops: boolean }>();
  const kind = (id: number) => {
    let k = kinds.get(id);
    if (!k) {
      const block = bot.registry.blocksByStateId[id];
      const name = block?.name ?? "air";
      k = {
        name,
        air: name === "air" || name === "cave_air" || name === "void_air",
        water: name === "water",
        stops: stopsRay(name, block?.boundingBox === "block"),
      };
      kinds.set(id, k);
    }
    return k;
  };
  return {
    kind(x, y, z) {
      const pos = new Vec3(x, y, z);
      if (!bot.world.getColumnAt(pos)) return null;
      return kind(bot.world.getBlockStateId(pos));
    },
    voxel(x, y, z) {
      const pos = new Vec3(x, y, z);
      // The world answers 0 (air) for an unloaded chunk, so ask for the chunk first.
      if (!bot.world.getColumnAt(pos)) return null;
      const k = kind(bot.world.getBlockStateId(pos));
      const lit = lightLayer?.lightAt(x, y, z) ?? null;
      // Stored light is read at the unscrambled x (mineflayer scrambles it along x; see lightdata.ts).
      const storedAt = lit ? pos : new Vec3(unscrambleX(x), y, z);
      const sky = lit ? lit.sky : bot.world.getSkyLight(storedAt) ?? 0;
      const block = lit ? lit.block : bot.world.getBlockLight(storedAt) ?? 0;
      const overworld = String(bot.game.dimension).replace("minecraft:", "") === "overworld";
      const light = DARKNESS_OFF ? 15 : effectiveLight(block, sky, bot.time.timeOfDay ?? 0, overworld);
      // The sky's light as it is now: the same reckoning with no torch light in it.
      const skyNow = effectiveLight(0, sky, bot.time.timeOfDay ?? 0, overworld);
      return { ...k, light, raw: [block, sky] as const, lit: DARKNESS_OFF || madeOut(block, skyNow) };
    },
  };
}

/** What a model calls an entity. */
function entityName(e: any): string {
  if (e.type === "player" || e.username) return `player ${e.username ?? e.name}`;
  if (e.name === "item") {
    const item = e.getDroppedItem?.();
    return item ? `item ${item.name} x${item.count}` : "item";
  }
  return e.name ?? "unknown";
}

const middleOf = (e: any): P3 => ({ x: e.position.x, y: e.position.y + (e.height ?? 1) / 2, z: e.position.z });

// ---- small acts ----------------------------------------------------------------------

function closeWindow(bot: Bot): void {
  if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
}

/** Turn the head at once to a heading in sight's convention. */
async function turn(bot: Bot, yaw: number, pitch: number): Promise<void> {
  await bot.look(-yaw * RAD, pitch * RAD, true);
}

async function faceThenWait(bot: Bot, point: P3): Promise<void> {
  const h = headingTo(eyeOf(bot), point);
  await turn(bot, h.yaw, h.pitch);
  await bot.waitForTicks(1);
}

async function waitForWindow(bot: Bot, ticks: number): Promise<boolean> {
  for (let i = 0; i < ticks; i++) {
    if (bot.currentWindow) return true;
    await bot.waitForTicks(1);
  }
  return Boolean(bot.currentWindow);
}

function slotLine(n: number, item: any): string {
  return item ? `slot ${n}: ${item.name} x${item.count}` : `slot ${n}: empty`;
}

export function describeWindow(win: any): string {
  const out = [`Window: ${win.type}`];
  for (let n = 0; n < win.inventoryStart; n++) out.push(slotLine(n, win.slots[n]));
  out.push("Your slots:");
  for (let n = win.inventoryStart; n < win.inventoryEnd; n++) if (win.slots[n]) out.push(slotLine(n, win.slots[n]));
  return out.join("\n");
}

/** The 24-hour clock, with game tick 0 at 06:00. */
export function clock(timeOfDay: number): string {
  const minutes = Math.floor((timeOfDay * 60) / 1000 + 360) % 1440;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

function moved(ctx: Context, from: P3): string {
  const to = feetOf(ctx.bot);
  return distance(from, to) < 0.05 ? "Did not move." : `Moved ${ctx.frame.displacement(from, to)}.`;
}

const clonePos = (p: P3): P3 => ({ x: p.x, y: p.y, z: p.z });

/** The cell a spot names (a point is floored to its cell). */
function spotCell(ctx: Context, spot: Record<string, number>): P3 {
  const w = ctx.frame.toWorld(spot, feetOf(ctx.bot));
  return w.cell ?? cellOf(w.point);
}

const FACES: Record<string, P3> = {
  top: { x: 0, y: 1, z: 0 },
  bottom: { x: 0, y: -1, z: 0 },
  north: { x: 0, y: 0, z: -1 },
  south: { x: 0, y: 0, z: 1 },
  east: { x: 1, y: 0, z: 0 },
  west: { x: -1, y: 0, z: 0 },
};

// ---- the tools -------------------------------------------------------------------------

export function makeTools(frame: Frame): Tool[] {
  const spot = frame.spotSchema;

  const look: Tool = {
    name: "look",
    description: "Turn your head and report what you can see.",
    schema: {
      yaw: z.number().min(0).max(360).optional().describe("Degrees: 0 north, 90 east, 180 south, 270 west."),
      pitch: z.number().min(-90).max(90).optional().describe("Degrees: 90 straight up, -90 straight down."),
      at: spot.optional().describe("Face this position."),
      kind: z.string().optional().describe("List every block of this name in view."),
    },
    handler: async ({ yaw, pitch, at, kind }, ctx) => {
      const { bot } = ctx;
      if (at && (yaw !== undefined || pitch !== undefined)) return "Give yaw and pitch, or at, not both.";
      if (at) {
        await faceThenWait(bot, frame.toWorld(at, feetOf(bot)).point);
      } else if (yaw !== undefined || pitch !== undefined) {
        const now = headingOf(bot);
        await turn(bot, yaw ?? now.yaw, pitch ?? now.pitch);
        await bot.waitForTicks(1);
      }
      const world = makeWorld(bot);
      const eye = eyeOf(bot);
      const feet = feetOf(bot);
      const h = headingOf(bot);
      const view = castView(world, eye, h.yaw, h.pitch);
      const cells = (list: P3[]) => list.map((c) => frame.print(c, feet)).join(" ");

      const out = [`Facing yaw ${Math.round(h.yaw) % 360}, pitch ${Math.round(h.pitch)}.`, frame.legend];
      out.push(
        view.crosshair
          ? `Crosshair: ${view.crosshair.name} ${frame.print(view.crosshair, feet)}.`
          : "Crosshair: nothing within reach.",
      );

      const groups = new Map<string, P3[]>();
      for (const b of view.blocks) {
        const g = groups.get(b.name);
        if (g) g.push(b);
        else groups.set(b.name, [b]);
      }
      if (kind) {
        const g = groups.get(kind);
        if (g) out.push("Blocks:", `${kind} x${g.length}: ${cells(g.slice(0, 60))}`);
        else out.push(`No ${kind} in view.`);
      } else if (groups.size > 0) {
        out.push("Blocks:");
        for (const [name, g] of groups) out.push(`${name} x${g.length}: ${cells(g.slice(0, 3))}`);
      }

      const seen: { d: number; line: string }[] = [];
      for (const e of Object.values(bot.entities) as any[]) {
        if (e === bot.entity) continue;
        const mid = middleOf(e);
        const d = distance(eye, mid);
        if (d > VIEW.distance) continue;
        const height = e.height ?? 1;
        const points = [
          { x: e.position.x, y: e.position.y + 0.1, z: e.position.z },
          mid,
          { x: e.position.x, y: e.position.y + height - 0.1, z: e.position.z },
        ];
        if (!points.some((p) => inView(eye, h.yaw, h.pitch, p) && canSeePoint(world, eye, p))) continue;
        const cell = world.voxel(Math.floor(mid.x), Math.floor(mid.y), Math.floor(mid.z));
        if (!((cell ? isLit(cell) : false) || d <= VIEW.nearAlwaysSeen)) continue;
        seen.push({ d, line: `${entityName(e)} ${frame.print(mid, feet, true)}` });
      }
      if (seen.length > 0) {
        out.push("Creatures and things:", ...seen.sort((a, b) => a.d - b.d).map((s) => s.line));
      }
      if (process.env.PLAIN_FULL_STATE === "1") ctx.extra = { full_state: fullState(bot, eye, view.blocks.map((b) => ({ name: b.name, light: b.light, raw: b.raw, distance: b.distance, told: frame.print(b, feet) })), seen.length) };
      const dark = Math.round((100 * view.darkRays) / view.rays);
      if (dark > 0) out.push(`Too dark to make out: ${dark}% of the view.`);
      return out.join("\n");
    },
  };

  const holdKeys: Tool = {
    name: "hold_keys",
    description: "Hold movement keys for a number of game ticks, then release them.",
    schema: {
      keys: z.array(z.enum(["forward", "back", "left", "right", "jump", "sneak", "sprint"])).min(1),
      ticks: z.number().int().min(1).max(100).describe(TICKS),
    },
    handler: async ({ keys, ticks }, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      const from = clonePos(feetOf(bot));
      try {
        for (const k of keys) bot.setControlState(k, true);
        await bot.waitForTicks(ticks);
      } finally {
        for (const k of keys) bot.setControlState(k, false);
      }
      return moved(ctx, from);
    },
  };

  const walkTo: Tool = {
    name: "walk_to",
    description: "Walk in a straight line to a spot you can see.",
    schema: { spot },
    handler: async (args, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      const cell = spotCell(ctx, args.spot);
      const below = { ...cell, y: cell.y - 1 };
      const eye = eyeOf(bot);
      const h = headingOf(bot);
      const world = makeWorld(bot);
      const aim = centre(cell);
      const floorCentre = centre(below);
      const inFront = inView(eye, h.yaw, h.pitch, aim) || inView(eye, h.yaw, h.pitch, floorCentre);
      if (!inFront || !(canSeeCell(world, eye, cell) || canSeeCell(world, eye, below))) return "That spot is not in view.";

      const from = clonePos(feetOf(bot));
      const flat = () => Math.hypot(aim.x - bot.entity.position.x, aim.z - bot.entity.position.z);
      let verdict = "Stopped: still walking after 200 ticks.";
      let mark = clonePos(feetOf(bot));
      let markTick = 0;
      try {
        bot.setControlState("forward", true);
        for (let t = 0; t < 200; t++) {
          if (bot.health <= 0) {
            verdict = "Stopped: you died.";
            break;
          }
          if (flat() < 0.4) {
            verdict = "Arrived.";
            break;
          }
          const p = bot.entity.position;
          const toward = headingTo({ x: p.x, y: 0, z: p.z }, { x: aim.x, y: 0, z: aim.z });
          bot.look(-toward.yaw * RAD, 0, true).catch(() => {});
          bot.setControlState("jump", bot.entity.onGround && (bot.entity as any).isCollidedHorizontally);
          await bot.waitForTicks(1);
          const now = bot.entity.position;
          if (Math.hypot(now.x - mark.x, now.z - mark.z) >= 0.05) {
            mark = clonePos(now);
            markTick = t;
          } else if (t - markTick >= 20) {
            verdict = "Stopped: something is in the way.";
            break;
          }
        }
        if (verdict.startsWith("Stopped: still") && flat() < 0.4) verdict = "Arrived.";
      } finally {
        bot.setControlState("forward", false);
        bot.setControlState("jump", false);
      }
      return `${verdict} ${moved(ctx, from)}`;
    },
  };

  const dig: Tool = {
    name: "dig",
    description: "Dig one block within reach with the held item.",
    schema: { spot },
    handler: async (args, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      const cell = spotCell(ctx, args.spot);
      const world = makeWorld(bot);
      const here = world.voxel(cell.x, cell.y, cell.z);
      if (!here || here.air) return "Nothing is there.";
      const eye = eyeOf(bot);
      if (distance(eye, centre(cell)) > VIEW.reach) return "Out of reach.";
      if (!canSeeCell(world, eye, cell, VIEW.reach + 1)) return "Something is in the way.";
      const block = bot.blockAt(new Vec3(cell.x, cell.y, cell.z));
      if (!block) return "Nothing is there.";
      try {
        const result = await Promise.race([
          bot.dig(block).then(() => "done"),
          bot.waitForTicks(600).then(() => "late"),
        ]);
        if (result === "late") {
          bot.stopDigging();
          return "Not broken after 600 ticks.";
        }
        return `Dug ${here.name}.`;
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause);
      }
    },
  };

  const place: Tool = {
    name: "place",
    description: "Place the held block against a face of a block within reach.",
    schema: { against: spot, face: z.enum(["top", "bottom", "north", "south", "east", "west"]) },
    handler: async (args, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      const held = bot.heldItem;
      if (!held) return "Your hand is empty.";
      const cell = spotCell(ctx, args.against);
      const world = makeWorld(bot);
      const here = world.voxel(cell.x, cell.y, cell.z);
      if (!here || here.air) return "Nothing is there to place against.";
      const f = FACES[args.face]!;
      // A point just outside the face, so a ray to it is not stopped by the block itself.
      const aim = {
        x: cell.x + 0.5 + f.x * 0.51,
        y: cell.y + 0.5 + f.y * 0.51,
        z: cell.z + 0.5 + f.z * 0.51,
      };
      const eye = eyeOf(bot);
      if (distance(eye, aim) > VIEW.reach) return "Out of reach.";
      if (!canSeePoint(world, eye, aim, VIEW.reach + 1)) return "Something is in the way.";
      const block = bot.blockAt(new Vec3(cell.x, cell.y, cell.z));
      if (!block) return "Nothing is there to place against.";
      const name = held.name;
      try {
        await bot.placeBlock(block, new Vec3(f.x, f.y, f.z));
        return `Placed ${name}.`;
      } catch (cause) {
        return `Not placed: ${cause instanceof Error ? cause.message : String(cause)}`;
      }
    },
  };

  const swing: Tool = {
    name: "swing",
    description: "Swing the held item once. It hits what is at the crosshair within reach.",
    schema: { at: spot.optional() },
    handler: async ({ at }, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      if (at) await faceThenWait(bot, frame.toWorld(at, feetOf(bot)).point);
      const e = bot.entityAtCursor(3);
      if (e) {
        bot.attack(e);
        return `Hit ${entityName(e)}.`;
      }
      bot.swingArm(undefined);
      return "Swung at nothing.";
    },
  };

  const use: Tool = {
    name: "use",
    description: "Right-click with the held item, held for a number of game ticks.",
    schema: { at: spot.optional(), ticks: z.number().int().min(1).max(200).default(1).describe(TICKS) },
    handler: async ({ at, ticks = 1 }, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      if (at) await faceThenWait(bot, frame.toWorld(at, feetOf(bot)).point);

      // As the game does: an entity under the crosshair first, then a block, then the item itself.
      const e = bot.entityAtCursor(3);
      if (e) {
        await bot.activateEntity(e);
        if (await waitForWindow(bot, 10)) return describeWindow(bot.currentWindow);
        return `Used on ${entityName(e)}.`;
      }

      const world = makeWorld(bot);
      const h = headingOf(bot);
      const hit = crosshair(world, eyeOf(bot), h.yaw, h.pitch);
      if (hit) {
        const pos = new Vec3(hit.x, hit.y, hit.z);
        const block = bot.blockAt(pos);
        if (block) {
          const heldBefore = bot.heldItem ? `${bot.heldItem.name}x${bot.heldItem.count}` : "";
          const stateBefore = bot.world.getBlockStateId(pos);
          await bot.activateBlock(block);
          if (await waitForWindow(bot, 10)) return describeWindow(bot.currentWindow);
          await bot.waitForTicks(4);
          const heldAfter = bot.heldItem ? `${bot.heldItem.name}x${bot.heldItem.count}` : "";
          if (heldAfter !== heldBefore || bot.world.getBlockStateId(pos) !== stateBefore) return `Used on ${hit.name}.`;
        }
      }

      const item = bot.heldItem;
      if (!item) return "Nothing happened.";
      bot.activateItem();
      await bot.waitForTicks(ticks);
      if (bot.usingHeldItem) bot.deactivateItem();
      return `Used ${item.name} for ${ticks} ticks.`;
    },
  };

  const equip: Tool = {
    name: "equip",
    description: "Hold or wear an item you carry, or empty that place.",
    schema: {
      to: z.enum(["hand", "off-hand", "head", "torso", "legs", "feet"]),
      item: z.string().optional().describe("Item name. Leave out to empty that place."),
    },
    handler: async ({ to, item }, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      try {
        if (item === undefined) {
          await bot.unequip(to);
          return `Emptied ${to}.`;
        }
        const have = bot.inventory.items().find((i) => i.name === item);
        if (!have) return `You do not carry ${item}.`;
        await bot.equip(have, to);
        return `Equipped ${item}.`;
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause);
      }
    },
  };

  const craft: Tool = {
    name: "craft",
    description: "Craft one recipe from what you carry.",
    schema: {
      item: z.string(),
      count: z.number().int().min(1).max(64).default(1).describe("How many times to make the recipe."),
    },
    handler: async ({ item, count = 1 }, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      const id = bot.registry.itemsByName[item]?.id;
      if (id === undefined) return `No item is called ${item}.`;
      const world = makeWorld(bot);
      const eye = eyeOf(bot);
      const base = cellOf(eye);
      let table: ReturnType<Bot["blockAt"]> = null;
      let best = Infinity;
      for (let dx = -5; dx <= 5; dx++)
        for (let dy = -5; dy <= 5; dy++)
          for (let dz = -5; dz <= 5; dz++) {
            const c = { x: base.x + dx, y: base.y + dy, z: base.z + dz };
            const d = distance(eye, centre(c));
            if (d > VIEW.reach || d >= best) continue;
            if (world.voxel(c.x, c.y, c.z)?.name !== "crafting_table") continue;
            if (!canSeeCell(world, eye, c)) continue;
            best = d;
            table = bot.blockAt(new Vec3(c.x, c.y, c.z));
          }
      const recipes = bot.recipesFor(id, null, 1, table ?? null);
      if (recipes.length === 0) return `You cannot craft ${item} here with what you carry.`;
      try {
        await bot.craft(recipes[0]!, count, table ?? undefined);
        return `Crafted ${item}.`;
      } catch (cause) {
        return `Not crafted: ${cause instanceof Error ? cause.message : String(cause)}`;
      }
    },
  };

  const drop: Tool = {
    name: "drop",
    description: "Drop items you carry.",
    schema: { item: z.string(), count: z.number().int().min(1).max(64).default(1) },
    handler: async ({ item, count = 1 }, ctx) => {
      const { bot } = ctx;
      closeWindow(bot);
      const id = bot.registry.itemsByName[item]?.id;
      if (id === undefined) return `No item is called ${item}.`;
      try {
        await bot.toss(id, null, count);
        return `Dropped ${count} ${item}.`;
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause);
      }
    },
  };

  const moveItem: Tool = {
    name: "move_item",
    description: "Move items between slots of the open window.",
    schema: {
      from_slot: z.number().int(),
      to_slot: z.number().int(),
      count: z.number().int().min(1).optional(),
    },
    handler: async ({ from_slot, to_slot, count }, ctx) => {
      const { bot } = ctx;
      const win: any = bot.currentWindow;
      if (!win) return "No window is open.";
      const out: string[] = [];
      try {
        const stack = win.slots[from_slot];
        if (count === undefined || (stack && count >= stack.count)) {
          await bot.clickWindow(from_slot, 0, 0);
          await bot.clickWindow(to_slot, 0, 0);
        } else {
          await bot.clickWindow(from_slot, 0, 0);
          for (let i = 0; i < count; i++) await bot.clickWindow(to_slot, 1, 0);
          await bot.clickWindow(from_slot, 0, 0);
        }
        const rest = win.selectedItem;
        if (rest) {
          let free = -1;
          for (let n = win.inventoryStart; n < win.inventoryEnd; n++) {
            if (!win.slots[n]) {
              free = n;
              break;
            }
          }
          if (free >= 0) {
            const name = rest.name;
            const n = rest.count;
            await bot.clickWindow(free, 0, 0);
            out.push(`Put ${name} x${n} from your hand into slot ${free}.`);
          } else {
            out.push(`Your hand holds ${rest.name} x${rest.count}.`);
          }
        }
      } catch (cause) {
        out.push(cause instanceof Error ? cause.message : String(cause));
      }
      out.push(describeWindow(win));
      return out.join("\n");
    },
  };

  const status: Tool = {
    name: "status",
    description: "Report health, hunger, time and what you carry.",
    schema: {},
    handler: async (_args, ctx) => {
      const { bot } = ctx;
      const out = [`Health ${half(bot.health)}/20. Hunger ${Math.round(bot.food)}/20.`];
      if (bot.oxygenLevel < 20) out.push(`Air ${bot.oxygenLevel}/20.`);
      out.push(`Time ${clock(bot.time.timeOfDay ?? 0)}.`);
      const held = bot.heldItem;
      out.push(held ? `Holding ${held.name} x${held.count}.` : "Holding nothing.");
      const worn = (
        [
          ["head", 5],
          ["torso", 6],
          ["legs", 7],
          ["feet", 8],
          ["off-hand", 45],
        ] as const
      )
        .map(([place, slot]) => [place, bot.inventory.slots[slot]] as const)
        .filter(([, item]) => item)
        .map(([place, item]) => `${place} ${item!.name}`);
      if (worn.length > 0) out.push(`Wearing: ${worn.join(", ")}.`);
      const totals = new Map<string, number>();
      for (const item of bot.inventory.items()) totals.set(item.name, (totals.get(item.name) ?? 0) + item.count);
      out.push(
        totals.size > 0
          ? `Carrying: ${[...totals].map(([name, n]) => `${name} x${n}`).join(", ")}.`
          : "Carrying nothing.",
      );
      if (frame.on) {
        const p = bot.entity.position;
        out.push(`Position ${frame.print(p, p, true)}.`);
      }
      return out.join("\n");
    },
  };

  const chat: Tool = {
    name: "chat",
    description: "Send a chat message.",
    schema: { text: z.string().min(1).max(256) },
    handler: async ({ text }, ctx) => {
      if (text.startsWith("/")) return "Commands are not available.";
      ctx.senses.noteSent(text);
      ctx.bot.chat(text);
      return "Sent.";
    },
  };

  return [look, holdKeys, walkTo, dig, place, swing, use, equip, craft, drop, moveItem, status, chat];
}
