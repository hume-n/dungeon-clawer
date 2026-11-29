/**
 * Light: our own light engine for the body's picture of the world.
 *
 * Ours (2026-11-26). Not part of the borrowed toolkit.
 * Why it exists: the game server sends no light updates for chunks near the player (the real client
 * works the light out itself from block changes), and mineflayer has no light engine. So the numbers
 * in bot.world stay as they were when the chunk arrived (lightcheck.mjs shows it).
 *
 * How it works (second design, 26 November, after the first one took 5 seconds a look in a real world):
 *  - The world is cut into sections of 16 x 16 x 16. A block change that matters to light (the caller
 *    decides that; see server.ts) dirties its section.
 *  - Dirty sections close to each other form a cluster. A cluster's region is each dirty section plus its 26
 *    neighbours; for sky light also everything straight below those sections to the bottom of the world
 *    (a new roof shadows the whole column under it; a new hole lights it).
 *  - Cells just outside the region, in loaded chunks, hold true stored light and seed the region's edge on all
 *    six sides. For sky light at the top, the column rule is used: if the blocks above the region, to the top of
 *    the world, take nothing away, the light passes down as 15 through cells that take nothing away. (Not "a
 *    stored 15 above": the stored light above is 0 where the server sent none.)
 *  - Only clusters near the focus (the body) are worked out, and only when a look asks for a cell in them.
 *    A worked-out cluster stays valid until a change lands in it. Everywhere else the answer is null (the
 *    caller uses the stored light, which is how it was before this file existed).
 * Pure: it reads the world only through `LightSource`, so tests use made-up worlds.
 */

export interface LightSource {
  /** Lowest block y of the world. */
  minY(): number;
  /** Number of block layers (so cells run minY .. minY + height - 1). */
  height(): number;
  /** Only the Overworld has sky light. */
  hasSky(): boolean;
  /** Is this chunk (chunk coordinates) loaded? */
  loaded(cx: number, cz: number): boolean;
  /** Light the block gives off, 0..15. */
  emit(x: number, y: number, z: number): number;
  /** Light the block takes away, 0..15. 15 = opaque. */
  filter(x: number, y: number, z: number): number;
  /** Block light as stored (as it arrived with the chunk). */
  storedBlock(x: number, y: number, z: number): number;
  /** Sky light as stored. */
  storedSky(x: number, y: number, z: number): number;
  /**
   * Optional fast path: fill `emit` and `filter` for the whole section (chunk coordinates cx, cz; section number sy counted
   * from the bottom of the world), cell (x, y, z) inside it at index (y << 8) | (z << 4) | x. Same answers as emit()/filter().
   */
  readSection?(cx: number, sy: number, cz: number, emit: Uint8Array, filter: Uint8Array): void;
}

export interface LightStats {
  /** Milliseconds the most recent recompute took, and how much of that was reading blocks. */
  ms: number;
  readMs: number;
  /** Milliseconds by phase of the last recompute: read / block light / sky columns / sky seeds / sky spread / end. */
  phases: string;
  /** Cells and sections covered by the most recent recompute. */
  cells: number;
  sections: number;
  /** Recomputes since the start. */
  recomputes: number;
  /** Clusters near the focus at the last look-up, and dirty sections held in all. */
  clusters: number;
  dirtySections: number;
  /** Light-relevant changes noted since the start; the server also counts those it dropped as light-neutral. */
  changes: number;
  neutral: number;
}

