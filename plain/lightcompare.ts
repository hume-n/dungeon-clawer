/**
 * PLAIN_LIGHT_COMPARE=1, for finding faults only (never in an answer; default off). Once, PLAIN_LIGHT_COMPARE_AT seconds
 * (default 25) after spawn, before anything has been changed: work out light with our engine over every loaded section within
 * 48 blocks of the body, as if all were dirty (Light.computeFor; the real dirty state is not touched), and compare it cell by cell
 * with the light the game stored. Only cells that take no light away are compared (solid cells store 0). Writes
 * /data/mcp/lightcompare-<seconds>.json and one line to stderr.
 *
 * Sections the game sent no light for (some air and every stored sky value 0) are left out of the sky comparison: mineflayer
 * leaves such sections at 0 (seen live above y 160 in open country).
 * A "verified" chunk is one where the game's stored block light at every emitter is at least that emitter's strength, as the
 * game's own light must be; the stored light of other chunks is visibly incomplete in the primed test world.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import type { Light, LightSource } from "./light.js";

interface Optics {
  emit(id: number): number;
  filter(id: number): number;
}

const mk = () => ({ compared: 0, exact: 0, off1: 0, off2plus: 0, litCompared: 0, litOff2plus: 0, engineHigher: 0, engineLower: 0, hist: {} as Record<string, number> });
type Tally = ReturnType<typeof mk>;
function tally(t: Tally, d: number, st: number, en: number): void {
  t.compared++;
  if (d === 0) t.exact++; else if (Math.abs(d) === 1) t.off1++; else t.off2plus++;
  if (st > 0 || en > 0) {
    t.litCompared++;
    if (Math.abs(d) >= 2) t.litOff2plus++;
  }
  if (d > 0) t.engineHigher++; else if (d < 0) t.engineLower++;
  t.hist[d] = (t.hist[d] ?? 0) + 1;
}

/** PLAIN_LIGHT_WATCH="x y z": log, to /data/mcp/lightwatch.txt, when the game's stored light at that cell changes, and each chunk/light packet for its chunk. */
function watch(bot: any, source: LightSource): void {
  const spec = (process.env.PLAIN_LIGHT_WATCH ?? "").trim();
  if (!spec) return;
  const [x, y, z] = spec.split(" ").map(Number) as [number, number, number];
  const t0 = Date.now();
  const log = (line: string) => appendFileSync("/data/mcp/lightwatch.txt", `${Date.now() - t0}ms ${line}\n`);
  bot._client.on("packet", (data: any, meta: { name: string }) => {
    if ((meta.name === "update_light" || meta.name === "map_chunk") && (data.chunkX ?? data.x) === Math.floor(x / 16) && (data.chunkZ ?? data.z) === Math.floor(z / 16)) log(`packet ${meta.name}`);
  });
  let last = "";
  bot.once("spawn", () =>
    setInterval(() => {
      const here = source.loaded(Math.floor(x / 16), Math.floor(z / 16))
        ? [-32, -16, -1, 0, 1, 16, 32].map((dy) => `y${dy >= 0 ? "+" : ""}${dy}:${source.storedBlock(x, y + dy, z)}/${source.storedSky(x, y + dy, z)}`).join(" ")
        : "unloaded";
      if (here !== last) {
        log(`stored block/sky at the cell ${here}`);
        last = here;
      }
    }, 200),
  );
}

export function maybeCompare(bot: any, light: Light, source: LightSource, optics: () => Optics, stateAt: (x: number, y: number, z: number) => number): void {
  watch(bot, source);
  if (process.env.PLAIN_LIGHT_COMPARE !== "1") return;
  const secondsAt = Number(process.env.PLAIN_LIGHT_COMPARE_AT ?? 25);
  bot.once("spawn", () =>
    setTimeout(() => {
      try {
        run(bot, light, source, optics(), stateAt, secondsAt);
      } catch (e) {
        console.error(`light compare failed: ${(e as Error).stack}`);
      }
    }, secondsAt * 1000),
  );
}

