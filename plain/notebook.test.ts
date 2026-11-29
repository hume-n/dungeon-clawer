import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NOTEBOOK_MAX_CHARACTERS, notebookConfigFromEnv, notebookTools } from "./notebook.js";

const root = mkdtempSync(path.join(tmpdir(), "plain-notebook-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const ctx = {} as any;
const find = (tools: ReturnType<typeof notebookTools>, name: string) => tools.find((t) => t.name === name)!;

test("env names and defaults", () => {
  expect(notebookConfigFromEnv({})).toEqual({
    path: "/data/notebook/notebook.md",
    inheritedPath: "/config/inherited-notebook.md",
  });
  expect(notebookConfigFromEnv({ NOTEBOOK_PATH: "/a", NOTEBOOK_INHERITED_PATH: "/b" })).toEqual({
    path: "/a",
    inheritedPath: "/b",
  });
});

test("empty, then write, then read back the exact text", async () => {
  const config = { path: path.join(root, "one", "notebook.md"), inheritedPath: path.join(root, "none.md") };
  const tools = notebookTools(config);
  expect(await find(tools, "notebook_read").handler({}, ctx)).toBe("The notebook is empty.");
  const text = "line one\n\n  indented  \ntrailing space and newline \n";
  expect(await find(tools, "notebook_write").handler({ text }, ctx)).toBe(
    `Notebook replaced. It is now ${text.length} characters.`,
  );
  expect(await find(tools, "notebook_read").handler({}, ctx)).toBe(text);
  expect(readFileSync(config.path, "utf8")).toBe(text);
  expect(readdirSync(path.dirname(config.path))).toEqual(["notebook.md"]); // no temp file left
});

test("the limit: 100,000 fits, one more does not and writes nothing", async () => {
  const config = { path: path.join(root, "two", "notebook.md"), inheritedPath: path.join(root, "none.md") };
  const write = find(notebookTools(config), "notebook_write");
  expect(await write.handler({ text: "x".repeat(NOTEBOOK_MAX_CHARACTERS) }, ctx)).toBe(
    "Notebook replaced. It is now 100000 characters.",
  );
  const over = await write.handler({ text: "y".repeat(NOTEBOOK_MAX_CHARACTERS + 1) }, ctx);
  expect(over).toBe("The notebook is limited to 100000 characters; this text has 100001. Nothing was written.");
  expect(readFileSync(config.path, "utf8")).toBe("x".repeat(NOTEBOOK_MAX_CHARACTERS));
});

test("the inherited notebook is registered only if its file exists", async () => {
  const inheritedPath = path.join(root, "inherited.md");
  const config = { path: path.join(root, "three", "notebook.md"), inheritedPath };
  expect(notebookTools(config).map((t) => t.name)).toEqual(["notebook_read", "notebook_write"]);
  writeFileSync(inheritedPath, "from before\n");
  const tools = notebookTools(config);
  expect(tools.map((t) => t.name)).toEqual(["notebook_read", "notebook_write", "notebook_read_inherited"]);
  expect(await find(tools, "notebook_read_inherited").handler({}, ctx)).toBe("from before\n");
});