export interface Light {
  /** A block at these whole-number coordinates changed in a way that matters to light: its section is dirty. */
  noteChange(x: number, y: number, z: number): void;
  /** A change that did not matter to light was dropped by the caller (counted only). */
  noteNeutral(): void;
  /** The game sent this chunk (chunk coordinates): its stored light is true again; all its dirty sections are cleared. */
  noteChunkLoaded(cx: number, cz: number): void;
  /** Where the body is (block coordinates). Only dirty sections within 96 blocks of it are worked out. */
  focus(x: number, z: number): void;
  /** Recomputed light for a cell inside a worked-out region, or null: use the stored light. */
  lightAt(x: number, y: number, z: number): { block: number; sky: number } | null;
  /**
   * For checks only: work out light over these sections (chunk x, section number, chunk z) as if they were all dirty,
   * without touching the real dirty state, cache or counters. Returns a reader for cells inside the region.
   */
  computeFor(sections: [number, number, number][]): (x: number, y: number, z: number) => { block: number; sky: number } | null;
  /** For checks only: has a light-relevant change been noted in the section holding this cell or any of its 26 neighbours? */
  changedNear(x: number, y: number, z: number): boolean;
  readonly last: LightStats;
}

/** How far from the focus (blocks, horizontally) a dirty section still matters. */
export const FOCUS_RANGE = 96;
/** Dirty sections this many sections apart (horizontally) are one cluster: their regions overlap or touch. */
const JOIN = 3;

const BLOCK = 1;
const SKY = 2;

const secKey = (cx: number, sy: number, cz: number): number => (sy * 65536 + (cx + 32768)) * 65536 + (cz + 32768);
const secZ = (k: number): number => (k % 65536) - 32768;
const secX = (k: number): number => (Math.floor(k / 65536) % 65536) - 32768;
const secY = (k: number): number => Math.floor(k / 4294967296);
const colKey = (cx: number, cz: number): number => (cx + 32768) * 65536 + (cz + 32768);

interface Cluster {
  sig: string;
  dirty: number[];
  minCx: number;
  minCz: number;
  ncx: number;
  ncz: number;
  nsy: number;
  /** Per section over the bounding box: BLOCK and/or SKY. */
  flags: Uint8Array;
  sections: number;
  computed: boolean;
  block: Uint8Array | null;
  sky: Uint8Array | null;
}

