import { describe, expect, test } from "bun:test";
import { makeLight, type LightSource } from "./light.ts";

type Cell = { emit: number; filter: number };
const AIR: Cell = { emit: 0, filter: 0 };
const STONE: Cell = { emit: 0, filter: 15 };
const TORCH: Cell = { emit: 14, filter: 0 };
const k3 = (x: number, y: number, z: number) => `${x},${y},${z}`;

/** A made-up world: stone ground up to y = 9, air above, edits on top. Chunks within `reach` of 0,0 are loaded. */
function makeWorld(opts: { minY?: number; height?: number; sky?: boolean; reach?: number; storedBlock?: (x: number, y: number, z: number) => number } = {}) {
  const minY = opts.minY ?? 0;
  const height = opts.height ?? 32;
  const edits = new Map<string, Cell>();
  const cell = (x: number, y: number, z: number): Cell => edits.get(k3(x, y, z)) ?? (y <= 9 ? STONE : AIR);
  const src: LightSource = {
    minY: () => minY,
    height: () => height,
    hasSky: () => opts.sky ?? true,
    loaded: (cx, cz) => Math.abs(cx) <= (opts.reach ?? 4) && Math.abs(cz) <= (opts.reach ?? 4),
    emit: (x, y, z) => cell(x, y, z).emit,
    filter: (x, y, z) => cell(x, y, z).filter,
    storedBlock: (x, y, z) => opts.storedBlock?.(x, y, z) ?? 0,
    // What the game sent when the chunk loaded: daylight over the open ground.
    storedSky: (_x, y) => (y >= 10 ? 15 : 0),
  };
  const set = (x: number, y: number, z: number, c: Cell | null) => (c ? edits.set(k3(x, y, z), c) : edits.delete(k3(x, y, z)));
  return { src, set, edits };
}

/** A stone room: shell x 2..8, y 10..14, z 2..8. Interior x 3..7, y 11..13, z 3..7. */
function shutRoom(w: ReturnType<typeof makeWorld>) {
  for (let x = 2; x <= 8; x++) for (let y = 10; y <= 14; y++) for (let z = 2; z <= 8; z++) {
    const inside = x >= 3 && x <= 7 && y >= 11 && y <= 13 && z >= 3 && z <= 7;
    w.set(x, y, z, inside ? null : STONE);
  }
}

describe("block light from a torch", () => {
  test("in a sealed room it falls off one a block: 14 at the torch, 13 next to it, 12 two away", () => {
    const w = makeWorld();
    shutRoom(w);
    w.set(5, 11, 5, TORCH);
    const light = makeLight(w.src);
    light.noteChange(5, 11, 5);
    expect(light.lightAt(5, 11, 5)!.block).toBe(14);
    expect(light.lightAt(6, 11, 5)!.block).toBe(13);
    expect(light.lightAt(7, 11, 5)!.block).toBe(12);
    expect(light.lightAt(7, 12, 6)!.block).toBe(14 - 4);
    // Walls take it all: a stone cell holds 0.
    expect(light.lightAt(8, 11, 5)!.block).toBe(0);
  });
  test("around a corner it follows the path, not the straight line", () => {
    const w = makeWorld();
    shutRoom(w);
    // A partition at x = 5 over z 3..6, leaving a gap at z = 7.
    for (let y = 11; y <= 13; y++) for (let z = 3; z <= 6; z++) w.set(5, y, z, STONE);
    w.set(4, 11, 3, TORCH);
    const light = makeLight(w.src);
    light.noteChange(4, 11, 3);
    // (4,11,3) -> (4,11,7) is 4 steps, -> (6,11,7) is 2 more, -> (6,11,3) is 4 more: 10 steps. Straight line would be 2.
    expect(light.lightAt(6, 11, 3)!.block).toBe(14 - 10);
    expect(light.lightAt(3, 11, 3)!.block).toBe(13);
  });
  test("removing the torch returns the room to dark", () => {
    const w = makeWorld();
    shutRoom(w);
    w.set(5, 11, 5, TORCH);
    const light = makeLight(w.src);
    light.noteChange(5, 11, 5);
    expect(light.lightAt(6, 11, 5)!.block).toBe(13);
    w.set(5, 11, 5, null);
    light.noteChange(5, 11, 5);
    expect(light.lightAt(6, 11, 5)!.block).toBe(0);
    expect(light.lightAt(5, 11, 5)!.block).toBe(0);
  });
  test("a glass cell lets light through at the usual cost, water costs one a block", () => {
    const w = makeWorld();
    w.set(0, 12, 0, TORCH);
    w.set(1, 12, 0, { emit: 0, filter: 0 });
    w.set(2, 12, 0, { emit: 0, filter: 3 });
    const light = makeLight(w.src);
    light.noteChange(0, 12, 0);
    expect(light.lightAt(1, 12, 0)!.block).toBe(13);
    expect(light.lightAt(2, 12, 0)!.block).toBe(13 - 3);
  });
  test("a lit block that is itself opaque keeps its own light", () => {
    const w = makeWorld();
    w.set(0, 12, 0, { emit: 15, filter: 15 });
    const light = makeLight(w.src);
    light.noteChange(0, 12, 0);
    expect(light.lightAt(0, 12, 0)!.block).toBe(15);
    expect(light.lightAt(1, 12, 0)!.block).toBe(14);
  });
});

