/**
 * Sight: what the body could see, and nothing else.
 *
 * Ours (wick, 2026-11-26). Not part of the borrowed toolkit.
 * Pure: it reads a world through `SightWorld` and touches nothing. The rule in
 * words is in LOOK-RULE.md; this file is that rule and must stay in step with it.
 *
 * Angles here are in degrees. Yaw turns clockwise seen from above: 0 north (-z),
 * 90 east (+x), 180 south (+z), 270 west (-x). Pitch is up: -90 straight down,
 * 90 straight up.
 */

export interface P3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** One block cell as sight needs it. */
export interface Voxel {
  readonly name: string;
  /** Nothing there. */
  readonly air: boolean;
  /** A ray ends here. */
  readonly stops: boolean;
  /** Water: a ray passes, but only through `waterLimit` cells of it. */
  readonly water: boolean;
  /** Light in this cell, 0..15, as the eye meets it now (night already counted). */
  readonly light: number;
  /** The game's own [block light, sky light] for this cell, for the record only. */
  readonly raw?: readonly [number, number];
  /** Is there light enough here to make a thing out (see `madeOut`)? When absent: `light` is held to the torch floor. */
  readonly lit?: boolean;
}

export interface SightWorld {
  /** The cell at whole-number block coordinates, or null where the world is not loaded. */
  voxel(x: number, y: number, z: number): Voxel | null;
  /**
   * The same cell without its light, when the world can answer that more cheaply (look's second pass asks it of every
   * cell in view). Must agree with `voxel` on name, air, stops and water, and be null exactly where `voxel` is.
   */
  kind?(x: number, y: number, z: number): Pick<Voxel, "name" | "air" | "stops" | "water"> | null;
}

/** The numbers of the rule. Changing one changes what every model can see: change LOOK-RULE.md with it. */
export const VIEW = {
  /** Minecraft's default field of view is 70 degrees top to bottom. */
  verticalFovDeg: 70,
  /** The same view on a 16:9 screen is 102.4 degrees side to side. */
  horizontalFovDeg: 102.4,
  /** Rays across and down: one ray per "pixel" of a 96 x 54 screen. */
  columns: 96,
  rows: 54,
  /** Nothing farther than this many blocks is seen. */
  distance: 64,
  /** A ray ends after passing through this many cells of water. */
  waterLimit: 12,
  /** A thing this close is made out even with no light. */
  nearAlwaysSeen: 2,
  /**
   * The darkness floor: a thing farther off is made out only at this light or more (the game's 0 to 15).
   * 5 is Assay's ruling of 27 November 2026, frozen for the study, read from filmed corridors where each
   * block's light was known: light 3 was black on film, 5 the lowest level a person could tell stone at.
   */
  minLight: 5,
  /**
   * The second floor, for the sky's light after the night's fall is taken off. 4 is Assay's ruling of 27 November 2026:
   * open ground at full night stands at 4 and the film shows it readable; nothing lower has a picture in its favour.
   */
  minSkyLight: 4,
  /** How far the hand reaches from the eye, in blocks. */
  reach: 4.5,
  /**
   * The second pass (every face in view that no ray reached) names a block only if one of its faces would fill at least
   * this many dots of a 1080-line screen. 64 (about an 8 by 8 patch) is Assay's ruling of 27 November 2026, frozen,
   * read from a filmed row of ore and stone at known distances: told apart in a floor at 21 blocks, not at 29. A floor block seen from eye height fills ~733 dots at 12 blocks, ~309 at 16, ~64 at 27, ~6 at 60.
   * Blocks a ray hits are not held to it.
   */
  minFaceDots: 64,
  /** The screen height, in dots, that the size of a face is counted against. */
  screenDotsDown: 1080,
} as const;

export interface SeenBlock extends P3 {
  readonly name: string;
  /** From the eye to the centre of the cell. */
  readonly distance: number;
  /** The brightest light any ray made it out by, 0 to 15. For the record; the rule above already used it. */
  readonly light: number;
  /** The game's own two numbers behind that light, [block light, sky light], when the world gives them. */
  readonly raw?: readonly [number, number];
}

