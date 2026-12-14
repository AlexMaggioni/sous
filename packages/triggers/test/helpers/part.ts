// What the part's tests share: a project folder with a .sous/triggers.yaml, a sous home, the
// stand-in engine, and the part made by triggersPart with a clock the test moves.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Part } from "@sous-run/sdk";
import type { triggersPart, TriggersOptions } from "../../src/index.js";
import { fakeEngine, type FakeEngine } from "./engine.js";

export interface Setup {
  /** The project folder, its real path. */
  project: string;
  /** The first 8 hex characters of the SHA-256 of the project's real path. */
  hash: string;
  home: string;
  engine: FakeEngine;
  part: Part;
  /** The time the part's now() gives. The test moves it. */
  clock: { now: Date };
  /** Writes the project's .sous/triggers.yaml. */
  write(yaml: string): Promise<void>;
  /** Calls the part's answer, as the server does: the parts of the path after /triggers, the query, the body. */
  call(method: string, path: string[], options?: { query?: Record<string, string>; body?: unknown }): Promise<{ status: number; json: unknown }>;
  /**
   * Calls the part's hook, as the server does for /hooks/<path>: the method (POST when left out),
   * the query, the headers by lower-case names, and the raw body (none when left out). `tooLarge`
   * sends it as the server sends a body over 1 MB, with no body.
   */
  hook(path: string[], options?: { method?: string; query?: Record<string, string>; headers?: Record<string, string>; body?: string | Buffer; tooLarge?: true }): Promise<{ status: number; json: unknown }>;
  /** Writes the home's secrets.env. */
  secrets(text: string): Promise<void>;
  /** The lines of the delivery log, as JSON, or none before the first. */
  log(): Promise<Array<Record<string, unknown>>>;
  /** Stops the part, the stand-in and removes the folders. */
  close(): Promise<void>;
}

/**
 * A project with the trigger file `yaml`, a home, the stand-in and the part `make` gives, at the
 * time `at`, with the part's other options.
 */
export async function setup(make: typeof triggersPart, yaml: string, at: Date, options: Omit<TriggersOptions, "now"> = {}): Promise<Setup> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "sous-triggers-part-")));
  const project = join(root, "project");
  const home = join(root, "home");
  await mkdir(join(project, ".sous"), { recursive: true });
  const write = (text: string) => writeFile(join(project, ".sous", "triggers.yaml"), text);
  await write(yaml);
  const engine = await fakeEngine();
  const clock = { now: at };
  const part = await Promise.resolve()
    .then(() => make({ ...options, now: () => clock.now })({ url: engine.url, token: engine.token, home }))
    .catch(async (error: unknown) => {
      await engine.close();
      throw error;
    });
  return {
    project,
    hash: createHash("sha256").update(project).digest("hex").slice(0, 8),
    home,
    engine,
    part,
    clock,
    write,
    call: (method, path, options = {}) => part.answer({ method, parts: path, query: new URLSearchParams(options.query ?? {}), body: options.body ?? {} }),
    hook(path, options = {}) {
      assert.ok(part.hook, "the part takes hooks");
      const headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
      const body = typeof options.body === "string" ? Buffer.from(options.body) : (options.body ?? Buffer.alloc(0));
      const sent = { method: options.method ?? "POST", path, query: new URLSearchParams(options.query ?? {}), headers };
      return part.hook(options.tooLarge ? { ...sent, body: undefined, tooLarge: true } : { ...sent, body });
    },
    async secrets(text) {
      await mkdir(home, { recursive: true });
      await writeFile(join(home, "secrets.env"), text);
    },
    async log() {
      const text = await readFile(join(home, "triggers", "log.jsonl"), "utf8").catch(() => "");
      return text
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    },
    async close() {
      await part.stop();
      await engine.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