function run(bot: any, light: Light, source: LightSource, o: Optics, stateAt: (x: number, y: number, z: number) => number, secondsAt: number): void {
  const p = bot.entity.position;
  const minY = source.minY();
  const nsy = Math.ceil(source.height() / 16);
  const nameOf = (id: number): string => bot.registry.blocksByStateId[id]?.name ?? "?";
  const secs: [number, number, number][] = [];
  for (let cx = Math.floor((p.x - 48) / 16); cx <= Math.floor((p.x + 48) / 16); cx++)
    for (let cz = Math.floor((p.z - 48) / 16); cz <= Math.floor((p.z + 48) / 16); cz++)
      if (source.loaded(cx, cz)) for (let sy = 0; sy < nsy; sy++) secs.push([cx, sy, cz]);
  const t0 = Date.now();
  const at = light.computeFor(secs);
  const computeMs = Date.now() - t0;
  const cellOf = (cx: number, cz: number, sy: number, i: number): [number, number, number] => [cx * 16 + (i & 15), minY + sy * 16 + (i >> 8), cz * 16 + ((i >> 4) & 15)];

  // Does the stored light at each emitter reach the emitter's strength? If the stored light is true, it must.
  const selfCheck: Record<string, { cells: number; atLeastEmit: number; below: Record<string, number> }> = {};
  const chunkEmit: Record<string, { n: number; ok: number }> = {};
  const secEmit: Record<string, { n: number; ok: number }> = {};
  const shiftOk: Record<string, number> = {};
  const bright: [number, number, number, number][] = [];
  let shiftTotal = 0;
  let nearestLichen: any = null;
  for (const [cx, sy, cz] of secs) {
    for (let i = 0; i < 4096; i++) {
      const [x, y, z] = cellOf(cx, cz, sy, i);
      const id = stateAt(x, y, z);
      const e = o.emit(id);
      if (e <= 0) continue;
      const name = nameOf(id);
      const sc = (selfCheck[name] ??= { cells: 0, atLeastEmit: 0, below: {} });
      sc.cells++;
      const st = source.storedBlock(x, y, z);
      if (st >= e) sc.atLeastEmit++; else sc.below[e - st] = (sc.below[e - st] ?? 0) + 1;
      // Is the stored light perhaps shifted? Count emitters whose stored light would reach their strength if read from an offset cell.
      shiftTotal++;
      for (const [sdx, sdy, sdz] of [[0, -32, 0], [0, -16, 0], [0, 16, 0], [0, 32, 0], [-16, 0, 0], [16, 0, 0], [0, 0, -16], [0, 0, 16], [0, -1, 0], [0, 1, 0]] as const) {
        if (source.storedBlock(x + sdx, y + sdy, z + sdz) >= e) shiftOk[`${sdx},${sdy},${sdz}`] = (shiftOk[`${sdx},${sdy},${sdz}`] ?? 0) + 1;
      }
      // Nibble-order test: block light is stored two cells to a byte (cells side by side in x). Read with the pair swapped:
      if (source.storedBlock(x ^ 1, y, z) >= e) shiftOk["xor x"] = (shiftOk["xor x"] ?? 0) + 1;
      if (source.storedBlock(x, y, z ^ 1) >= e) shiftOk["xor z"] = (shiftOk["xor z"] ?? 0) + 1;
      if (source.storedBlock(x, y ^ 1, z) >= e) shiftOk["xor y"] = (shiftOk["xor y"] ?? 0) + 1;
      if (e >= 12 && st >= e) bright.push([x, y, z, e]);
      const ce = (chunkEmit[`${cx},${cz}`] ??= { n: 0, ok: 0 });
      ce.n++;
      if (st >= e) ce.ok++;
      const se = (secEmit[`${cx},${sy},${cz}`] ??= { n: 0, ok: 0 });
      se.n++;
      if (st >= e) se.ok++;
      if (name === "glow_lichen" && st > 0) {
        const dd = Math.abs(x - p.x) + Math.abs(y - p.y) + Math.abs(z - p.z);
        if (!nearestLichen || dd < nearestLichen.dd) nearestLichen = { dd, x, y, z };
      }
    }
  }
  /** A verified section: it holds an emitter, and in it and all 26 sections around it every emitter's stored light reaches its strength. */
  const verifiedSection = (cx: number, sy: number, cz: number): boolean => {
    const own = secEmit[`${cx},${sy},${cz}`];
    if (!own || own.n === 0) return false;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const c = secEmit[`${cx + dx},${sy + dy},${cz + dz}`];
      if (c && c.ok !== c.n) return false;
    }
    return true;
  };

  const stats = { block: mk(), sky: mk() };
  const untouched = { block: mk(), sky: mk() }; // cells whose section and its 26 neighbours saw no light-relevant block change since the chunk arrived
  const touched = { block: mk(), sky: mk() };
  const skyDiffNames: Record<string, number> = {};
  const skyDiffRing: Record<string, number> = {};
  const skyDiffWhere: Record<string, number> = {};
  const skySample: any[] = [];
  const verified = mk();
  const verifiedSky = mk();
  const worst: any[] = [];
  const byChunk: Record<string, { cells: number; block2: number; sky2: number }> = {};
  let skippedSkySections = 0;
  for (const [cx, sy, cz] of secs) {
    let air = 0, skyAny = 0;
    for (let i = 0; i < 4096; i++) {
      const [x, y, z] = cellOf(cx, cz, sy, i);
      if (o.filter(stateAt(x, y, z)) === 0) air++;
      if (source.storedSky(x, y, z) > 0) skyAny++;
    }
    const skipSky = skyAny === 0 && air >= 64;
    if (skipSky) skippedSkySections++;
    const isVerified = verifiedSection(cx, sy, cz);
    for (let i = 0; i < 4096; i++) {
      const [x, y, z] = cellOf(cx, cz, sy, i);
      const id = stateAt(x, y, z);
      if (o.filter(id) !== 0) continue;
      const eng = at(x, y, z);
      if (!eng) continue;
      for (const kind of ["block", "sky"] as const) {
        if (kind === "sky" && skipSky) continue;
        const st = kind === "block" ? source.storedBlock(x, y, z) : source.storedSky(x, y, z);
        const en = kind === "block" ? eng.block : eng.sky;
        const d = en - st;
        tally(stats[kind], d, st, en);
        tally((light.changedNear(x, y, z) ? touched : untouched)[kind], d, st, en);
        if (kind === "sky" && d !== 0 && !light.changedNear(x, y, z)) {
          const nm = nameOf(id);
          skyDiffNames[nm] = (skyDiffNames[nm] ?? 0) + 1;
          const ring = `${Math.floor(Math.max(Math.abs(x - p.x), Math.abs(z - p.z)) / 8) * 8}`;
          skyDiffRing[ring] = (skyDiffRing[ring] ?? 0) + 1;
          const lyy = (y - minY) % 16;
          const lx = ((x % 16) + 16) % 16, lz = ((z % 16) + 16) % 16;
          const where = `y${lyy === 0 ? "=0" : lyy === 15 ? "=15" : "mid"} x${lx === 0 || lx === 15 ? "edge" : "mid"} z${lz === 0 || lz === 15 ? "edge" : "mid"}`;
          skyDiffWhere[where] = (skyDiffWhere[where] ?? 0) + 1;
          if (skySample.length < 25 && Math.abs(d) >= 2 && Math.random() < 0.05) skySample.push({ x, y, z, name: nm, engine: en, stored: st, blocker: (() => { for (let yy = y + 1; yy < minY + source.height(); yy++) { const bid = stateAt(x, yy, z); if (o.filter(bid) > 0) return [nameOf(bid), yy, o.filter(bid), source.storedSky(x, yy, z)]; } return null; })(), below: [stateAt(x, y - 1, z), source.storedSky(x, y - 1, z)] });
        }
        if (isVerified) tally(kind === "block" ? verified : verifiedSky, d, st, en);
        const bc = (byChunk[`${cx},${cz}`] ??= { cells: 0, block2: 0, sky2: 0 });
        if (kind === "block") bc.cells++;
        if (Math.abs(d) >= 2) {
          if (kind === "block") bc.block2++; else bc.sky2++;
          worst.push({ kind, x, y, z, name: nameOf(id), engine: en, stored: st, d, verifiedSection: isVerified });
          if (worst.length > 4000) {
            worst.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
            worst.length = 200;
          }
        }
      }
    }
  }
  // Spreading rules on their own: cells within 4 steps of an emitter of strength 12+ whose stored light is complete (reaches its
  // strength). There that emitter's light dominates, so engine and game should agree whatever else is missing from the stored data.
  const nearBright = mk();
  const nearSeen = new Set<string>();
  const nearWorst: any[] = [];
  for (const [bx, by, bz, be] of bright) {
    for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) for (let dz = -4; dz <= 4; dz++) {
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 4) continue;
      const x = bx + dx, y = by + dy, z = bz + dz;
      const key = `${x},${y},${z}`;
      if (nearSeen.has(key)) continue;
      nearSeen.add(key);
      const id = stateAt(x, y, z);
      if (o.filter(id) !== 0 || o.emit(id) > 0) continue;
      const eng = at(x, y, z);
      if (!eng) continue;
      const st = source.storedBlock(x, y, z);
      tally(nearBright, eng.block - st, st, eng.block);
      if (Math.abs(eng.block - st) >= 2 && nearWorst.length < 40) nearWorst.push({ x, y, z, name: nameOf(id), engine: eng.block, stored: st, emitter: [bx, by, bz, be] });
    }
  }
  worst.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  const top = worst.slice(0, 30);
  const nearestEmitter = (w: { x: number; y: number; z: number }, r: number) => {
    let best: any = null;
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
      const id = stateAt(w.x + dx, w.y + dy, w.z + dz);
      const e = o.emit(id);
      if (e <= 0) continue;
      const dist = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
      if (!best || dist < best.dist) best = { name: nameOf(id), emit: e, dist };
    }
    return best;
  };
  for (const w of top) w.nearestEmitter = nearestEmitter(w, 10);
  // Which emitters sit near the block-light disagreements in verified chunks (the ones that can be trusted)?
  const verifiedEmitters: Record<string, number> = {};
  const vsample = worst.filter((w) => w.kind === "block" && w.verifiedSection);
  const vstep = Math.max(1, Math.floor(vsample.length / 300));
  for (let i = 0; i < vsample.length; i += vstep) {
    const w = vsample[i];
    const b = nearestEmitter(w, 8);
    const k = `${w.d > 0 ? "engineHigher" : "engineLower"}:${b ? b.name : "none within 8"}`;
    verifiedEmitters[k] = (verifiedEmitters[k] ?? 0) + 1;
  }
  const lichenNeighbourhood: unknown[] = [];
  if (nearestLichen) {
    const L = nearestLichen;
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
      const id = stateAt(L.x + dx, L.y + dy, L.z + dz);
      if (o.filter(id) === 15 && o.emit(id) === 0) continue;
      const ee = at(L.x + dx, L.y + dy, L.z + dz);
      lichenNeighbourhood.push([dx, dy, dz, nameOf(id), o.emit(id), o.filter(id), source.storedBlock(L.x + dx, L.y + dy, L.z + dz), ee?.block ?? null, source.storedSky(L.x + dx, L.y + dy, L.z + dz), ee?.sky ?? null]);
    }
  }
  const out = {
    secondsAfterSpawn: secondsAt, body: [p.x, p.y, p.z], sections: secs.length, computeMs, skippedSkySections,
    ...stats, untouched, touched, skyDiffNames, skyDiffRing, skyDiffWhere, skySample, nearBright, nearWorst, verifiedBlock: verified, verifiedSky, verifiedSections: secs.filter(([cx, sy, cz]) => verifiedSection(cx, sy, cz)).length,
    shiftTotal, shiftOk, selfCheck, chunkEmit, secEmit, byChunk, verifiedEmitters, nearestLichen, lichenNeighbourhood, worst30: top,
  };
  writeFileSync(`/data/mcp/lightcompare-${secondsAt}.json`, JSON.stringify(out, null, 1));
  const brief = (t: Tally) => ({ ...t, hist: undefined });
  console.error(`light compare: ${secs.length} sections, block ${JSON.stringify(brief(stats.block))} sky ${JSON.stringify(brief(stats.sky))} verified block ${JSON.stringify(brief(verified))}`);
}