export interface ViewResult {
  /** Every block cell at least one ray met and could make out, nearest first. */
  readonly blocks: SeenBlock[];
  /** The first thing on the centre ray within reach that is not air or water, lit or not. */
  readonly crosshair: SeenBlock | null;
  readonly rays: number;
  /** Rays that ended on something too dark to make out. */
  readonly darkRays: number;
  /** Rays that met nothing within the distance limit (sky, or far country). */
  readonly openRays: number;
  /** Rays that ran into world that is not loaded. */
  readonly unloadedRays: number;
}

const RAD = Math.PI / 180;

/** Unit vector for a heading. */
export function direction(yawDeg: number, pitchDeg: number): P3 {
  const yaw = yawDeg * RAD;
  const pitch = pitchDeg * RAD;
  return { x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) };
}

/** The heading that faces `to` from `from`. Yaw is 0..360. */
export function headingTo(from: P3, to: P3): { yaw: number; pitch: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const ground = Math.hypot(dx, dz);
  let yaw = Math.atan2(dx, -dz) / RAD;
  if (yaw < 0) yaw += 360;
  return { yaw, pitch: Math.atan2(dy, ground) / RAD };
}

/** The two floors: enough torch (block) light, or enough of the sky's light as it is now (the night's fall taken off). */
export function madeOut(blockLight: number, skyLightNow: number): boolean {
  return blockLight >= VIEW.minLight || skyLightNow >= VIEW.minSkyLight;
}

/** Light enough to make a thing out in this cell. A made-up world that gives only `light` is held to the torch floor. */
export function isLit(v: Voxel): boolean {
  return v.lit ?? v.light >= VIEW.minLight;
}

function basis(yawDeg: number, pitchDeg: number): { f: P3; r: P3; u: P3 } {
  const yaw = yawDeg * RAD;
  const pitch = pitchDeg * RAD;
  const f = direction(yawDeg, pitchDeg);
  const r = { x: Math.cos(yaw), y: 0, z: Math.sin(yaw) };
  const u = { x: -Math.sin(yaw) * Math.sin(pitch), y: Math.cos(pitch), z: Math.cos(yaw) * Math.sin(pitch) };
  return { f, r, u };
}

const dot = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const TAN_H = Math.tan((VIEW.horizontalFovDeg / 2) * RAD);
const TAN_V = Math.tan((VIEW.verticalFovDeg / 2) * RAD);

/** Is the point inside the rectangle of the view (ignoring anything in the way)? */
export function inView(eye: P3, yawDeg: number, pitchDeg: number, point: P3): boolean {
  const { f, r, u } = basis(yawDeg, pitchDeg);
  const v = { x: point.x - eye.x, y: point.y - eye.y, z: point.z - eye.z };
  const ahead = dot(v, f);
  if (ahead <= 0) return false;
  return Math.abs(dot(v, r)) <= ahead * TAN_H && Math.abs(dot(v, u)) <= ahead * TAN_V;
}

interface Step {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Distance along the ray at which this cell is entered. */
  readonly enter: number;
}

/**
 * Visit every cell a ray passes through, in order, starting with the cell after
 * the one the eye is in. `visit` returns true to end the ray. Exact grid walk
 * (Amanatides and Woo), so no cell is skipped and none is visited twice.
 */
function walkRay(eye: P3, dir: P3, maxDistance: number, visit: (step: Step) => boolean): void {
  let x = Math.floor(eye.x);
  let y = Math.floor(eye.y);
  let z = Math.floor(eye.z);
  const stepX = dir.x > 0 ? 1 : -1;
  const stepY = dir.y > 0 ? 1 : -1;
  const stepZ = dir.z > 0 ? 1 : -1;
  const deltaX = dir.x === 0 ? Infinity : Math.abs(1 / dir.x);
  const deltaY = dir.y === 0 ? Infinity : Math.abs(1 / dir.y);
  const deltaZ = dir.z === 0 ? Infinity : Math.abs(1 / dir.z);
  let nextX = dir.x === 0 ? Infinity : (dir.x > 0 ? x + 1 - eye.x : eye.x - x) * deltaX;
  let nextY = dir.y === 0 ? Infinity : (dir.y > 0 ? y + 1 - eye.y : eye.y - y) * deltaY;
  let nextZ = dir.z === 0 ? Infinity : (dir.z > 0 ? z + 1 - eye.z : eye.z - z) * deltaZ;
  for (;;) {
    let enter: number;
    if (nextX <= nextY && nextX <= nextZ) {
      enter = nextX;
      x += stepX;
      nextX += deltaX;
    } else if (nextY <= nextZ) {
      enter = nextY;
      y += stepY;
      nextY += deltaY;
    } else {
      enter = nextZ;
      z += stepZ;
      nextZ += deltaZ;
    }
    if (enter > maxDistance) return;
    if (visit({ x, y, z, enter })) return;
  }
}

