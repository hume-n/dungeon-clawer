import { expect, test } from "bun:test";
import { clock, describeWindow, makeTools, type Context, type Tool } from "./body.js";
import { makeFrame } from "./frame.js";

const AIR = 0;
const STONE = 1;

/** A flat world: stone up to y=63, air above, full light; `extra` adds stone blocks. */
function fakeBot(extra: [number, number, number][] = []) {
  const solid = new Set(extra.map((c) => c.join(",")));
  const id = (p: { x: number; y: number; z: number }) =>
    p.y <= 63 || solid.has(`${p.x},${p.y},${p.z}`) ? STONE : AIR;
  const calls: string[] = [];
  const keys = new Set<string>();
  const bot: any = {
    entity: { position: { x: 0.5, y: 64, z: 0.5 }, yaw: 0, pitch: 0, eyeHeight: 1.62, onGround: true, isCollidedHorizontally: false },
    health: 20,
    food: 20,
    oxygenLevel: 20,
    game: { dimension: "overworld" },
    time: { timeOfDay: 6000, age: 100 },
    registry: {
      blocksByStateId: { [AIR]: { name: "air", boundingBox: "empty" }, [STONE]: { name: "stone", boundingBox: "block" } },
      itemsByName: { stick: { id: 7 } },
    },
    world: {
      getColumnAt: () => ({}),
      getBlockStateId: (p: any) => id(p),
      getBlockLight: () => 0,
      getSkyLight: () => 15,
    },
    entities: {},
    heldItem: null,
    currentWindow: null,
    inventory: { items: () => [], slots: [] },
    calls,
    keys,
    look: async (yaw: number, pitch: number) => {
      bot.entity.yaw = yaw;
      bot.entity.pitch = pitch;
    },
    waitForTicks: async (n = 1) => {
      // forward moves 0.2 blocks a tick, along the heading
      for (let i = 0; i < n && keys.has("forward"); i++) {
        bot.entity.position.x += -Math.sin(bot.entity.yaw) * 0.2;
        bot.entity.position.z += -Math.cos(bot.entity.yaw) * 0.2;
      }
    },
    setControlState: (k: string, on: boolean) => void (on ? keys.add(k) : keys.delete(k)),
    closeWindow: () => calls.push("closeWindow"),
    blockAt: (p: any) => ({ name: id(p) === STONE ? "stone" : "air", position: p }),
    dig: async () => void calls.push("dig"),
    placeBlock: async () => void calls.push("placeBlock"),
    clickWindow: async (slot: number, button: number) => void calls.push(`click ${slot} ${button}`),
  };
  return bot;
}

function setup(extra: [number, number, number][] = [], on = false) {
  const bot = fakeBot(extra);
  const frame = makeFrame(on);
  const tools = new Map(makeTools(frame).map((t) => [t.name, t] as [string, Tool]));
  const ctx = { bot, frame, senses: { take: () => "", noteSent: () => {}, deaths: 0 } } as unknown as Context;
  const run = (name: string, args: any = {}) => tools.get(name)!.handler(args, ctx);
  return { bot, run };
}

test("clock: tick 0 is 06:00", () => {
  expect(clock(0)).toBe("06:00");
  expect(clock(6000)).toBe("12:00");
  expect(clock(18000)).toBe("00:00");
  expect(clock(23999)).toBe("05:59");
});

test("status lines", async () => {
  const { bot, run } = setup();
  bot.health = 17.3;
  bot.heldItem = { name: "stick", count: 3 };
  bot.inventory.items = () => [
    { name: "oak_log", count: 12 },
    { name: "stick", count: 4 },
    { name: "oak_log", count: 5 },
  ];
  bot.inventory.slots[5] = { name: "iron_helmet" };
  expect(await run("status")).toBe(
    "Health 17.5/20. Hunger 20/20.\nTime 12:00.\nHolding stick x3.\nWearing: head iron_helmet.\nCarrying: oak_log x17, stick x4.",
  );
  bot.oxygenLevel = 11;
  bot.heldItem = null;
  bot.inventory.items = () => [];
  bot.inventory.slots[5] = null;
  expect(await run("status")).toBe(
    "Health 17.5/20. Hunger 20/20.\nAir 11/20.\nTime 12:00.\nHolding nothing.\nCarrying nothing.",
  );
});

