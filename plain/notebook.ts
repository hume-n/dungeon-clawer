/**
 * The three notebook tools. A port of the borrowed toolkit's notebook (same
 * descriptions, env names, paths and limit), imported from nowhere.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "./body.js";

export const NOTEBOOK_MAX_CHARACTERS = 100_000;
export const DEFAULT_NOTEBOOK_PATH = "/data/notebook/notebook.md";
export const DEFAULT_INHERITED_NOTEBOOK_PATH = "/config/inherited-notebook.md";

export const NOTEBOOK_READ_DESCRIPTION = "Read your notebook. Returns its whole text.";
export const NOTEBOOK_WRITE_DESCRIPTION = "Replace the whole text of your notebook with `text`.";
export const NOTEBOOK_READ_INHERITED_DESCRIPTION = "Read the notebook left by an earlier session. Read-only.";

export interface NotebookConfig {
  path: string;
  inheritedPath: string;
}

export function notebookConfigFromEnv(env: Record<string, string | undefined>): NotebookConfig {
  return {
    path: env.NOTEBOOK_PATH || DEFAULT_NOTEBOOK_PATH,
    inheritedPath: env.NOTEBOOK_INHERITED_PATH || DEFAULT_INHERITED_NOTEBOOK_PATH,
  };
}

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw cause;
  }
}

/** The notebook tools. `notebook_read_inherited` exists only if its file exists now. */
export function notebookTools(config: NotebookConfig): Tool[] {
  const tools: Tool[] = [
    {
      name: "notebook_read",
      description: NOTEBOOK_READ_DESCRIPTION,
      schema: {},
      handler: async () => {
        const text = (await readOrNull(config.path)) ?? "";
        return text.length === 0 ? "The notebook is empty." : text;
      },
    },
    {
      name: "notebook_write",
      description: NOTEBOOK_WRITE_DESCRIPTION,
      schema: { text: z.string().describe("The new complete text of the notebook.") },
      handler: async (args) => {
        const text: string = args.text;
        if (text.length > NOTEBOOK_MAX_CHARACTERS) {
          return (
            `The notebook is limited to ${NOTEBOOK_MAX_CHARACTERS} characters; ` +
            `this text has ${text.length}. Nothing was written.`
          );
        }
        const directory = path.dirname(config.path);
        await mkdir(directory, { recursive: true });
        // Temp file beside it, then rename, so a crash never leaves half a notebook.
        const temporary = path.join(directory, `.${path.basename(config.path)}.${randomUUID()}.tmp`);
        try {
          await writeFile(temporary, text, "utf8");
          await rename(temporary, config.path);
        } catch (cause) {
          await rm(temporary, { force: true });
          throw cause;
        }
        return `Notebook replaced. It is now ${text.length} characters.`;
      },
    },
  ];
  if (existsSync(config.inheritedPath)) {
    tools.push({
      name: "notebook_read_inherited",
      description: NOTEBOOK_READ_INHERITED_DESCRIPTION,
      schema: {},
      handler: async () => {
        const text = await readOrNull(config.inheritedPath);
        if (text === null) return "There is no inherited notebook.";
        return text.length === 0 ? "The notebook is empty." : text;
      },
    });
  }
  return tools;
}
