import { expect, test } from "bun:test";
import { makeFrame } from "./frame.js";

const feet = { x: 10.7, y: 64, z: -3.2 }; // feet cell (10, 64, -4); O = (10.5, 64, -3.5)

test("off: whole numbers are a cell relative to the feet cell, and print back the same", () => {
  const f = makeFrame(false);
  const w = f.toWorld({ east: 2, up: -1, south: 3 }, feet);
  expect(w.cell).toEqual({ x: 12, y: 63, z: -1 });
  expect(w.point).toEqual({ x: 12.5, y: 63.5, z: -0.5 });
  expect(f.print(w.cell!, feet)).toBe("(2, -1, 3)");
});

test("off: a decimal is an exact point from O, and prints back with one decimal", () => {
  const f = makeFrame(false);
  const w = f.toWorld({ east: 0.5, up: 1.25, south: -2 }, feet);
  expect(w.cell).toBeUndefined();
  expect(w.point).toEqual({ x: 11, y: 65.25, z: -5.5 });
  expect(f.print(w.point, feet, true)).toBe("(0.5, 1.3, -2.0)");
});

test("off: the cell the feet are in is (0, 0, 0), centre of its bottom is O", () => {
  const f = makeFrame(false);
  expect(f.toWorld({ east: 0, up: 0, south: 0 }, feet).cell).toEqual({ x: 10, y: 64, z: -4 });
  expect(f.print({ x: 10.5, y: 64, z: -3.5 }, feet, true)).toBe("(0.0, 0.0, 0.0)");
});

test("on: positions are the game's own", () => {
  const f = makeFrame(true);
  const w = f.toWorld({ x: 3, y: 70, z: -8 }, feet);
  expect(w.cell).toEqual({ x: 3, y: 70, z: -8 });
  expect(f.print(w.cell!, feet)).toBe("(3, 70, -8)");
  const p = f.toWorld({ x: 3.5, y: 70, z: -8 }, feet);
  expect(p.cell).toBeUndefined();
  expect(p.point).toEqual({ x: 3.5, y: 70, z: -8 });
  expect(f.print(p.point, feet, true)).toBe("(3.5, 70.0, -8.0)");
});

test("legend, schema keys and descriptions follow the switch", () => {
  const off = makeFrame(false);
  const on = makeFrame(true);
  expect(off.legend).toBe("Positions are (east, up, south) in blocks from where your feet are now.");
  expect(on.legend).toBe("Positions are (x, y, z) game coordinates.");
  expect(Object.keys(off.spotSchema.shape)).toEqual(["east", "up", "south"]);
  expect(Object.keys(on.spotSchema.shape)).toEqual(["x", "y", "z"]);
  expect((off.spotSchema.shape.east as any).description).toBe("Blocks east of your feet (west is negative).");
  expect((off.spotSchema.shape.up as any).description).toBe("Blocks above your feet (below is negative).");
  expect((off.spotSchema.shape.south as any).description).toBe("Blocks south of your feet (north is negative).");
  expect((on.spotSchema.shape.y as any).description).toBe("Game coordinate y.");
});

test("a displacement is the same in both frames and never prints -0.0", () => {
  const a = { x: 0, y: 0, z: 0 };
  const b = { x: 0.01, y: -0.01, z: 4.26 };
  expect(makeFrame(false).displacement(a, b)).toBe("(0.0, 0.0, 4.3)");
  expect(makeFrame(true).displacement(a, b)).toBe("(0.0, 0.0, 4.3)");
});
