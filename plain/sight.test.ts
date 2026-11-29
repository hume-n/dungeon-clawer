import { describe, expect, test } from "bun:test";
import {
  VIEW, faceDots, madeOut, canSeeCell, canSeePoint, castView, crosshair, direction, effectiveLight, headingTo, inView, stopsRay,
  type SightWorld, type Voxel,
} from "./sight.ts";

const air = (light = 15): Voxel => ({ name: "air", air: true, stops: false, water: false, light });
const solid = (name = "stone"): Voxel => ({ name, air: false, stops: true, water: false, light: 0 });
const glass: Voxel = { name: "glass", air: false, stops: false, water: false, light: 15 };
const water = (light = 15): Voxel => ({ name: "water", air: false, stops: false, water: true, light });
const torch: Voxel = { name: "torch", air: false, stops: false, water: false, light: 14 };

/** A world from a rule; anything the rule leaves out is lit air. */
function world(rule: (x: number, y: number, z: number) => Voxel | null | undefined): SightWorld {
  return { voxel: (x, y, z) => { const v = rule(x, y, z); return v === undefined ? air() : v; } };
}
const eye = { x: 0.5, y: 1.62, z: 0.5 };
const names = (w: SightWorld, yaw = 90, pitch = 0) => new Set(castView(w, eye, yaw, pitch).blocks.map((b) => b.name));
const has = (w: SightWorld, x: number, y: number, z: number, yaw = 90, pitch = 0) =>
  castView(w, eye, yaw, pitch).blocks.some((b) => b.x === x && b.y === y && b.z === z);

describe("headings", () => {
  test("yaw 0 is north, 90 east, 180 south, 270 west; pitch 90 is up", () => {
    expect(direction(0, 0).z).toBeCloseTo(-1);
    expect(direction(90, 0).x).toBeCloseTo(1);
    expect(direction(180, 0).z).toBeCloseTo(1);
    expect(direction(270, 0).x).toBeCloseTo(-1);
    expect(direction(0, 90).y).toBeCloseTo(1);
  });
  test("headingTo is the inverse of direction", () => {
    for (const [yaw, pitch] of [[0, 0], [90, 30], [200, -45], [315, 10]] as const) {
      const d = direction(yaw, pitch);
      const h = headingTo(eye, { x: eye.x + d.x * 5, y: eye.y + d.y * 5, z: eye.z + d.z * 5 });
      expect(h.yaw).toBeCloseTo(yaw, 5);
      expect(h.pitch).toBeCloseTo(pitch, 5);
    }
  });
});

describe("the view cone", () => {
  test("a point behind the head is not in view; one ahead is", () => {
    expect(inView(eye, 90, 0, { x: 10, y: 1.62, z: 0.5 })).toBe(true);
    expect(inView(eye, 90, 0, { x: -10, y: 1.62, z: 0.5 })).toBe(false);
  });
  test("the edges are 51.2 degrees to the side and 35 up", () => {
    const side = (deg: number) => inView(eye, 0, 0, { x: eye.x + Math.tan((deg * Math.PI) / 180) * 10, y: eye.y, z: eye.z - 10 });
    expect(side(50)).toBe(true);
    expect(side(53)).toBe(false);
    const up = (deg: number) => inView(eye, 0, 0, { x: eye.x, y: eye.y + Math.tan((deg * Math.PI) / 180) * 10, z: eye.z - 10 });
    expect(up(34)).toBe(true);
    expect(up(36)).toBe(false);
  });
  test("a block behind the head is not seen", () => {
    const w = world((x) => (x === -5 ? solid("gold_block") : x === 5 ? solid("stone") : undefined));
    expect(names(w)).toEqual(new Set(["stone"]));
  });
});

