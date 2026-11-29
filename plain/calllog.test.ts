import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeCallLog, makeTicker, tickAt } from "./calllog.js";

const root = mkdtempSync(path.join(tmpdir(), "plain-calllog-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("tick: the age plus 50 ms per tick since the refresh, at most 40", () => {
  expect(tickAt(1000, 5000, 5000)).toBe(1000);
  expect(tickAt(1000, 5000, 5049)).toBe(1000);
  expect(tickAt(1000, 5000, 5050)).toBe(1001);
  expect(tickAt(1000, 5000, 5500)).toBe(1010);
  expect(tickAt(1000, 5000, 60000)).toBe(1040);
});

test("the ticker restarts its count when the world's age is refreshed", () => {
  let wall = 0;
  const handlers: Record<string, () => void> = {};
  const bot = { time: { age: 100 }, on: (e: string, f: () => void) => void (handlers[e] = f) };
  const tick = makeTicker(bot, () => wall);
  wall = 200;
  expect(tick()).toBe(104);
  bot.time.age = 120;
  handlers.time!();
  expect(tick()).toBe(120);
});

const snapshot = () => ({ health: 18, food: 17, position: [1, 64, 2] as [number, number, number], dimension: "overworld", deaths: 1 });

test("start line and call lines have the agreed shape", async () => {
  const file = path.join(root, "a", "calls.jsonl");
  let tick = 100;
  let wall = 1000;
  const log = makeCallLog({ path: file, tick: () => tick, snapshot, now: () => wall });
  await log.start(false, ["look", "status"]);
  const text = await log.run("look", { yaw: 90 }, async () => {
    tick = 103;
    wall = 1150;
    return "Facing yaw 90, pitch 0.";
  });
  expect(text).toBe("Facing yaw 90, pitch 0.");
  const lines = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  expect(lines[0]).toEqual({ event: "start", tick: 100, wall: 1000, coordinates: "off", darkness: "on", tools: ["look", "status"] });
  expect(lines[1]).toEqual({
    seq: 1,
    tool: "look",
    args: { yaw: 90 },
    tick_start: 100,
    tick_end: 103,
    wall_start: 1000,
    wall_end: 1150,
    ok: true,
    result: "Facing yaw 90, pitch 0.",
    health: 18,
    food: 17,
    position: [1, 64, 2],
    dimension: "overworld",
    deaths: 1,
  });
});

test("a thrown error is logged with ok false and rethrown", async () => {
  const file = path.join(root, "b", "calls.jsonl");
  const log = makeCallLog({ path: file, tick: () => 0, snapshot });
  await expect(log.run("dig", {}, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  const line = JSON.parse(readFileSync(file, "utf8").trim());
  expect(line.ok).toBe(false);
  expect(line.error).toBe("boom");
  expect(line.result).toBe("");
});

test("calls run one at a time, in order", async () => {
  const file = path.join(root, "c", "calls.jsonl");
  const log = makeCallLog({ path: file, tick: () => 0, snapshot });
  const order: string[] = [];
  const slow = log.run("a", {}, async () => {
    order.push("a start");
    await new Promise((r) => setTimeout(r, 30));
    order.push("a end");
    return "a";
  });
  const fast = log.run("b", {}, async () => {
    order.push("b start");
    return "b";
  });
  await Promise.all([slow, fast]);
  expect(order).toEqual(["a start", "a end", "b start"]);
  expect(readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l).seq)).toEqual([1, 2]);
});

test("a failed log write does not fail the call", async () => {
  const log = makeCallLog({ path: "/proc/nowhere/calls.jsonl", tick: () => 0, snapshot });
  expect(await log.run("status", {}, async () => "fine")).toBe("fine");
});

test("the start line carries both floors and the face-size number, marked as read from film", async () => {
  const file = path.join(root, "startline", "calls.jsonl");
  const log = makeCallLog({ path: file, tick: () => 1, snapshot, now: () => 1 });
  await log.start(true, ["look"], true, 5, 4, 64);
  const first = JSON.parse(readFileSync(file, "utf8").split("\n")[0]!);
  expect(first).toMatchObject({ darkness: "on", darkness_floor: 5, darkness_floor_sky: 4, min_face_dots: 64, min_face_dots_read_from_film: true });
});