describe("sky light", () => {
  test("open ground is 15 above it and 0 inside the stone", () => {
    const w = makeWorld();
    const light = makeLight(w.src);
    light.noteChange(0, 12, 0);
    expect(light.lightAt(12, 10, 12)!.sky).toBe(15);
    expect(light.lightAt(12, 31, 12)!.sky).toBe(15);
    expect(light.lightAt(12, 5, 12)!.sky).toBe(0);
  });
  test("sealing a room that was open to the sky makes it dark inside; outside ground stays 15", () => {
    const w = makeWorld();
    const light = makeLight(w.src);
    light.noteChange(5, 11, 5);
    expect(light.lightAt(5, 12, 5)!.sky).toBe(15);
    shutRoom(w);
    for (let x = 2; x <= 8; x++) for (let y = 10; y <= 14; y++) for (let z = 2; z <= 8; z++) light.noteChange(x, y, z);
    for (const [x, y, z] of [[5, 12, 5], [3, 11, 3], [7, 13, 7], [4, 11, 6]] as const) expect(light.lightAt(x, y, z)!.sky).toBe(0);
    expect(light.lightAt(12, 10, 12)!.sky).toBe(15);
    expect(light.lightAt(1, 11, 5)!.sky).toBe(15);
    expect(light.lightAt(9, 11, 5)!.sky).toBe(15);
  });
  test("a leaf (filter 1) dims the column below it and the light goes on from there", () => {
    const w = makeWorld();
    w.set(0, 20, 0, { emit: 0, filter: 1 });
    const light = makeLight(w.src);
    light.noteChange(0, 20, 0);
    expect(light.lightAt(0, 21, 0)!.sky).toBe(15);
    // Its own cell and the ones under it are dimmer than 15 but not dark; the sides get light from the open columns beside them.
    const under = light.lightAt(0, 19, 0)!.sky;
    expect(under).toBeGreaterThan(0);
    expect(under).toBeLessThan(15);
    expect(light.lightAt(1, 19, 0)!.sky).toBe(15);
  });
  test("a room with a one-block hole in the roof is lit by the hole and falls off from it", () => {
    const w = makeWorld();
    shutRoom(w);
    w.set(5, 14, 5, null);
    const light = makeLight(w.src);
    light.noteChange(5, 14, 5);
    expect(light.lightAt(5, 13, 5)!.sky).toBe(15);
    expect(light.lightAt(5, 11, 5)!.sky).toBe(15);
    expect(light.lightAt(6, 11, 5)!.sky).toBe(14);
    expect(light.lightAt(7, 11, 5)!.sky).toBe(13);
  });
  test("with no sky (the Nether, the End) sky light is 0", () => {
    const w = makeWorld({ sky: false });
    const light = makeLight(w.src);
    light.noteChange(0, 12, 0);
    expect(light.lightAt(12, 12, 12)!.sky).toBe(0);
  });
  test("cells below y = 0 work when the world's floor is lower", () => {
    const w = makeWorld({ minY: -64, height: 96 });
    const light = makeLight(w.src);
    light.noteChange(0, 12, 0);
    expect(light.lightAt(3, -64, 3)!.sky).toBe(0);
    expect(light.lightAt(3, 30, 3)!.sky).toBe(15);
    expect(light.lightAt(3, 31, 3)).not.toBeNull();
    expect(light.lightAt(3, 32, 3)).toBeNull(); // 32 -> index 96: one past the top
  });
});