function centreDistance(eye: P3, x: number, y: number, z: number): number {
  return Math.hypot(x + 0.5 - eye.x, y + 0.5 - eye.y, z + 0.5 - eye.z);
}

/** Cells are keyed by number, relative to the eye's cell, so the hot loops build no strings. Reaches +-66 of the eye. */
const SPAN = 2 * 80 + 1;
const CELLS = SPAN * SPAN * SPAN;

/** A world that answers each cell once per call: rays share most of their near cells. */
function remembered(world: SightWorld, ex: number, ey: number, ez: number): SightWorld & { kind: NonNullable<SightWorld["kind"]> } {
  const seen = new Map<number, Voxel | null>();
  return {
    /** The cell without its light: from what is already remembered, else the world's cheap answer if it has one. */
    kind(x, y, z) {
      const had = seen.get(((x - ex + 80) * SPAN + (y - ey + 80)) * SPAN + (z - ez + 80));
      if (had !== undefined) return had;
      return world.kind ? world.kind(x, y, z) : this.voxel(x, y, z);
    },
    voxel(x, y, z) {
      const key = ((x - ex + 80) * SPAN + (y - ey + 80)) * SPAN + (z - ez + 80);
      let value = seen.get(key);
      if (value === undefined) {
        value = world.voxel(x, y, z);
        seen.set(key, value);
      }
      return value;
    },
  };
}

/** The solid angle of one screen dot, in steradians: a square (verticalFovDeg / screenDotsDown) degrees on a side. */
const DOT_SR = ((VIEW.verticalFovDeg / VIEW.screenDotsDown) * RAD) ** 2;

/**
 * How many screen dots a unit face fills, seen from the eye: its solid angle, about
 * cos(angle between the face's normal and the line to the eye) / distance^2, over the solid angle of one dot.
 * A face turned away from the eye fills none. `faceCentre` is the middle of the face; `normal` points out of the block.
 */
export function faceDots(eye: P3, faceCentre: P3, normal: P3): number {
  return faceDotsN(eye.x, eye.y, eye.z, faceCentre.x, faceCentre.y, faceCentre.z, normal.x, normal.y, normal.z);
}

function faceDotsN(ex: number, ey: number, ez: number, fx: number, fy: number, fz: number, nx: number, ny: number, nz: number): number {
  const vx = ex - fx;
  const vy = ey - fy;
  const vz = ez - fz;
  const d2 = vx * vx + vy * vy + vz * vz;
  if (d2 === 0) return 0;
  const along = (vx * nx + vy * ny + vz * nz) / Math.sqrt(d2); // cos of the angle to the eye
  if (along <= 0) return 0;
  return along / d2 / DOT_SR;
}

const FACE_STEPS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

/** Options for tests only. */
export interface CastOptions {
  /** Switch the second pass (every face in view that no ray reached) off. Default on. */
  faces?: boolean;
}

/**
 * The whole view: one ray per cell of a columns x rows screen, spread evenly
 * over the screen as pixels are. See LOOK-RULE.md.
 */
