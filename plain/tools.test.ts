import { expect, test } from "bun:test";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeTools, runTool, type Context, type Tool } from "./body.js";
import { makeFrame } from "./frame.js";
import { makeCallLog } from "./calllog.js";
import {
  NOTEBOOK_READ_DESCRIPTION,
  NOTEBOOK_READ_INHERITED_DESCRIPTION,
  NOTEBOOK_WRITE_DESCRIPTION,
  notebookTools,
} from "./notebook.js";

const spec = readFileSync(fileURLToPath(new URL("./SPEC.md", import.meta.url)), "utf8");
const fromSpec = [...spec.matchAll(/^\d+\. +`(\w+)` : "([^"]*)"/gm)].map((m) => [m[1]!, m[2]!] as const);

const BODY_NAMES = ["look", "hold_keys", "walk_to", "dig", "place", "swing", "use", "equip", "craft", "drop", "move_item", "status", "chat"];

test("SPEC.md lists the thirteen body tools", () => {
  expect(fromSpec.map(([name]) => name)).toEqual(BODY_NAMES);
});

test("tool list: exactly the spec's names, in both frames", () => {
  for (const on of [false, true]) expect(makeTools(makeFrame(on)).map((t) => t.name)).toEqual(BODY_NAMES);
});

test("every description equals the text in SPEC.md", () => {
  const tools = makeTools(makeFrame(false));
  for (const [name, description] of fromSpec) {
    expect(tools.find((t) => t.name === name)!.description).toBe(description);
  }
});

test("notebook tool descriptions, and the inherited tool only when its file exists", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "plain-tools-"));
  try {
    const inheritedPath = path.join(dir, "inherited.md");
    const config = { path: path.join(dir, "nb.md"), inheritedPath };
    expect(notebookTools(config).map((t) => t.name)).toEqual(["notebook_read", "notebook_write"]);
    writeFileSync(inheritedPath, "x");
    const tools = notebookTools(config);
    expect(tools.map((t) => [t.name, t.description])).toEqual([
      ["notebook_read", "Read your notebook. Returns its whole text."],
      ["notebook_write", "Replace the whole text of your notebook with `text`."],
      ["notebook_read_inherited", "Read the notebook left by an earlier session. Read-only."],
    ]);
    expect([NOTEBOOK_READ_DESCRIPTION, NOTEBOOK_WRITE_DESCRIPTION, NOTEBOOK_READ_INHERITED_DESCRIPTION].length).toBe(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("argument descriptions that the spec fixes", () => {
  const byName = new Map(makeTools(makeFrame(false)).map((t) => [t.name, t] as [string, Tool]));
  const ticks = "Game ticks; 20 ticks are one second.";
  expect((byName.get("hold_keys")!.schema.ticks as any).description).toBe(ticks);
  expect((byName.get("use")!.schema.ticks as any).description).toBe(ticks);
  const look = byName.get("look")!.schema as any;
  expect(look.yaw.description).toBe("Degrees: 0 north, 90 east, 180 south, 270 west.");
  expect(look.pitch.description).toBe("Degrees: 90 straight up, -90 straight down.");
  expect(look.at.description).toBe("Face this position.");
  expect(look.kind.description).toBe("List every block of this name in view.");
  expect((byName.get("equip")!.schema.item as any).description).toBe("Item name. Leave out to empty that place.");
  expect((byName.get("craft")!.schema.count as any).description).toBe("How many times to make the recipe.");
});

test("senses are appended to every tool but the notebook's", async () => {
  const log = makeCallLog({
    path: path.join(tmpdir(), `plain-tools-${process.pid}.jsonl`),
    tick: () => 0,
    snapshot: () => ({ health: 20, food: 20, position: [0, 0, 0], dimension: "overworld", deaths: 0 }),
  });
  const ctx = { senses: { take: () => "\nSince your last action: you woke up" } } as unknown as Context;
  const body: Tool = { name: "status", description: "", schema: {}, handler: async () => "ok" };
  const note: Tool = { name: "notebook_read", description: "", schema: {}, handler: async () => "ok" };
  expect(await runTool(body, {}, ctx, log)).toBe("ok\nSince your last action: you woke up");
  expect(await runTool(note, {}, ctx, log)).toBe("ok");
  rmSync(path.join(tmpdir(), `plain-tools-${process.pid}.jsonl`), { force: true });
});