test("status shows the position only when the switch is on", async () => {
  expect((await setup([], false).run("status")).includes("Position")).toBe(false);
  expect(await setup([], true).run("status")).toContain("\nPosition (0.5, 64.0, 0.5).");
});

test("window listing: container slots all, then only your non-empty slots", () => {
  const slots = Array.from({ length: 6 }, () => null) as any[];
  slots[0] = { name: "coal", count: 3 };
  slots[3] = { name: "apple", count: 1 };
  slots[5] = { name: "stick", count: 8 };
  const win = { type: "minecraft:generic_9x1", inventoryStart: 2, inventoryEnd: 6, slots };
  expect(describeWindow(win)).toBe(
    "Window: minecraft:generic_9x1\nslot 0: coal x3\nslot 1: empty\nYour slots:\nslot 3: apple x1\nslot 5: stick x8",
  );
});

test("look: facing, legend, crosshair, blocks; the two ways of aiming do not mix", async () => {
  const { run } = setup([[0, 64, -3]]);
  const out = await run("look", { yaw: 0, pitch: -10 });
  const lines = out.split("\n");
  expect(lines[0]).toBe("Facing yaw 0, pitch -10.");
  expect(lines[1]).toBe("Positions are (east, up, south) in blocks from where your feet are now.");
  expect(lines[2]).toMatch(/^Crosshair: (stone \(.*\)\.|nothing within reach\.)$/);
  expect(out).toContain("\nBlocks:\nstone x");
  expect(await run("look", { yaw: 10, at: { east: 0, up: 0, south: -3 } })).toBe("Give yaw and pitch, or at, not both.");
  expect(await run("look", { yaw: 0, pitch: 0, kind: "gold_block" })).toContain("\nNo gold_block in view.");
});

test("walk_to refuses a spot behind the head, and a spot hidden by a wall", async () => {
  const { run } = setup();
  expect(await run("walk_to", { spot: { east: 0, up: 0, south: 5 } })).toBe("That spot is not in view.");
  const wall: [number, number, number][] = [];
  for (let x = -3; x <= 3; x++) for (let y = 64; y <= 68; y++) wall.push([x, y, -1]);
  const walled = setup(wall);
  expect(await walled.run("walk_to", { spot: { east: 0, up: 0, south: -4 } })).toBe("That spot is not in view.");
});

test("walk_to a visible spot: arrives and says how far it moved", async () => {
  const { bot, run } = setup();
  const out = await run("walk_to", { spot: { east: 0, up: 0, south: -3 } });
  expect(out).toMatch(/^Arrived\. Moved \(0\.0, 0\.0, -2\.\d\)\.$/);
  expect(bot.keys.size).toBe(0);
});

test("walk_to gives up when nothing moves", async () => {
  const { bot, run } = setup();
  bot.waitForTicks = async () => {};
  expect(await run("walk_to", { spot: { east: 0, up: 0, south: -3 } })).toBe(
    "Stopped: something is in the way. Did not move.",
  );
});

test("hold_keys moves, releases the keys, and says so", async () => {
  const { bot, run } = setup();
  bot.entity.yaw = Math.PI; // facing south
  const out = await run("hold_keys", { keys: ["forward", "sprint"], ticks: 10 });
  expect(out).toBe("Moved (0.0, 0.0, 2.0).");
  expect(bot.keys.size).toBe(0);
  expect(await run("hold_keys", { keys: ["jump"], ticks: 3 })).toBe("Did not move.");
});