export function makeLight(src: LightSource): Light {
  const dirty = new Set<number>();
  const dirtyByChunk = new Map<number, Set<number>>();
  let version = 0;
  let builtVersion = -1;
  let builtFocus = "";
  let focusAt: { x: number; z: number } | null = null;
  const cache = new Map<string, Cluster>();
  // Working arrays, reused between recomputes (every cell that is read has been written first).
  let emit = new Uint8Array(0);
  let filt = new Uint8Array(0);
  let scratchN = 0;
  const poolA: number[][] = Array.from({ length: 16 }, () => [] as number[]);
  const poolB: number[][] = Array.from({ length: 16 }, () => [] as number[]);
  let poolFlip = false;
  let owner = new Map<number, Cluster>();
  const last: LightStats = { ms: 0, readMs: 0, phases: "", cells: 0, sections: 0, recomputes: 0, clusters: 0, dirtySections: 0, changes: 0, neutral: 0 };
  const focusKey = (): string => (focusAt ? `${Math.floor(focusAt.x / 16)},${Math.floor(focusAt.z / 16)}` : "");

  /** Everything the cluster's region holds, and how. */
  function shape(sig: string, members: number[]): Cluster {
    const nsy = Math.ceil(src.height() / 16);
    const bits = new Map<number, number>();
    const add = (cx: number, sy: number, cz: number, b: number) => {
      const k = secKey(cx, sy, cz);
      bits.set(k, (bits.get(k) ?? 0) | b);
    };
    for (const m of members) {
      const sx = secX(m), sy = secY(m), sz = secZ(m);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (!src.loaded(sx + dx, sz + dz)) continue;
          for (let y = Math.max(0, sy - 1); y <= Math.min(nsy - 1, sy + 1); y++) add(sx + dx, y, sz + dz, BLOCK | SKY);
          for (let y = 0; y <= sy - 2; y++) add(sx + dx, y, sz + dz, SKY);
        }
      }
    }
    let minCx = Infinity, maxCx = -Infinity, minCz = Infinity, maxCz = -Infinity;
    for (const k of bits.keys()) {
      minCx = Math.min(minCx, secX(k)); maxCx = Math.max(maxCx, secX(k));
      minCz = Math.min(minCz, secZ(k)); maxCz = Math.max(maxCz, secZ(k));
    }
    const ncx = maxCx - minCx + 1;
    const ncz = maxCz - minCz + 1;
    const flags = new Uint8Array(ncx * ncz * nsy);
    for (const [k, b] of bits) flags[(secY(k) * ncz + (secZ(k) - minCz)) * ncx + (secX(k) - minCx)] = b;
    return { sig, dirty: members, minCx, minCz, ncx, ncz, nsy, flags, sections: bits.size, computed: false, block: null, sky: null };
  }

  /** Group the dirty sections near the focus into clusters; reuse any cluster already built for the same members. */
  function relink(): void {
    const near: number[] = [];
    for (const k of dirty) {
      if (!src.loaded(secX(k), secZ(k))) continue;
      if (focusAt) {
        const x0 = secX(k) * 16, z0 = secZ(k) * 16;
        const dx = Math.max(x0 - focusAt.x, 0, focusAt.x - (x0 + 15));
        const dz = Math.max(z0 - focusAt.z, 0, focusAt.z - (z0 + 15));
        if (Math.max(dx, dz) > FOCUS_RANGE) continue;
      }
      near.push(k);
    }
    const byCol = new Map<number, number[]>();
    for (let i = 0; i < near.length; i++) {
      const ck = colKey(secX(near[i]!), secZ(near[i]!));
      const l = byCol.get(ck);
      if (l) l.push(i); else byCol.set(ck, [i]);
    }
    const parent = near.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; }
      return i;
    };
    for (let i = 0; i < near.length; i++) {
      for (let dx = -JOIN; dx <= JOIN; dx++) {
        for (let dz = -JOIN; dz <= JOIN; dz++) {
          const l = byCol.get(colKey(secX(near[i]!) + dx, secZ(near[i]!) + dz));
          if (l) for (const j of l) parent[find(j)] = find(i);
        }
      }
    }
    const groups = new Map<number, number[]>();
    for (let i = 0; i < near.length; i++) {
      const r = find(i);
      const g = groups.get(r);
      if (g) g.push(near[i]!); else groups.set(r, [near[i]!]);
    }
    const active: Cluster[] = [];
    const keep = new Set<string>();
    for (const members of groups.values()) {
      members.sort((a, b) => a - b);
      const sig = members.join(",");
      keep.add(sig);
      let c = cache.get(sig);
      if (!c) {
        c = shape(sig, members);
        cache.set(sig, c);
      }
      active.push(c);
    }
    // Forget clusters no longer near or no longer the same group, so memory does not grow without end.
    for (const sig of cache.keys()) if (!keep.has(sig)) cache.delete(sig);
    owner = new Map();
    for (const c of active) {
      for (let sy = 0; sy < c.nsy; sy++) for (let sz = 0; sz < c.ncz; sz++) for (let sx = 0; sx < c.ncx; sx++) {
        if (c.flags[(sy * c.ncz + sz) * c.ncx + sx]) owner.set(secKey(c.minCx + sx, sy, c.minCz + sz), c);
      }
    }
    last.clusters = active.length;
    last.dirtySections = dirty.size;
    builtVersion = version;
    builtFocus = focusKey();
  }

  /** What a section's blocks do to light, read once and kept until a light-relevant change lands in it (or its chunk is sent again). */
  interface SecData { emit: Uint8Array; filt: Uint8Array; hasEmit: boolean; shade: Uint8Array }
  const secCache = new Map<number, SecData>();
  function secData(cx: number, sy: number, cz: number): SecData {
    const key = secKey(cx, sy, cz);
    let d = secCache.get(key);
    if (d) return d;
    if (secCache.size > 6000) secCache.clear();
    const emit = new Uint8Array(4096);
    const filt = new Uint8Array(4096);
    if (src.readSection) src.readSection(cx, sy, cz, emit, filt);
    else {
      const minY = src.minY(), H = src.height();
      for (let y = 0; y < 16; y++) {
        if (sy * 16 + y >= H) break;
        for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
          const i = (y << 8) | (z << 4) | x;
          emit[i] = src.emit(cx * 16 + x, minY + sy * 16 + y, cz * 16 + z);
          filt[i] = src.filter(cx * 16 + x, minY + sy * 16 + y, cz * 16 + z);
        }
      }
    }
    let hasEmit = false;
    const shade = new Uint8Array(256);
    for (let i = 0; i < 4096; i++) {
      if (emit[i]! > 0) hasEmit = true;
      if (filt[i]! > 0) shade[i & 255] = 1;
    }
    d = { emit, filt, hasEmit, shade };
    secCache.set(key, d);
    return d;
  }

  function compute(c: Cluster): void {
    const t0 = performance.now();
    const { minCx, minCz, ncx, ncz, nsy, flags } = c;
    const nx = ncx * 16;
    const nz = ncz * 16;
    const Hg = nsy * 16;
    const H = src.height();
    const minY = src.minY();
    const x0 = minCx * 16;
    const z0 = minCz * 16;
    const N = nx * nz * Hg;
    const fi = (x: number, y: number, z: number): number => ((y >> 4) * ncz + (z >> 4)) * ncx + (x >> 4);

    // The sections of the region, as [sx, sy, sz, bits].
    const secs: [number, number, number, number][] = [];
    for (let sy = 0; sy < nsy; sy++) for (let sz = 0; sz < ncz; sz++) for (let sx = 0; sx < ncx; sx++) {
      const b = flags[(sy * ncz + sz) * ncx + sx]!;
      if (b) secs.push([sx, sy, sz, b]);
    }

    // What each cell does to light. Only cells of region sections are written; nothing else is ever read.
    if (scratchN < N) {
      emit = new Uint8Array(N);
      filt = new Uint8Array(N);
      scratchN = N;
    }
    for (const [sx, sy, sz] of secs) {
      const d = secData(minCx + sx, sy, minCz + sz);
      for (let y = 0; y < 16 && sy * 16 + y < H; y++) {
        for (let z = 0; z < 16; z++) {
          const from = (y << 8) | (z << 4);
          const to = ((sy * 16 + y) * nz + sz * 16 + z) * nx + sx * 16;
          for (let x = 0; x < 16; x++) {
            emit[to + x] = d.emit[from + x]!;
            filt[to + x] = d.filt[from + x]!;
          }
        }
      }
    }
    const readDone = performance.now();
    const marks: number[] = [];

    const spread = (val: Uint8Array, buckets: number[][], bit: number): void => {
      for (let level = 15; level >= 1; level--) {
        const b = buckets[level]!;
        for (let i = 0; i < b.length; i++) {
          const idx = b[i]!;
          if (val[idx] !== level) continue;
          const x = idx % nx;
          const t = (idx - x) / nx;
          const z = t % nz;
          const y = (t - z) / nz;
          for (let n = 0; n < 6; n++) {
            let ax = x, ay = y, az = z;
            if (n === 0) ax--; else if (n === 1) ax++; else if (n === 2) az--; else if (n === 3) az++; else if (n === 4) ay--; else ay++;
            if (ax < 0 || ax >= nx || az < 0 || az >= nz || ay < 0 || ay >= Hg) continue;
            if ((flags[fi(ax, ay, az)]! & bit) === 0) continue;
            const nidx = (ay * nz + az) * nx + ax;
            const nl = level - Math.max(1, filt[nidx]!);
            if (nl > val[nidx]!) {
              val[nidx] = nl;
              buckets[nl]!.push(nidx);
            }
          }
        }
      }
    };
    // Two sets of level buckets, reused between recomputes (emptied here) so the lists are not grown from nothing every time.
    const newBuckets = (): number[][] => {
      const set = (poolFlip = !poolFlip) ? poolA : poolB;
      for (const l of set) l.length = 0;
      return set;
    };
    const seed = (val: Uint8Array, buckets: number[][], idx: number, level: number): void => {
      if (level > 0 && level > val[idx]!) {
        val[idx] = level;
        buckets[level]!.push(idx);
      }
    };
    /**
     * Seeds from loaded cells just outside the region, on all six sides: their stored light, less what the edge cell takes away.
     * A neighbour section counts as outside for this kind of light when it is not in the region for it.
     */
    const seedBoundary = (val: Uint8Array, buckets: number[][], bit: number, stored: (x: number, y: number, z: number) => number): void => {
      const dirs: [number, number, number][] = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
      for (const [sx, sy, sz, b] of secs) {
        if ((b & bit) === 0) continue;
        for (const [dx, dy, dz] of dirs) {
          const ax = sx + dx, ay = sy + dy, az = sz + dz;
          if (ay < 0 || ay >= nsy) continue; // above or below the world
          if (ax >= 0 && ax < ncx && az >= 0 && az < ncz && (flags[(ay * ncz + az) * ncx + ax]! & bit) !== 0) continue; // inside
          if (!src.loaded(minCx + ax, minCz + az)) continue;
          for (let u = 0; u < 16; u++) {
            for (let v = 0; v < 16; v++) {
              // (gx,gy,gz) is the edge cell inside; the cell beyond it is one step on in (dx,dy,dz).
              let gx: number, gy: number, gz: number;
              if (dx !== 0) { gx = sx * 16 + (dx < 0 ? 0 : 15); gy = sy * 16 + u; gz = sz * 16 + v; }
              else if (dy !== 0) { gx = sx * 16 + u; gy = sy * 16 + (dy < 0 ? 0 : 15); gz = sz * 16 + v; }
              else { gx = sx * 16 + u; gy = sy * 16 + v; gz = sz * 16 + (dz < 0 ? 0 : 15); }
              const by = gy + dy;
              if (by >= H || gy >= H) continue;
              const idx = (gy * nz + gz) * nx + gx;
              seed(val, buckets, idx, stored(x0 + gx + dx, minY + by, z0 + gz + dz) - Math.max(1, filt[idx]!));
            }
          }
        }
      }
    };

    // Block light.
    const block = new Uint8Array(N);
    const bb = newBuckets();
    for (const [sx, sy, sz, b] of secs) {
      if ((b & BLOCK) === 0 || !secData(minCx + sx, sy, minCz + sz).hasEmit) continue;
      for (let y = sy * 16; y < sy * 16 + 16; y++) for (let z = sz * 16; z < sz * 16 + 16; z++) {
        let idx = (y * nz + z) * nx + sx * 16;
        for (let x = 0; x < 16; x++, idx++) if (emit[idx]! > 0) seed(block, bb, idx, emit[idx]!);
      }
    }
    seedBoundary(block, bb, BLOCK, src.storedBlock);
    spread(block, bb, BLOCK);
    const blockDone = performance.now();
    marks.push(blockDone);

    // Sky light.
    const sky = new Uint8Array(N);
    if (src.hasSky()) {
      const sb = newBuckets();
      // Straight down each column from the top of its region. Above the region, if nothing up to the top of the world takes light away, 15 passes down as
      // 15 through cells that take nothing away; below the first cell that takes light the value falls by what the cell takes (at least 1).
      // `top[col]` is the highest cell below 15 (-1 if none); `topY[col]` the highest cell of the region in that column.
      // The column rule's "above" is read from the blocks, not from stored light: mineflayer leaves sections the server did not
      // send light for at 0 (seen live: stored sky is 0 above y 160 in open country). A column is open if every cell above the
      // region, to the top of the world, takes nothing away.
      const shaded = new Uint8Array(nx * nz);
      for (let sz = 0; sz < ncz; sz++) {
        for (let sx = 0; sx < ncx; sx++) {
          let topSec = -1;
          for (let sy = nsy - 1; sy >= 0; sy--) if (flags[(sy * ncz + sz) * ncx + sx]! & SKY) { topSec = sy; break; }
          if (topSec < 0) continue;
          for (let sy = topSec + 1; sy < nsy; sy++) {
            const sh = secData(minCx + sx, sy, minCz + sz).shade;
            for (let i = 0; i < 256; i++) if (sh[i]!) shaded[(sz * 16 + (i >> 4)) * nx + sx * 16 + (i & 15)] = 1;
          }
        }
      }
      const top = new Int16Array(nx * nz).fill(-1);
      const topY = new Int16Array(nx * nz).fill(-1);
      // `lo[col]`: the lowest cell the column pass wrote (below it everything is 0); a column with no pass has nothing to push.
      const lo = new Int16Array(nx * nz).fill(32000);
      for (let sz = 0; sz < ncz; sz++) {
        for (let sx = 0; sx < ncx; sx++) {
          let topSec = -1;
          for (let sy = nsy - 1; sy >= 0; sy--) if (flags[(sy * ncz + sz) * ncx + sx]! & SKY) { topSec = sy; break; }
          if (topSec < 0) continue;
          const ty = topSec * 16 + 15;
          for (let z = sz * 16; z < sz * 16 + 16; z++) {
            for (let x = sx * 16; x < sx * 16 + 16; x++) {
              const col = z * nx + x;
              topY[col] = ty;
              if (shaded[col]) { top[col] = ty; continue; } // seeded from the edge instead
              let cur = 15;
              for (let y = ty; y >= 0; y--) {
                const idx = (y * nz + z) * nx + x;
                const f = filt[idx]!;
                if (!(cur === 15 && f === 0)) {
                  if (top[col]! < 0) top[col] = y;
                  cur = Math.max(0, cur - Math.max(1, f));
                }
                sky[idx] = cur;
                lo[col] = y;
                if (cur === 0) break; // the array starts at 0
              }
            }
          }
        }
      }
      // Sideways spread starts from cells that can still improve a neighbour. A full-15 cell whose four sides are 14 or more cannot:
      // a 15 cell at height y has a low side only if a neighbouring column is shadowed at that height, so only heights up to the
      // highest neighbouring shadow are looked at.
      const columnsDone = performance.now();
      const inSky = (x: number, y: number, z: number): boolean => (flags[fi(x, y, z)]! & SKY) !== 0;
      for (let z = 0; z < nz; z++) {
        for (let x = 0; x < nx; x++) {
          const col = z * nx + x;
          if (topY[col]! < 0) continue;
          let reach = top[col]!;
          if (x > 0) reach = Math.max(reach, top[col - 1]!);
          if (x < nx - 1) reach = Math.max(reach, top[col + 1]!);
          if (z > 0) reach = Math.max(reach, top[col - nx]!);
          if (z < nz - 1) reach = Math.max(reach, top[col + nx]!);
          const yMax = Math.min(reach, topY[col]!);
          for (let y = lo[col]!; y <= yMax; y++) {
            const idx = (y * nz + z) * nx + x;
            const v = sky[idx]!;
            if (v === 0) continue;
            if (v === 15) {
              const lowSide =
                (x > 0 && inSky(x - 1, y, z) && sky[idx - 1]! < 14) ||
                (x < nx - 1 && inSky(x + 1, y, z) && sky[idx + 1]! < 14) ||
                (z > 0 && inSky(x, y, z - 1) && sky[idx - nx]! < 14) ||
                (z < nz - 1 && inSky(x, y, z + 1) && sky[idx + nx]! < 14);
              if (!lowSide) continue;
            }
            sb[v]!.push(idx);
          }
        }
      }
      const seedsDone = performance.now();
      seedBoundary(sky, sb, SKY, src.storedSky);
      spread(sky, sb, SKY);
      marks.push(columnsDone, seedsDone);
    }

    c.block = block;
    c.sky = sky;
    c.computed = true;
    last.ms = performance.now() - t0;
    last.readMs = readDone - t0;
    const t1 = performance.now();
    last.phases = [readDone, ...marks, t1].map((m, i, a) => ((m - (i ? a[i - 1]! : t0))).toFixed(0)).join("/");
    last.cells = secs.length * 4096;
    last.sections = secs.length;
    last.recomputes++;
  }

  /** The answer for a cell inside a worked-out cluster's region (null outside it). */
  function readCell(c: Cluster, fx: number, fy: number, fz: number): { block: number; sky: number } {
    const ly = fy - src.minY();
    const gx = fx - c.minCx * 16;
    const gz = fz - c.minCz * 16;
    const idx = (ly * c.ncz * 16 + gz) * (c.ncx * 16) + gx;
    const bits = c.flags[((ly >> 4) * c.ncz + (gz >> 4)) * c.ncx + (gx >> 4)]!;
    return { block: bits & BLOCK ? c.block![idx]! : src.storedBlock(fx, fy, fz), sky: c.sky![idx]! };
  }

  return {
    last,
    computeFor(sections) {
      const saved = { ...last };
      const keys = sections.map(([cx, sy, cz]) => secKey(cx, sy, cz)).sort((a, b) => a - b);
      const c = shape("compare", keys);
      compute(c);
      Object.assign(last, saved);
      return (x, y, z) => {
        const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
        const ly = fy - src.minY();
        const sx = Math.floor(fx / 16) - c.minCx, sz = Math.floor(fz / 16) - c.minCz;
        if (ly < 0 || ly >= src.height() || sx < 0 || sz < 0 || sx >= c.ncx || sz >= c.ncz || !c.flags[((ly >> 4) * c.ncz + sz) * c.ncx + sx]) return null;
        return readCell(c, fx, fy, fz);
      };
    },
    noteChange(x, y, z) {
      const cx = Math.floor(x / 16);
      const cz = Math.floor(z / 16);
      const sy = Math.floor((Math.floor(y) - src.minY()) / 16);
      const k = secKey(cx, sy, cz);
      last.changes++;
      secCache.delete(k);
      if (!dirty.has(k)) {
        dirty.add(k);
        const ck = colKey(cx, cz);
        const s = dirtyByChunk.get(ck);
        if (s) s.add(k); else dirtyByChunk.set(ck, new Set([k]));
        version++;
        return;
      }
      // Already dirty: any worked-out cluster that holds this section is out of date.
      for (const [sig, c] of cache) {
        const sx = cx - c.minCx, sz = cz - c.minCz;
        if (sx >= 0 && sz >= 0 && sx < c.ncx && sz < c.ncz && sy >= 0 && sy < c.nsy && c.flags[(sy * c.ncz + sz) * c.ncx + sx]) cache.delete(sig);
      }
      version++;
    },
    changedNear(x, y, z) {
      const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
      const sy = Math.floor((Math.floor(y) - src.minY()) / 16);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (dirty.has(secKey(cx + dx, sy + dy, cz + dz))) return true;
      return false;
    },
    noteNeutral() {
      last.neutral++;
    },
    noteChunkLoaded(cx, cz) {
      const ck = colKey(cx, cz);
      const s = dirtyByChunk.get(ck);
      for (let sy = 0, n = Math.ceil(src.height() / 16); sy < n; sy++) secCache.delete(secKey(cx, sy, cz));
      if (!s) return;
      for (const k of s) dirty.delete(k);
      dirtyByChunk.delete(ck);
      version++;
    },
    focus(x, z) {
      focusAt = { x, z };
    },
    lightAt(x, y, z) {
      if (dirty.size === 0) return null;
      if (builtVersion !== version || builtFocus !== focusKey()) relink();
      const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
      const ly = fy - src.minY();
      if (ly < 0 || ly >= src.height()) return null;
      const c = owner.get(secKey(Math.floor(fx / 16), ly >> 4, Math.floor(fz / 16)));
      if (!c) return null;
      if (!c.computed) compute(c);
      return readCell(c, fx, fy, fz);
    },
  };
}
