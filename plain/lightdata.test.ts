import { describe, expect, test } from "bun:test";
import minecraftData from "minecraft-data";
import { Vec3 } from "vec3";
import prismarineChunk from "prismarine-chunk";
import { changesLight, makeOptics, propsOf, unscrambleX, type Registry } from "./lightdata.ts";

const reg = minecraftData("1.21.4") as any;
const optics = makeOptics(reg as Registry);
const first = (name: string) => reg.blocksByName[name].minStateId as number;
/** The state id of a block with these properties set (the rest at their first value). */
function stateWith(name: string, want: Record<string, string | boolean>): number {
  const b = reg.blocksByName[name];
  for (let id = b.minStateId; id <= b.maxStateId; id++) {
    const p = propsOf(b, id);
    if (Object.entries(want).every(([k, v]) => p[k] === v)) return id;
  }
  throw new Error(`no state of ${name} with ${JSON.stringify(want)}`);
}

describe("what the registry says, and where it is wrong", () => {
  test("torches and lava, where the registry is right", () => {
    expect(optics.emit(first("torch"))).toBe(14);
    expect(optics.emit(first("wall_torch"))).toBe(14);
    expect(optics.emit(first("lava"))).toBe(15);
    expect(optics.emit(first("lantern"))).toBe(15);
    expect(optics.emit(first("magma_block"))).toBe(3);
    expect(optics.emit(first("stone"))).toBe(0);
    expect(optics.emit(first("air"))).toBe(0);
  });
  test("glow lichen glows at 7 (the registry says 0)", () => {
    expect(reg.blocksByName.glow_lichen.emitLight).toBe(0);
    expect(optics.emit(first("glow_lichen"))).toBe(7);
  });
  test("a furnace gives light only when lit", () => {
    expect(optics.emit(stateWith("furnace", { lit: true }))).toBe(13);
    expect(optics.emit(stateWith("furnace", { lit: false }))).toBe(0);
    expect(optics.emit(stateWith("smoker", { lit: true }))).toBe(13);
    expect(optics.emit(stateWith("blast_furnace", { lit: false }))).toBe(0);
  });
  test("a redstone torch, a campfire and a lamp give light only when lit", () => {
    expect(optics.emit(stateWith("redstone_torch", { lit: true }))).toBe(7);
    expect(optics.emit(stateWith("redstone_torch", { lit: false }))).toBe(0);
    expect(optics.emit(stateWith("redstone_wall_torch", { lit: false }))).toBe(0);
    expect(optics.emit(stateWith("campfire", { lit: true }))).toBe(15);
    expect(optics.emit(stateWith("campfire", { lit: false }))).toBe(0);
    expect(optics.emit(stateWith("redstone_lamp", { lit: true }))).toBe(15);
    expect(optics.emit(stateWith("redstone_lamp", { lit: false }))).toBe(0);
  });
  test("candles give three for each candle, only when lit", () => {
    expect(optics.emit(stateWith("candle", { lit: true, candles: "1" }))).toBe(3);
    expect(optics.emit(stateWith("red_candle", { lit: true, candles: "4" }))).toBe(12);
    expect(optics.emit(stateWith("candle", { lit: false, candles: "4" }))).toBe(0);
  });
  test("light blocks give their level; sea pickles only in water; berries 14", () => {
    expect(optics.emit(stateWith("light", { level: "11" }))).toBe(11);
    expect(optics.emit(stateWith("sea_pickle", { pickles: "2", waterlogged: true }))).toBe(9);
    expect(optics.emit(stateWith("sea_pickle", { pickles: "2", waterlogged: false }))).toBe(0);
    expect(optics.emit(stateWith("cave_vines", { berries: true }))).toBe(14);
    expect(optics.emit(stateWith("cave_vines", { berries: false }))).toBe(0);
  });
  test("what blocks take away comes from the registry", () => {
    expect(optics.filter(first("stone"))).toBe(15);
    expect(optics.filter(first("glass"))).toBe(0);
    expect(optics.filter(first("water"))).toBe(1);
    expect(optics.filter(first("oak_leaves"))).toBe(1);
  });
  test("the state decode agrees with prismarine-block's own", async () => {
    const PB = (await import("prismarine-block")).default("1.21.4") as any;
    for (const name of ["furnace", "candle", "sea_pickle", "campfire", "light", "copper_bulb"]) {
      const b = reg.blocksByName[name];
      for (let id = b.minStateId; id <= Math.min(b.maxStateId, b.minStateId + 40); id++) {
        const theirs = PB.fromStateId(id, 0).getProperties();
        const ours = propsOf(b, id);
        for (const k of Object.keys(ours)) expect(String(ours[k])).toBe(String(theirs[k]));
      }
    }
  });
  test("a light-neutral change (same emit, same filter) is told apart from one that matters", () => {
    expect(changesLight(optics, first("stone"), first("dirt"))).toBe(false); // both opaque, both dark
    expect(changesLight(optics, first("air"), first("air"))).toBe(false);
    expect(changesLight(optics, stateWith("wheat", { age: "2" }), stateWith("wheat", { age: "5" }))).toBe(false);
    expect(changesLight(optics, first("air"), first("torch"))).toBe(true);
    expect(changesLight(optics, first("stone"), first("air"))).toBe(true);
    expect(changesLight(optics, first("air"), first("water"))).toBe(true); // water takes 1 away
    expect(changesLight(optics, stateWith("furnace", { lit: false }), stateWith("furnace", { lit: true }))).toBe(true);
  });
});

describe("the game's stored light as mineflayer reads it", () => {
  test("unscrambleX swaps cells inside a row of 16 and swapping twice gives the cell back", () => {
    expect(unscrambleX(6)).toBe(8);
    expect(unscrambleX(8)).toBe(6);
    expect(unscrambleX(0)).toBe(14);
    expect(unscrambleX(1)).toBe(15);
    expect(unscrambleX(86)).toBe(88); // 86 is position 6 of its row (80..95)
    expect(unscrambleX(-10)).toBe(-8); // -10 is position 6 of the row -16..-1
    for (let x = -40; x < 40; x++) expect(unscrambleX(unscrambleX(x))).toBe(x);
  });
  test("prismarine-chunk reads a light section scrambled along x, and reading at unscrambleX(x) gives the true value", () => {
    const Chunk = prismarineChunk("1.21.4") as any;
    const chunk = new Chunk({ minY: -64, worldHeight: 384 });
    const truth = (x: number, y: number, z: number) => (x + 3 * z + 5 * y) % 16;
    // A section's light as the game sends it: 2048 bytes, two cells to a byte, the first cell in the low half.
    const buf = Buffer.alloc(2048);
    for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const i = (y << 8) | (z << 4) | x;
      buf[i >> 1] = (buf[i >> 1]! & (i & 1 ? 0x0f : 0xf0)) | (truth(x, y, z) << (i & 1 ? 4 : 0));
    }
    // Light section 5 (the first is the extra one below the world) is the world section holding y 0..15.
    chunk.loadParsedLight([], [buf], [[0, 0]], [[0, 32]], [[0, 0]], [[0, 0]]);
    let raw = 0, fixed = 0;
    for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      if (chunk.getBlockLight(new Vec3(x, y, z)) === truth(x, y, z)) raw++;
      if (chunk.getBlockLight(new Vec3(unscrambleX(x), y, z)) === truth(x, y, z)) fixed++;
    }
    expect(fixed).toBe(4096);
    expect(raw).toBeLessThan(1000); // the plain read is wrong almost everywhere
  });
});