describe("line of sight", () => {
  test("a wall is seen; what is behind it is not", () => {
    const w = world((x) => (x === 5 ? solid("stone") : x === 8 ? solid("diamond_ore") : undefined));
    expect(names(w)).toEqual(new Set(["stone"]));
  });
  test("one hole in the wall shows what is behind it, and only through the hole", () => {
    const w = world((x, y, z) => {
      if (x === 5) return y === 1 && z === 0 ? undefined : solid("stone");
      if (x === 8) return solid("diamond_ore");
      return undefined;
    });
    const seen = castView(w, eye, 90, 0).blocks.filter((b) => b.name === "diamond_ore");
    expect(seen.length).toBeGreaterThan(0);
    for (const b of seen) expect(Math.max(Math.abs(b.z), Math.abs(b.y - 1))).toBeLessThanOrEqual(1);
  });
  test("glass is seen and seen through", () => {
    const w = world((x) => (x === 3 ? glass : x === 6 ? solid("stone") : undefined));
    expect(names(w)).toEqual(new Set(["glass", "stone"]));
  });
  test("a torch is seen and does not hide the wall behind it", () => {
    const w = world((x, y, z) => (x === 3 && y === 1 && z === 0 ? torch : x === 6 ? solid("stone") : undefined));
    expect(has(w, 3, 1, 0)).toBe(true);
    expect(has(w, 6, 1, 0)).toBe(true);
  });
});

describe("the distance limit", () => {
  test(`a wall at 60 is seen, a wall at 70 is not (limit ${VIEW.distance})`, () => {
    expect(names(world((x) => (x === 60 ? solid() : undefined))).has("stone")).toBe(true);
    const far = castView(world((x) => (x === 70 ? solid() : undefined)), eye, 90, 0);
    expect(far.blocks.length).toBe(0);
    expect(far.openRays).toBe(far.rays);
  });
});

describe("darkness", () => {
  const cave = (light: number, at: number) => world((x) => (x === at ? solid("coal_ore") : air(light)));
  test("a wall with no light on it is not made out, and the dark is counted", () => {
    const v = castView(cave(0, 10), eye, 90, 0);
    expect(v.blocks.length).toBe(0);
    expect(v.darkRays).toBe(v.rays);
  });
  test("the floor is 5: at light 5 a wall is made out, at light 4 it is not and the dark is counted", () => {
    expect(VIEW.minLight).toBe(5);
    expect(names(cave(5, 10)).has("coal_ore")).toBe(true);
    const dim = castView(cave(4, 10), eye, 90, 0);
    expect(dim.blocks.length).toBe(0);
    expect(dim.darkRays).toBe(dim.rays);
  });
  test("two floors: torch light 5 or more, OR the sky's light now 4 or more", () => {
    expect(VIEW.minSkyLight).toBe(4);
    expect(madeOut(5, 0)).toBe(true);
    expect(madeOut(4, 0)).toBe(false);
    expect(madeOut(0, 4)).toBe(true);
    expect(madeOut(0, 3)).toBe(false);
    expect(madeOut(4, 3)).toBe(false); // two dim lights do not add up
  });
  test("open ground at full night (rule light 4, lit by the sky) is made out; a cave at torch light 4 is not", () => {
    const night = (lit: boolean) => world((x) => (x === 10 ? solid("grass_block") : { ...air(4), lit }));
    expect(names(night(true)).has("grass_block")).toBe(true);
    const cave = castView(night(false), eye, 90, 0);
    expect(cave.blocks.length).toBe(0);
    expect(cave.darkRays).toBe(cave.rays);
  });
  test("a thing that lets a ray through (a torch, a fern) is held to the same floor by its own cell's light", () => {
    const fern = (light: number) => world((x) => (x === 10 ? { name: "fern", air: false, stops: false, water: false, light } : air(light)));
    expect(names(fern(5)).has("fern")).toBe(true);
    expect(names(fern(4)).has("fern")).toBe(false);
  });
  test("what is within two blocks is made out even in the dark", () => {
    const v = castView(cave(0, 2), eye, 90, 0);
    expect(v.blocks.some((b) => b.name === "coal_ore")).toBe(true);
    expect(v.blocks.every((b) => b.distance < 4)).toBe(true);
  });
  test("a lit room is seen across a dark one", () => {
    const w = world((x) => (x === 20 ? solid("coal_ore") : x >= 15 ? air(12) : air(0)));
    expect(names(w).has("coal_ore")).toBe(true);
  });
  test("night lowers sky light by 11, not block light; other dimensions are lit", () => {
    expect(effectiveLight(0, 15, 6000, true)).toBe(15);
    expect(effectiveLight(0, 15, 18000, true)).toBe(4);
    expect(effectiveLight(0, 8, 18000, true)).toBe(0);
    expect(effectiveLight(9, 0, 18000, true)).toBe(9);
    expect(effectiveLight(0, 0, 18000, false)).toBe(15);
  });
});