describe("the region", () => {
  test("only the dirty chunk and its eight neighbours are answered; the rest is null", () => {
    const w = makeWorld();
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5); // chunk 0,0
    expect(light.lightAt(5, 12, 5)).not.toBeNull();
    expect(light.lightAt(-16, 12, -16)).not.toBeNull(); // chunk -1,-1
    expect(light.lightAt(31, 12, 31)).not.toBeNull(); // chunk 1,1
    expect(light.lightAt(32, 12, 5)).toBeNull(); // chunk 2,0
    expect(light.lightAt(5, 12, -17)).toBeNull(); // chunk 0,-2
  });
  test("with no change anywhere nothing is overridden", () => {
    const light = makeLight(makeWorld().src);
    expect(light.lightAt(5, 12, 5)).toBeNull();
  });
  test("a torch in the region does not alter light outside it (null there), and light in a neighbour chunk stops where the torch's reach does", () => {
    const w = makeWorld();
    w.set(14, 12, 5, TORCH);
    const light = makeLight(w.src);
    light.noteChange(14, 12, 5);
    expect(light.lightAt(20, 12, 5)!.block).toBe(14 - 6); // chunk 1,0 is lit by it
    expect(light.lightAt(30, 12, 5)!.block).toBe(0); // 16 away: out of reach
    expect(light.lightAt(40, 12, 5)).toBeNull(); // chunk 2: not touched
  });
  test("a lit cell just outside the region seeds its edge: the light carries in with the usual fall-off", () => {
    // Dirty chunk 0,0 -> region x -16..31. Chunk 2 (x 32..47) holds a stored block light of 10 at one cell.
    const w = makeWorld({ storedBlock: (x, y, z) => (x === 32 && y === 12 && z === 5 ? 10 : 0) });
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(31, 12, 5)!.block).toBe(9);
    expect(light.lightAt(30, 12, 5)!.block).toBe(8);
    expect(light.lightAt(31, 12, 6)!.block).toBe(8);
  });
  test("the stored sky light of the outside seeds the edge too", () => {
    // A roof over x 0..60, z -20..40 at y 14. At the region edge (x = 31) the cell beyond (x = 32) has stored sky light 15.
    const w = makeWorld();
    for (let x = 0; x <= 60; x++) for (let z = -20; z <= 40; z++) w.set(x, 14, z, STONE);
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(31, 12, 5)!.sky).toBe(14);
    expect(light.lightAt(30, 12, 5)!.sky).toBe(13);
  });
  test("unloaded chunks contribute nothing and are not answered", () => {
    const w = makeWorld({ reach: 0 });
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(5, 12, 5)).not.toBeNull();
    expect(light.lightAt(20, 12, 5)).toBeNull();
  });
  test("a change in a chunk marks only that chunk's neighbourhood", () => {
    const w = makeWorld();
    const light = makeLight(w.src);
    light.noteChange(-1, 12, 0); // chunk -1,0
    expect(light.lightAt(-30, 12, 5)).not.toBeNull(); // chunk -2
    expect(light.lightAt(15, 12, 5)).not.toBeNull(); // chunk 0
    expect(light.lightAt(16, 12, 5)).toBeNull(); // chunk 1
    expect(light.lightAt(32, 12, 5)).toBeNull(); // chunk 2
  });
});

describe("chunks arriving", () => {
  test("noteChunkLoaded clears the override for that chunk", () => {
    const w = makeWorld();
    shutRoom(w);
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(5, 12, 5)!.sky).toBe(0);
    light.noteChunkLoaded(0, 0);
    expect(light.lightAt(5, 12, 5)).toBeNull();
    expect(light.lightAt(20, 12, 5)).toBeNull();
  });
  test("a chunk arriving does not clear another chunk's changes", () => {
    const w = makeWorld();
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    light.noteChange(40, 12, 5);
    light.noteChunkLoaded(0, 0);
    expect(light.lightAt(5, 12, 5)).toBeNull();
    expect(light.lightAt(40, 12, 5)).not.toBeNull();
    expect(light.lightAt(25, 12, 5)).not.toBeNull(); // chunk 1 is a neighbour of chunk 2
  });
  test("a second change after a recompute is seen at the next look", () => {
    const w = makeWorld();
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(5, 12, 5)!.block).toBe(0);
    w.set(5, 12, 5, TORCH);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(5, 12, 5)!.block).toBe(14);
  });
});