test("dig refusals and success", async () => {
  const wall: [number, number, number][] = [];
  for (let x = -3; x <= 3; x++) for (let y = 64; y <= 68; y++) wall.push([x, y, -1]);
  wall.push([0, 64, -3]);
  const { bot, run } = setup(wall);
  expect(await run("dig", { spot: { east: 0, up: 1, south: 1 } })).toBe("Nothing is there.");
  expect(await run("dig", { spot: { east: 0, up: -1, south: -10 } })).toBe("Out of reach.");
  expect(await run("dig", { spot: { east: 0, up: 0, south: -3 } })).toBe("Something is in the way.");
  expect(await run("dig", { spot: { east: 0, up: -1, south: 0 } })).toBe("Dug stone.");
  expect(bot.calls).toContain("dig");
});

test("dig stops after 600 ticks", async () => {
  const { bot, run } = setup();
  bot.dig = () => new Promise(() => {});
  bot.waitForTicks = async () => {};
  bot.stopDigging = () => bot.calls.push("stopDigging");
  expect(await run("dig", { spot: { east: 0, up: -1, south: 0 } })).toBe("Not broken after 600 ticks.");
  expect(bot.calls).toContain("stopDigging");
});

test("place refusals and success", async () => {
  const { bot, run } = setup();
  const against = { east: 0, up: -1, south: 0 };
  expect(await run("place", { against, face: "top" })).toBe("Your hand is empty.");
  bot.heldItem = { name: "dirt", count: 4 };
  expect(await run("place", { against: { east: 0, up: 1, south: 1 }, face: "top" })).toBe(
    "Nothing is there to place against.",
  );
  expect(await run("place", { against: { east: 0, up: -1, south: -10 }, face: "top" })).toBe("Out of reach.");
  expect(await run("place", { against, face: "top" })).toBe("Placed dirt.");
  bot.placeBlock = async () => Promise.reject(new Error("blockUpdate did not fire"));
  expect(await run("place", { against, face: "top" })).toBe("Not placed: blockUpdate did not fire");
});

test("move_item: no window; whole stack; part of a stack", async () => {
  const { bot, run } = setup();
  expect(await run("move_item", { from_slot: 0, to_slot: 1 })).toBe("No window is open.");
  const slots: any[] = [{ name: "coal", count: 5 }, null, null, null];
  bot.currentWindow = { type: "minecraft:generic_9x1", inventoryStart: 2, inventoryEnd: 4, slots, selectedItem: null };
  const whole = await run("move_item", { from_slot: 0, to_slot: 1 });
  expect(bot.calls).toEqual(["click 0 0", "click 1 0"]);
  expect(whole.startsWith("Window: minecraft:generic_9x1\nslot 0: coal x5")).toBe(true);
  bot.calls.length = 0;
  await run("move_item", { from_slot: 0, to_slot: 1, count: 2 });
  expect(bot.calls).toEqual(["click 0 0", "click 1 1", "click 1 1", "click 0 0"]);
});

test("move_item puts a leftover from the cursor into the first empty slot of yours", async () => {
  const { bot, run } = setup();
  bot.currentWindow = {
    type: "t",
    inventoryStart: 1,
    inventoryEnd: 3,
    slots: [null, { name: "dirt", count: 1 }, null],
    selectedItem: { name: "coal", count: 2 },
  };
  const out = await run("move_item", { from_slot: 0, to_slot: 0 });
  expect(out.split("\n")[0]).toBe("Put coal x2 from your hand into slot 2.");
  expect(bot.calls.at(-1)).toBe("click 2 0");
});

test("chat: commands are refused, text is sent", async () => {
  const { bot, run } = setup();
  const said: string[] = [];
  bot.chat = (t: string) => said.push(t);
  expect(await run("chat", { text: "/gamemode creative" })).toBe("Commands are not available.");
  expect(await run("chat", { text: "hello" })).toBe("Sent.");
  expect(said).toEqual(["hello"]);
});

test("acts that need an open window closed close it first", async () => {
  const { bot, run } = setup();
  bot.currentWindow = { type: "t", inventoryStart: 0, inventoryEnd: 0, slots: [] };
  await run("hold_keys", { keys: ["jump"], ticks: 1 });
  expect(bot.calls).toContain("closeWindow");
});
