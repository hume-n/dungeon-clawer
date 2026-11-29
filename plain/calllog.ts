/**
 * The call log, for the researchers. Never shown to a model.
 * One JSON line per tool call, and every call goes through one queue.
 */
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

export const DEFAULT_CALL_LOG = "/data/mcp/plain-calls.jsonl";

/** `bot.time.age` is refreshed about once a second; between refreshes count 50 ms per tick, at most 40. */
export function tickAt(age: number, refreshedAt: number, now: number): number {
  return age + Math.min(40, Math.max(0, Math.floor((now - refreshedAt) / 50)));
}

/** A clock of game ticks over a bot that emits "time" when the world's age is refreshed. */
export function makeTicker(bot: { time: { age: number }; on(e: string, f: () => void): unknown }, now = Date.now): () => number {
  let refreshedAt = now();
  bot.on("time", () => {
    refreshedAt = now();
  });
  return () => tickAt(bot.time.age, refreshedAt, now());
}

export interface Snapshot {
  health: number;
  food: number;
  position: [number, number, number];
  dimension: string;
  deaths: number;
  /** Anything a tool left for the record on this call. */
  extra?: Record<string, unknown>;
}

export interface CallLogOptions {
  path?: string;
  tick: () => number;
  snapshot: () => Snapshot;
  now?: () => number;
}

export function makeCallLog(options: CallLogOptions) {
  const file = options.path ?? process.env.PLAIN_CALL_LOG ?? DEFAULT_CALL_LOG;
  const now = options.now ?? Date.now;
  let seq = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const write = async (record: unknown): Promise<void> => {
    try {
      await mkdir(path.dirname(file), { recursive: true });
      await appendFile(file, `${JSON.stringify(record)}\n`, "utf8");
    } catch (cause) {
      console.error(`call log write failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };

  return {
    start(coordinates: boolean, tools: string[], darkness = true, darknessFloor?: number, skyFloor?: number, minFaceDots?: number): Promise<void> {
      return write({
        event: "start",
        tick: options.tick(),
        wall: now(),
        coordinates: coordinates ? "on" : "off",
        darkness: darkness ? "on" : "off",
        ...(darknessFloor === undefined ? {} : { darkness_floor: darknessFloor }),
        ...(skyFloor === undefined ? {} : { darkness_floor_sky: skyFloor }),
        // The size a face must have on a 1080-line screen for look's second pass to name it. Read from film: Assay's ruling, 27 November 2026.
        ...(minFaceDots === undefined ? {} : { min_face_dots: minFaceDots, min_face_dots_read_from_film: true }),
        tools,
      });
    },
    /** Run one call at a time. Logs the exact text returned; a thrown error is logged and rethrown. */
    run(tool: string, args: unknown, fn: () => Promise<string>): Promise<string> {
      const turn = queue.then(async () => {
        const base = { seq: ++seq, tool, args, tick_start: options.tick(), wall_start: now() };
        let result = "";
        let error: string | undefined;
        let thrown: unknown;
        try {
          result = await fn();
        } catch (cause) {
          thrown = cause;
          error = cause instanceof Error ? cause.message : String(cause);
        }
        const s = options.snapshot();
        await write({
          ...base,
          tick_end: options.tick(),
          wall_end: now(),
          ok: error === undefined,
          result,
          ...(error === undefined ? {} : { error }),
          health: s.health,
          food: s.food,
          position: s.position,
          dimension: s.dimension,
          deaths: s.deaths,
          ...(s.extra ?? {}),
        });
        if (error !== undefined) throw thrown;
        return result;
      });
      queue = turn.catch(() => undefined);
      return turn;
    },
  };
}