describe("how long a recompute takes", () => {
  test("a 3 x 3 chunk region over a 48 x 384 x 48 world finishes well under 150 ms", () => {
    const w = makeWorld({ minY: -64, height: 384, reach: 3 });
    // A hilly floor and some torches, so there is work to do.
    const base = w.src;
    const hill = (x: number, z: number) => 60 + Math.floor(6 * Math.sin(x / 7) + 4 * Math.cos(z / 5));
    const src: LightSource = {
      ...base,
      emit: (x, y, z) => (y === hill(x, z) + 1 && (x * 7 + z * 13) % 97 === 0 ? 14 : 0),
      filter: (x, y, z) => (y <= hill(x, z) ? 15 : 0),
      storedSky: (x, y, z) => (y > hill(x, z) ? 15 : 0),
    };
    const light = makeLight(src);
    light.noteChange(5, 70, 5);
    light.lightAt(5, 70, 5); // warm
    light.noteChange(6, 70, 5);
    const t0 = performance.now();
    const answer = light.lightAt(5, 70, 5);
    const ms = performance.now() - t0;
    console.log(`recompute 3x3 chunks, 48x384x48 (${light.last.cells} cells): ${ms.toFixed(1)} ms (inside timer ${light.last.ms.toFixed(1)} ms)`);
    expect(light.lightAt(5, 90, 5)!.sky).toBe(15);
    expect(answer).not.toBeNull();
    // A dirty section at y 70 (section 8 of this world): its 27 neighbours, and for sky light the columns under them all the way down.
    expect(light.last.sections).toBe(9 * 10);
    expect(ms).toBeLessThan(150);
  });
});

describe("sections, clusters and the cache", () => {
  test("a roof placed 30 blocks above the ground shadows the ground below it", () => {
    const w = makeWorld({ height: 64 });
    const light = makeLight(w.src);
    expect(light.lightAt(8, 10, 5)).toBeNull();
    for (let x = -60; x <= 60; x++) for (let z = -60; z <= 60; z++) w.set(x, 40, z, STONE); // 30 above the ground at y 10
    light.noteChange(5, 40, 5); // one change; its section is y 32..47
    expect(light.lightAt(8, 10, 5)!.sky).toBe(0); // the ground under the roof is dark (the nearest open edge is more than 15 away)
    expect(light.lightAt(8, 25, 5)!.sky).toBe(0);
    expect(light.lightAt(8, 41, 5)!.sky).toBe(15); // the roof's top is still open sky
  });
  test("a hole cut in a roof 30 blocks up lights the ground under it", () => {
    const w = makeWorld({ height: 64 });
    for (let x = -60; x <= 60; x++) for (let z = -60; z <= 60; z++) w.set(x, 40, z, STONE);
    w.set(5, 40, 5, null);
    const light = makeLight(w.src);
    light.noteChange(5, 40, 5);
    expect(light.lightAt(5, 10, 5)!.sky).toBe(15); // straight under the hole
    expect(light.lightAt(6, 10, 5)!.sky).toBe(14);
    expect(light.lightAt(12, 10, 5)!.sky).toBe(8);
  });
  test("an unrelated change far away does not invalidate a worked-out cluster", () => {
    const w = makeWorld({ reach: 20 });
    w.set(5, 12, 5, TORCH);
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(6, 12, 5)!.block).toBe(13);
    expect(light.last.recomputes).toBe(1);
    light.noteChange(16 * 12 + 3, 12, 5); // 12 chunks away
    expect(light.lightAt(6, 12, 5)!.block).toBe(13);
    expect(light.last.recomputes).toBe(1); // still the cached one
    expect(light.lightAt(16 * 12 + 4, 12, 5)).not.toBeNull(); // the far cluster is worked out when asked
    expect(light.last.recomputes).toBe(2);
    expect(light.lightAt(6, 12, 5)!.block).toBe(13);
    expect(light.last.recomputes).toBe(2);
    expect(light.last.clusters).toBe(2);
  });
  test("a change inside a cached cluster does invalidate it", () => {
    const w = makeWorld();
    w.set(5, 12, 5, TORCH);
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(6, 12, 5)!.block).toBe(13);
    w.set(5, 12, 5, null);
    light.noteChange(5, 12, 5); // the same section again
    expect(light.lightAt(6, 12, 5)!.block).toBe(0);
    expect(light.last.recomputes).toBe(2);
  });
  test("a second dirty section next to the first joins its cluster and is worked out with it", () => {
    const w = makeWorld({ reach: 6 });
    w.set(5, 12, 5, TORCH);
    w.set(16 * 3 + 5, 12, 5, TORCH);
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(6, 12, 5)!.block).toBe(13);
    light.noteChange(16 * 3 + 5, 12, 5); // three chunks on: close enough to be one cluster
    expect(light.lightAt(16 * 3 + 6, 12, 5)!.block).toBe(13);
    expect(light.last.clusters).toBe(1);
    expect(light.lightAt(6, 12, 5)!.block).toBe(13);
  });
  test("only dirty sections within 96 blocks of the focus are worked out", () => {
    const w = makeWorld({ reach: 40 });
    const light = makeLight(w.src);
    light.focus(0, 0);
    light.noteChange(16 * 30 + 3, 12, 5); // 483 blocks away
    expect(light.lightAt(16 * 30 + 4, 12, 5)).toBeNull();
    expect(light.last.recomputes).toBe(0);
    light.focus(16 * 30, 0); // the body walks there
    expect(light.lightAt(16 * 30 + 4, 12, 5)).not.toBeNull();
    expect(light.last.recomputes).toBe(1);
  });
  test("a light-neutral change does nothing: nothing dirty, nothing recomputed", () => {
    const light = makeLight(makeWorld().src);
    light.noteNeutral();
    light.noteNeutral();
    expect(light.last.neutral).toBe(2);
    expect(light.last.changes).toBe(0);
    expect(light.lightAt(5, 12, 5)).toBeNull();
    expect(light.last.recomputes).toBe(0);
  });
  test("noteChunkLoaded clears every dirty section of that chunk, at any height", () => {
    const w = makeWorld({ height: 64 });
    const light = makeLight(w.src);
    light.noteChange(5, 5, 5);
    light.noteChange(5, 40, 5);
    expect(light.lightAt(5, 20, 5)).not.toBeNull();
    light.noteChunkLoaded(0, 0);
    expect(light.lightAt(5, 20, 5)).toBeNull();
    expect(light.lightAt(5, 5, 5)).toBeNull();
  });
});