export function castView(source: SightWorld, eye: P3, yawDeg: number, pitchDeg: number, options: CastOptions = {}): ViewResult {
  const ex = Math.floor(eye.x);
  const ey = Math.floor(eye.y);
  const ez = Math.floor(eye.z);
  const world = remembered(source, ex, ey, ez);
  const keyOf = (x: number, y: number, z: number): number => ((x - ex + 80) * SPAN + (y - ey + 80)) * SPAN + (z - ez + 80);
  const { f, r, u } = basis(yawDeg, pitchDeg);
  const found = new Map<number, SeenBlock>();
  let darkRays = 0;
  let openRays = 0;
  let unloadedRays = 0;
  const eyeCell = world.voxel(Math.floor(eye.x), Math.floor(eye.y), Math.floor(eye.z));
  const eyeLight = eyeCell ? eyeCell.light : 0;

  const note = (step: { x: number; y: number; z: number }, name: string, light: number, raw?: readonly [number, number]): void => {
    const key = keyOf(step.x, step.y, step.z);
    const had = found.get(key);
    if (!had || light > had.light) {
      found.set(key, { x: step.x, y: step.y, z: step.z, name, distance: centreDistance(eye, step.x, step.y, step.z), light, raw });
    }
  };

  for (let row = 0; row < VIEW.rows; row++) {
    const v = (1 - ((row + 0.5) / VIEW.rows) * 2) * TAN_V;
    for (let column = 0; column < VIEW.columns; column++) {
      const h = (((column + 0.5) / VIEW.columns) * 2 - 1) * TAN_H;
      const raw = { x: f.x + r.x * h + u.x * v, y: f.y + r.y * h + u.y * v, z: f.z + r.z * h + u.z * v };
      const length = Math.hypot(raw.x, raw.y, raw.z);
      const dir = { x: raw.x / length, y: raw.y / length, z: raw.z / length };
      let lightBefore = eyeLight;
      let litBefore = eyeCell ? isLit(eyeCell) : false;
      let rawBefore = eyeCell?.raw;
      let water = 0;
      let ended = "open" as "open" | "block" | "dark" | "unloaded" | "water";
      walkRay(eye, dir, VIEW.distance, (step) => {
        const cell = world.voxel(step.x, step.y, step.z);
        if (cell === null) {
          ended = "unloaded";
          return true;
        }
        if (cell.air) {
          lightBefore = cell.light;
          litBefore = isLit(cell);
          rawBefore = cell.raw;
          return false;
        }
        const near = step.enter <= VIEW.nearAlwaysSeen;
        if (cell.stops) {
          // A solid block holds no light of its own: it is lit by the cell the ray came through.
          if (litBefore || near) {
            note(step, cell.name, lightBefore, rawBefore);
            ended = "block";
          } else {
            ended = "dark";
          }
          return true;
        }
        if (isLit(cell) || near) note(step, cell.name, cell.light, cell.raw);
        lightBefore = cell.light;
        litBefore = isLit(cell);
        rawBefore = cell.raw;
        if (cell.water && ++water >= VIEW.waterLimit) {
          ended = "water";
          return true;
        }
        return false;
      });
      if (ended === "open") openRays++;
      else if (ended === "dark") darkRays++;
      else if (ended === "unloaded") unloadedRays++;
    }
  }

  if (options.faces !== false) {
    const eyeSide = (x: number, y: number, z: number): boolean => {
      const vx = x - eye.x;
      const vy = y - eye.y;
      const vz = z - eye.z;
      const ahead = vx * f.x + vy * f.y + vz * f.z;
      if (ahead <= 0) return false;
      return Math.abs(vx * r.x + vy * r.y + vz * r.z) <= ahead * TAN_H && Math.abs(vx * u.x + vy * u.y + vz * u.z) <= ahead * TAN_V;
    };
    // Every cell that could show a face in the view, whether or not a ray came near it: far off the rays are more
    // than a block apart, so "beside a ray's path" would name a far block by the luck of the pitch.
    // What each cell is, asked of the world once: 1 not loaded, 2 air, 3 water, 4 other open (a ray passes), 5 stops a ray.
    const classes = new Uint8Array(CELLS);
    const classOf = (x: number, y: number, z: number): number => {
      const k = keyOf(x, y, z);
      let c = classes[k]!;
      if (c === 0) {
        const v = world.kind(x, y, z);
        c = v === null ? 1 : v.air ? 2 : v.stops ? 5 : v.water ? 3 : 4;
        classes[k] = c;
      }
      return c;
    };
    const reachCells = Math.ceil(VIEW.distance) + 1;
    const farthest = (VIEW.distance + 1.5) ** 2;
    for (let ox = -reachCells; ox <= reachCells; ox++) {
      const cx = ex + ox;
      const vx = cx + 0.5 - eye.x;
      for (let oy = -reachCells; oy <= reachCells; oy++) {
        const cy = ey + oy;
        const vy = cy + 0.5 - eye.y;
        for (let oz = -reachCells; oz <= reachCells; oz++) {
          const cz = ez + oz;
          const vz = cz + 0.5 - eye.z;
          if (vx * vx + vy * vy + vz * vz > farthest) continue;
          // A loose cut first (the cell's middle within a block and a half of the view); the exact test is (a) below.
          const ahead = vx * f.x + vy * f.y + vz * f.z;
          if (ahead <= -1) continue;
          if (Math.abs(vx * r.x + vy * r.y + vz * r.z) > ahead * TAN_H + 1.5) continue;
          if (Math.abs(vx * u.x + vy * u.y + vz * u.z) > ahead * TAN_V + 1.5) continue;
          if (found.has(keyOf(cx, cy, cz))) continue;
          if (classOf(cx, cy, cz) <= 2) continue;
          for (const [nx, ny, nz] of FACE_STEPS) {
            // The face on the candidate's (nx, ny, nz) side. Its normal points out of the candidate.
            const fx = cx + 0.5 + 0.5 * nx;
            const fy = cy + 0.5 + 0.5 * ny;
            const fz = cz + 0.5 + 0.5 * nz;
            // (b) the eye is on the outer side of the face
            if ((eye.x - fx) * nx + (eye.y - fy) * ny + (eye.z - fz) * nz <= 0) continue;
            // (e) big enough on a screen
            if (faceDotsN(eye.x, eye.y, eye.z, fx, fy, fz, nx, ny, nz) < VIEW.minFaceDots) continue;
            // (a) the face's middle, nudged 0.01 out of the block, is inside the view rectangle
            const qx = cx + 0.5 + 0.51 * nx;
            const qy = cy + 0.5 + 0.51 * ny;
            const qz = cz + 0.5 + 0.51 * nz;
            if (!eyeSide(qx, qy, qz)) continue;
            const distance = Math.hypot(qx - eye.x, qy - eye.y, qz - eye.z);
            if (distance > VIEW.distance) continue;
            // The cell in front of the face must be open (air, water, plants: nothing that stops a ray).
            const frontClass = classOf(cx + nx, cy + ny, cz + nz);
            if (frontClass === 1 || frontClass === 5) continue;
            const front = world.voxel(cx + nx, cy + ny, cz + nz);
            if (front === null) continue;
            // (d) the light rule, on the cell in front
            if (!(isLit(front) || distance <= VIEW.nearAlwaysSeen)) continue;
            // (c) nothing stops the straight line from the eye to that point (water limit as for a ray)
            if (!lineClear(classOf, eye, qx, qy, qz, distance)) continue;
            note({ x: cx, y: cy, z: cz }, world.kind(cx, cy, cz)!.name, front.light, front.raw);
          }
        }
      }
    }
  }

  const blocks = [...found.values()].sort((a, b) => a.distance - b.distance);
  return {
    blocks,
    crosshair: crosshair(world, eye, yawDeg, pitchDeg),
    rays: VIEW.rows * VIEW.columns,
    darkRays,
    openRays,
    unloadedRays,
  };
}