describe("water", () => {
  const pool = (depth: number) => world((x) => (x >= 3 && x < 3 + depth ? water() : x === 3 + depth ? solid("sand") : undefined));
  test("the bed is seen through a little water", () => {
    expect(names(pool(5))).toEqual(new Set(["water", "sand"]));
  });
  test(`not through more than ${VIEW.waterLimit} cells of it`, () => {
    expect(names(pool(20))).toEqual(new Set(["water"]));
  });
});

describe("world that is not loaded", () => {
  test("is counted, never guessed", () => {
    const v = castView(world((x) => (x >= 10 ? null : undefined)), eye, 90, 0);
    expect(v.blocks.length).toBe(0);
    expect(v.unloadedRays).toBe(v.rays);
  });
});

describe("the crosshair", () => {
  test("takes the first thing within reach, passing water", () => {
    const w = world((x, y, z) => (x === 2 ? water() : x === 4 && y === 1 && z === 0 ? torch : undefined));
    expect(crosshair(w, eye, 90, 0)).toMatchObject({ x: 4, y: 1, z: 0, name: "torch" });
  });
  test("nothing beyond reach", () => {
    expect(crosshair(world((x) => (x === 6 ? solid() : undefined)), eye, 90, 0)).toBeNull();
  });
});

describe("seeing one point or one cell", () => {
  const w = world((x) => (x === 5 ? solid("stone") : x === 8 ? solid("diamond_ore") : undefined));
  test("the face of the wall can be seen; the block behind cannot", () => {
    expect(canSeeCell(w, eye, { x: 5, y: 1, z: 0 })).toBe(true);
    expect(canSeeCell(w, eye, { x: 8, y: 1, z: 0 })).toBe(false);
    expect(canSeePoint(w, eye, { x: 6.5, y: 1.5, z: 0.5 })).toBe(false);
    expect(canSeePoint(w, eye, { x: 3.5, y: 1.5, z: 0.5 })).toBe(true);
  });
  test("not past the distance given", () => {
    expect(canSeeCell(w, eye, { x: 5, y: 1, z: 0 }, 3)).toBe(false);
  });
});

describe("what stops a ray", () => {
  test("bodies stop it, except glass and plain ice; lava stops it; water and plants do not", () => {
    expect(stopsRay("stone", true)).toBe(true);
    expect(stopsRay("oak_leaves", true)).toBe(true);
    expect(stopsRay("glass", true)).toBe(false);
    expect(stopsRay("white_stained_glass_pane", true)).toBe(false);
    expect(stopsRay("ice", true)).toBe(false);
    expect(stopsRay("packed_ice", true)).toBe(true);
    expect(stopsRay("lava", false)).toBe(true);
    expect(stopsRay("water", false)).toBe(false);
    expect(stopsRay("short_grass", false)).toBe(false);
  });
});

