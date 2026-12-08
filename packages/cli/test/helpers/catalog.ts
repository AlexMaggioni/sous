// What the tests of `sous catalog` share: the shape of --json, a world with user folders of its
// own, and readers of what the command printed.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { handoff, world, type SousResult, type World } from "./world.js";

export interface HarnessRow {
  name: string;
  state: string;
  version?: string;
  problem?: string;
  models: string[];
  efforts: string[];
}

export interface WorkflowRow {
  name: string;
  scope: string;
  file: string;
  description?: string;
  inputs: Array<{ name: string; required: boolean; default?: string }>;
  members: string[];
  problems?: string[];
}

export interface AgentRow {
  name: string;
  harness: string;
  model?: string;
  scope: string;
  file: string;
  description?: string;
  problem?: string;
}

export interface Catalog {
  harnesses: HarnessRow[];
  workflows: WorkflowRow[];
  agents: AgentRow[];
}

/** Rules under which every turn hands to done at once. */
const FINISH = [{ calls: [handoff("Finished.", "done")], answer: "Done." }];

/**
 * A world with user folders of its own: HOME, with its .claude and .codex, so the home agents of
 * one test stay out of the others.
 */
export function catalogWorld(t: { after(fn: () => void): void }): { w: World; user: string } {
  const w = world(t, FINISH);
  const user = join(w.dir, "user");
  mkdirSync(user);
  Object.assign(w.env, { HOME: user, CLAUDE_CONFIG_DIR: join(user, ".claude"), CODEX_HOME: join(user, ".codex") });
  return { w, user };
}

/** Writes a file, with its folders, and gives its path. */
export function put(file: string, text: string): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** Asserts the command exited 0 and gives what it printed. */
export function ok(result: SousResult): string {
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.stdout;
}

/** `sous catalog --json` in the world, parsed. */
export async function catalogJson(w: World, options: { env?: Record<string, string>; cwd?: string } = {}): Promise<Catalog> {
  return JSON.parse(ok(await w.sousWith(options, "catalog", "--json"))) as Catalog;
}

/** The line of the text that matches, and the line after it. */
export function lineAt(text: string, pattern: RegExp): { line: string; next: string } {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => pattern.test(line));
  assert.ok(at >= 0, `no line matches ${pattern}:\n${text}`);
  return { line: lines[at]!, next: lines[at + 1] ?? "" };
}

/** The harness `name` of the catalog. */
export function harness(catalog: Catalog, name: string): HarnessRow {
  const row = catalog.harnesses.find((one) => one.name === name);
  assert.ok(row, `no harness ${name} in ${JSON.stringify(catalog.harnesses)}`);
  return row;
}