/** Is the straight line from the eye to the point (in the cell in front of a face) free: no stopper, no unloaded cell, under the water limit? */
function lineClear(classOf: (x: number, y: number, z: number) => number, eye: P3, qx: number, qy: number, qz: number, length: number): boolean {
  const px = Math.floor(qx);
  const py = Math.floor(qy);
  const pz = Math.floor(qz);
  let clear = true;
  let water = 0;
  walkRay(eye, { x: (qx - eye.x) / length, y: (qy - eye.y) / length, z: (qz - eye.z) / length }, length, (step) => {
    if (step.x === px && step.y === py && step.z === pz) return true;
    const c = classOf(step.x, step.y, step.z);
    if (c === 1 || c === 5 || (c === 3 && ++water >= VIEW.waterLimit)) {
      clear = false;
      return true;
    }
    return false;
  });
  return clear;
}

/** The first thing on the centre ray within reach that is not air or water. */
export function crosshair(world: SightWorld, eye: P3, yawDeg: number, pitchDeg: number): SeenBlock | null {
  let hit: SeenBlock | null = null;
  let light = world.voxel(Math.floor(eye.x), Math.floor(eye.y), Math.floor(eye.z))?.light ?? 0;
  walkRay(eye, direction(yawDeg, pitchDeg), VIEW.reach, (step) => {
    const cell = world.voxel(step.x, step.y, step.z);
    if (cell === null) return true;
    if (cell.air || cell.water) {
      light = cell.light;
      return false;
    }
    hit = { x: step.x, y: step.y, z: step.z, name: cell.name, distance: centreDistance(eye, step.x, step.y, step.z), light };
    return true;
  });
  return hit;
}