describe("the fast path for reading a section", () => {
  test("answers exactly as the cell-by-cell reading does", () => {
    const w = makeWorld({ height: 64 });
    shutRoom(w);
    w.set(5, 11, 5, TORCH);
    w.set(5, 14, 6, null);
    const plain = makeLight(w.src);
    const fast = makeLight({
      ...w.src,
      readSection(cx, sy, cz, emit, filter) {
        for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
          const i = (y << 8) | (z << 4) | x;
          emit[i] = w.src.emit(cx * 16 + x, sy * 16 + y, cz * 16 + z);
          filter[i] = w.src.filter(cx * 16 + x, sy * 16 + y, cz * 16 + z);
        }
      },
    });
    plain.noteChange(5, 11, 5);
    fast.noteChange(5, 11, 5);
    for (let x = 0; x <= 10; x++) for (let y = 8; y <= 20; y++) for (let z = 0; z <= 10; z++) expect(fast.lightAt(x, y, z)).toEqual(plain.lightAt(x, y, z));
  });
});

describe("sky light above the region", () => {
  test("stored sky light of 0 high up (the server sent none) does not darken an open column", () => {
    const w = makeWorld({ height: 64 });
    const src: LightSource = { ...w.src, storedSky: (_x, y) => (y >= 10 && y < 20 ? 15 : 0) };
    const light = makeLight(src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(5, 12, 5)!.sky).toBe(15);
    expect(light.lightAt(20, 18, 20)!.sky).toBe(15);
  });
  test("a block anywhere above the region shades the column below it", () => {
    const w = makeWorld({ height: 64 });
    w.set(5, 60, 5, STONE); // high up, far above the changed section
    const light = makeLight(w.src);
    light.noteChange(5, 12, 5);
    expect(light.lightAt(5, 12, 5)!.sky).toBe(14); // shaded column, lit from the open column beside it
    expect(light.lightAt(9, 12, 5)!.sky).toBe(15);
  });
});

