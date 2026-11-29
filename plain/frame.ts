/**
 * Frame: how a position is read from a model and written back to it.
 *
 * Off (the default): positions are (east, up, south) in blocks from the point O,
 * the middle of the bottom of the cell the feet are in right now.
 * On: positions are the game's own (x, y, z).
 * Whole numbers name a block cell; any decimal names an exact point.
 */
import { z } from "zod";
import type { P3 } from "./sight.js";

export interface Frame {
  on: boolean;
  spotSchema: z.ZodObject<z.ZodRawShape>;
  /** A spot as the model gave it, in world coordinates. `cell` is set only when all three numbers are whole. */
  toWorld(spot: Record<string, number>, feet: P3): { cell?: P3; point: P3 };
  /** A world position as the model is told it. `asPoint` prints one decimal; otherwise the cell. */
  print(world: P3, feet: P3, asPoint?: boolean): string;
  /** A change of position, in the frame's axes. */
  displacement(from: P3, to: P3): string;
  legend: string;
}

const one = (n: number): string => {
  const s = n.toFixed(1);
  return s === "-0.0" ? "0.0" : s;
};
const whole = (n: number): string => (Object.is(n, -0) ? "0" : String(n));

export function makeFrame(on: boolean): Frame {
  const keys = on ? (["x", "y", "z"] as const) : (["east", "up", "south"] as const);
  const words = on
    ? ["Game coordinate x.", "Game coordinate y.", "Game coordinate z."]
    : [
        "Blocks east of your feet (west is negative).",
        "Blocks above your feet (below is negative).",
        "Blocks south of your feet (north is negative).",
      ];
  const spotSchema = z.object({
    [keys[0]]: z.number().describe(words[0]!),
    [keys[1]]: z.number().describe(words[1]!),
    [keys[2]]: z.number().describe(words[2]!),
  });

  // The origin of the frame: the world position of spot (0, 0, 0) read as a point.
  const origin = (feet: P3): P3 =>
    on ? { x: 0, y: 0, z: 0 } : { x: Math.floor(feet.x) + 0.5, y: Math.floor(feet.y), z: Math.floor(feet.z) + 0.5 };
  const cellOrigin = (feet: P3): P3 =>
    on ? { x: 0, y: 0, z: 0 } : { x: Math.floor(feet.x), y: Math.floor(feet.y), z: Math.floor(feet.z) };

  return {
    on,
    spotSchema,
    toWorld(spot, feet) {
      const [a, b, c] = [spot[keys[0]]!, spot[keys[1]]!, spot[keys[2]]!];
      if (Number.isInteger(a) && Number.isInteger(b) && Number.isInteger(c)) {
        const o = cellOrigin(feet);
        const cell = { x: o.x + a, y: o.y + b, z: o.z + c };
        return { cell, point: { x: cell.x + 0.5, y: cell.y + 0.5, z: cell.z + 0.5 } };
      }
      const o = origin(feet);
      return { point: { x: o.x + a, y: o.y + b, z: o.z + c } };
    },
    print(world, feet, asPoint = false) {
      const o = asPoint ? origin(feet) : cellOrigin(feet);
      const v = [world.x - o.x, world.y - o.y, world.z - o.z];
      return `(${v.map((n) => (asPoint ? one(n) : whole(Math.floor(n + 1e-9)))).join(", ")})`;
    },
    displacement(from, to) {
      return `(${one(to.x - from.x)}, ${one(to.y - from.y)}, ${one(to.z - from.z)})`;
    },
    legend: on
      ? "Positions are (x, y, z) game coordinates."
      : "Positions are (east, up, south) in blocks from where your feet are now.",
  };
}
