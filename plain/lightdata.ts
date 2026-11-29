/**
 * What each block state does to light: how much it gives off (emit) and how much it takes away (filter).
 *
 * Ours (wick, 2026-11-26). Found 26 November: the registry (minecraft-data) holds ONE emitLight per
 * block, not per state, and it is wrong for several blocks. glow_lichen reads 0 (the game: 7); a furnace reads 0
 * lit or not (lit: 13); a campfire, a redstone torch and a copper bulb read the same lit or unlit; a candle reads 0
 * (lit: 3 a candle). So the registry's number is the starting point and the table below corrects it, reading the
 * state's own properties (lit, candles, pickles, charges, level, berries, waterlogged).
 * Filter (light taken away) is taken from the registry as it is.
 */

interface RegBlock {
  name: string;
  minStateId: number;
  emitLight?: number;
  filterLight?: number;
  states?: { name: string; type: string; num_values: number; values?: string[] }[];
}
export interface Registry {
  blocksByStateId: Record<number, RegBlock | undefined>;
}

type Props = Record<string, string | boolean>;

/** The state's properties. The last property in the list changes fastest as the state id goes up; a bool's first value is true. */
export function propsOf(block: RegBlock, id: number): Props {
  const out: Props = {};
  let idx = id - block.minStateId;
  const states = block.states ?? [];
  for (let i = states.length - 1; i >= 0; i--) {
    const s = states[i]!;
    const v = idx % s.num_values;
    idx = (idx - v) / s.num_values;
    out[s.name] = s.values ? s.values[v]! : s.type === "bool" ? v === 0 : String(v);
  }
  return out;
}

const COPPER_BULB: Record<string, number> = { copper_bulb: 15, exposed_copper_bulb: 12, weathered_copper_bulb: 8, oxidized_copper_bulb: 4 };

/** The game's emission for a block state, where the registry's single number is wrong; null means "the registry is right". */
export function emitOverride(name: string, p: Props): number | null {
  if (name === "glow_lichen") return 7;
  if (name === "furnace" || name === "blast_furnace" || name === "smoker") return p.lit === true ? 13 : 0;
  if (name === "redstone_ore" || name === "deepslate_redstone_ore") return p.lit === true ? 9 : 0;
  if (name === "redstone_lamp") return p.lit === true ? 15 : 0;
  if (name === "redstone_torch" || name === "redstone_wall_torch") return p.lit === true ? 7 : 0;
  if (name === "campfire") return p.lit === true ? 15 : 0;
  if (name === "soul_campfire") return p.lit === true ? 10 : 0;
  if (name.endsWith("candle")) return p.lit === true ? 3 * Number(p.candles) : 0;
  if (name.endsWith("candle_cake")) return p.lit === true ? 3 : 0;
  const bulb = COPPER_BULB[name.replace(/^waxed_/, "")];
  if (bulb !== undefined) return p.lit === true ? bulb : 0;
  if (name === "light") return Number(p.level);
  if (name === "sea_pickle") return p.waterlogged === true ? 3 + 3 * Number(p.pickles) : 0;
  if (name === "respawn_anchor") return [0, 3, 7, 11, 15][Number(p.charges)] ?? 0;
  if (name === "cave_vines" || name === "cave_vines_plant") return p.berries === true ? 14 : 0;
  return null;
}

/** Emit and filter by state id, remembered. An unknown state id is air. */
export function makeOptics(registry: Registry): { emit(id: number): number; filter(id: number): number } {
  const emits = new Int8Array(1 << 16).fill(-1);
  const filters = new Int8Array(1 << 16).fill(-1);
  return {
    emit(id) {
      let e = emits[id]!;
      if (e < 0) {
        const b = registry.blocksByStateId[id];
        e = b ? emitOverride(b.name, propsOf(b, id)) ?? b.emitLight ?? 0 : 0;
        emits[id] = e;
      }
      return e;
    },
    filter(id) {
      let f = filters[id]!;
      if (f < 0) {
        f = registry.blocksByStateId[id]?.filterLight ?? 0;
        filters[id] = f;
      }
      return f;
    },
  };
}

/** Does swapping state `a` for state `b` change how light behaves? If not, the change is light-neutral and is dropped. */
export function changesLight(optics: { emit(id: number): number; filter(id: number): number }, a: number, b: number): boolean {
  return optics.emit(a) !== optics.emit(b) || optics.filter(a) !== optics.filter(b);
}

/**
 * Found 26 November by comparing our light with what the game stored (lightcompare.ts): the stored light mineflayer hands out is
 * scrambled along x. The game sends each 16-cell row as 8 bytes, two cells to a byte, low half first; mineflayer's loader
 * (loadParsedLight, in prismarine-chunk) reads each 8 bytes as one number with the bytes in reverse order. So the value read at
 * a cell is really the value of another cell in the same row: the cell at row position k (0..15) holds the value of
 * position 14 - 2 * (k >> 1) + (k & 1). This returns the x to read at to get the true stored light of block column x.
 */
export function unscrambleX(x: number): number {
  const k = ((x % 16) + 16) % 16;
  return x - k + (14 - 2 * (k >> 1) + (k & 1));
}