describe("faces the rays slip between", () => {
  // A flat stone floor: cells with y < 0, so its top is at y = 0 and the eye (y 1.62) stands 1.62 above it.
  // A block of iron ore sits in the floor. At 12 blocks it is about 0.6 degrees tall seen from the eye; the rays are 1.3 apart.
  const floor = (marks: [number, number][], light = 15, wall?: (x: number, y: number, z: number) => Voxel | undefined) =>
    world((x, y, z) => {
      const w = wall?.(x, y, z);
      if (w !== undefined) return w;
      if (y === -1 && marks.some(([mx, mz]) => mx === x && mz === z)) return solid("iron_ore");
      if (y < 0) return solid("stone");
      return air(light);
    });
  const iron = (w: SightWorld, x: number, z = 0, options = {}, yaw = 90) =>
    castView(w, eye, yaw, -3, options).blocks.some((b) => b.name === "iron_ore" && b.x === x && b.z === z); // pitch -3: the rays' rows fall either side of both

  test("a floor block at 12 and at 16 is named; with the second pass off no ray reaches either", () => {
    const w = floor([[12, 0], [16, 0]]);
    for (const at of [12, 16]) {
      expect(iron(w, at, 0, { faces: false })).toBe(false);
      expect(iron(w, at)).toBe(true);
    }
  });
  test("a block behind a wall is not named", () => {
    const w = floor([[12, 0]], 15, (x) => (x === 8 ? solid("stone") : undefined));
    expect(iron(w, 12)).toBe(false);
  });
  test("a block behind a low wall is not named though rays graze over the wall into the air above it", () => {
    // The wall is one block high across x = 10. At pitch -4 some rays just clear it and come down into the cell above the
    // iron at 12, so that cell is passed through; but the straight line to the iron's top face runs through the wall.
    const wall = (x: number, y: number) => (x === 10 && y === 0 ? solid("stone") : undefined);
    const named = (w: SightWorld) => castView(w, eye, 90, -4).blocks.some((b) => b.name === "iron_ore");
    expect(named(floor([[12, 0]], 15, wall))).toBe(false);
    expect(named(floor([[12, 0]], 15))).toBe(true);
  });
  test("a block seen only past a slot it is not in line with is not named; one in line is", () => {
    // The wall at x = 8 has a slot one block wide at z = 0, from y = 0 up. Rays through the slot pass over the floor beyond
    // and out to the side as they spread; a block at z = 1 is lit and in the cone but the line to it runs through the wall.
    const wall = (x: number, y: number, z: number) => (x === 8 ? (z === 0 && y >= 0 ? undefined : solid("stone")) : undefined);
    expect(iron(floor([[12, 0]], 15, wall), 12)).toBe(true);
    expect(iron(floor([[12, 1]], 15, wall), 12, 1)).toBe(false);
  });
  test("a far standing block is named at every pitch, not by the luck of where the rays fall", () => {
    // One block of iron ore standing on the floor 60 blocks east. Out there the rays are about 1.4 blocks apart.
    const w = world((x, y, z) => (y < 0 ? solid("stone") : x === 60 && y === 0 && z === 0 ? solid("iron_ore") : air(15)));
    const named = (pitch: number, options = {}) => castView(w, eye, 90, pitch, options).blocks.some((b) => b.name === "iron_ore");
    const pitches = Array.from({ length: 41 }, (_, i) => -5 + i * 0.25);
    expect(pitches.filter((p) => !named(p))).toEqual([]);
    expect(pitches.some((p) => !named(p, { faces: false }))).toBe(true); // the rays alone do miss it at some pitch
  });
  test("a block buried behind another is not named, even close by: the cell in front of its face must be open", () => {
    // A wall two blocks thick right in front of the eye: stone at x = 1, iron ore behind it at x = 2 (within the 2 blocks
    // where darkness does not count, so only the open-cell rule keeps the ore out).
    const w = world((x, y) => (y < 0 || x === 1 ? solid("stone") : x === 2 ? solid("iron_ore") : air(15)));
    expect(castView(w, eye, 90, 0).blocks.some((b) => b.name === "iron_ore")).toBe(false);
    expect(castView(w, eye, 90, 0).blocks.some((b) => b.name === "stone" && b.x === 1)).toBe(true);
  });
  test("a face just past the edge of the view is not named; the one just inside is", () => {
    // Facing east, the view reaches about 51 degrees to each side: 10 east, the edge is about 12.5 south.
    const w = floor([[10, 12], [10, 13]]);
    expect(iron(w, 10, 12)).toBe(true);
    expect(iron(w, 10, 13)).toBe(false);
  });
  test("a face past 64 blocks is not named; one just inside is", () => {
    const standing = (at: number) => world((x, y, z) => (y < 0 ? solid("stone") : x === at && y === 1 && z === 0 ? solid("iron_ore") : air(15)));
    const named = (at: number) => castView(standing(at), eye, 90, 0).blocks.some((b) => b.name === "iron_ore");
    expect(named(64)).toBe(true); // its near face is 63.5 blocks off
    expect(named(65)).toBe(false); // 64.5
  });
  test("a face turned away is not named", () => {
    // A face seen from behind fills no dots.
    expect(faceDots({ x: 0, y: -2, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })).toBe(0);
    // (Geometrically the line check (c) also refuses such a face, so no made-up world can tell the two apart; this pins the number.)
  });
  test("a face outside the view rectangle is not named", () => {
    const w = floor([[12, 0], [0, 12]]);
    expect(iron(w, 12)).toBe(true);
    expect(iron(w, 0, 12)).toBe(false); // due south of an eye that faces east
    expect(iron(w, 12, 0, {}, 270)).toBe(false); // behind the head
  });
  test("an unlit face beyond 2 blocks is not named; a lit one is; within 2 it is, lit or not", () => {
    expect(iron(floor([[12, 0]], 15), 12)).toBe(true);
    expect(iron(floor([[12, 0]], 4), 12)).toBe(false);
    expect(iron(floor([[12, 0]], 5), 12)).toBe(true);
    const dark = world((x, y, z) => (y < 0 ? (y === -1 && x === 1 && z === 0 ? solid("iron_ore") : solid("stone")) : air(0)));
    expect(castView(dark, eye, 90, -50).blocks.some((b) => b.name === "iron_ore")).toBe(true);
  });
  test("a face too small on the screen is not named: a floor block at 30 (46.9 dots) is not, at 24 (91.6 dots) it is", () => {
    // (A block 60 away fills 5.9 dots; its row of rays is too sparse to test end to end, so that one is pinned by faceDots alone.)
    expect(iron(floor([[30, 0]]), 30)).toBe(false);
    expect(iron(floor([[24, 0]]), 24)).toBe(true);
    expect(faceDots(eye, { x: 60.5, y: 0, z: 0.5 }, { x: 0, y: 1, z: 0 })).toBeLessThan(VIEW.minFaceDots);
    expect(faceDots(eye, { x: 12.5, y: 0, z: 0.5 }, { x: 0, y: 1, z: 0 })).toBeGreaterThan(VIEW.minFaceDots);
  });
  test("faceDots, worked by hand", () => {
    // One dot is (70 / 1080) degrees square = 0.0648148 deg = 0.00113124 rad; squared = 1.279676e-6 sr.
    // Case 1: eye 2 above the face's middle, face looking straight up at it. d = 2, cos = 1, solid angle = 1 / 4 = 0.25 sr.
    //   0.25 / 1.279676e-6 = 195,364 dots.
    expect(faceDots({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }) / 195364).toBeCloseTo(1, 3);
    // Case 2: eye 3 above and 4 to the side of the face's middle. d = 5, cos = 3 / 5 = 0.6, solid angle = 0.6 / 25 = 0.024 sr.
    //   0.024 / 1.279676e-6 = 18,755 dots.
    expect(faceDots({ x: 0, y: 3, z: 4 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }) / 18755).toBeCloseTo(1, 3);
  });
});

describe("cost", () => {
  test("a full view of open ground is cast in well under a second", () => {
    const ground = world((_x, y) => (y < 0 ? solid("grass_block") : undefined));
    const t0 = performance.now();
    const v = castView(ground, eye, 90, -10);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(v.blocks.length).toBeGreaterThan(200);
  });
});