/**
 * Is there a clear line from the eye to the point? Clear means no ray-stopping
 * block before the point; a stopping block that CONTAINS the point does not
 * count against it (so the block you want to dig can be "seen").
 */
export function canSeePoint(world: SightWorld, eye: P3, point: P3, maxDistance: number = VIEW.distance): boolean {
  const dx = point.x - eye.x;
  const dy = point.y - eye.y;
  const dz = point.z - eye.z;
  const length = Math.hypot(dx, dy, dz);
  if (length > maxDistance) return false;
  if (length === 0) return true;
  const px = Math.floor(point.x);
  const py = Math.floor(point.y);
  const pz = Math.floor(point.z);
  let clear = true;
  walkRay(eye, { x: dx / length, y: dy / length, z: dz / length }, length, (step) => {
    if (step.x === px && step.y === py && step.z === pz) return true;
    const cell = world.voxel(step.x, step.y, step.z);
    if (cell === null || cell.stops) {
      clear = false;
      return true;
    }
    return false;
  });
  return clear;
}

/**
 * Can any part of a block cell be seen from the eye? Tries the centre and a
 * point just inside each of the six faces.
 */
export function canSeeCell(world: SightWorld, eye: P3, cell: P3, maxDistance: number = VIEW.distance): boolean {
  const cx = cell.x + 0.5;
  const cy = cell.y + 0.5;
  const cz = cell.z + 0.5;
  const inset = 0.45;
  const points: P3[] = [
    { x: cx, y: cy, z: cz },
    { x: cx + inset, y: cy, z: cz },
    { x: cx - inset, y: cy, z: cz },
    { x: cx, y: cy + inset, z: cz },
    { x: cx, y: cy - inset, z: cz },
    { x: cx, y: cy, z: cz + inset },
    { x: cx, y: cy, z: cz - inset },
  ];
  return points.some((point) => canSeePoint(world, eye, point, maxDistance));
}

/**
 * Light as the eye meets it. In the Overworld the sky's light falls at night
 * (by 11 of 15 at full night, as in the game); block light does not. Other
 * dimensions are lit all through, as the game draws them.
 */
export function effectiveLight(blockLight: number, skyLight: number, timeOfDay: number, overworld: boolean): number {
  if (!overworld) return 15;
  let darkening: number;
  if (timeOfDay < 12000) darkening = 0;
  else if (timeOfDay < 13000) darkening = (11 * (timeOfDay - 12000)) / 1000;
  else if (timeOfDay < 23000) darkening = 11;
  else darkening = (11 * (24000 - timeOfDay)) / 1000;
  return Math.max(blockLight, Math.max(0, skyLight - Math.round(darkening)));
}

/**
 * Does a block of this name and body stop a ray? Anything with a full body
 * (you cannot walk through it) stops it, except glass and plain ice. Lava
 * stops it. Air, water, plants, torches and the like do not.
 */
export function stopsRay(name: string, hasBody: boolean): boolean {
  if (name === "lava") return true;
  if (!hasBody) return false;
  if (name === "ice" || name.includes("glass")) return false;
  return true;
}
