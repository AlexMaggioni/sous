// A home with a project, the fake source copied into the project's sources, and a workflow fix
// whose meta.on watches the world. The clock starts now and each round moves it 10 minutes on,
// so every trigger is due. The launcher notes the runs it would start, and gives each a running
// state, as a worker would.

import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HomePaths } from "../../src/runs/home.js";
import type { Launcher } from "../../src/runs/launch.js";
import { previewOn, turnOn, type TurnOnRequest } from "../../src/runs/triggers/registry.js";
import { round, type RoundDeps } from "../../src/runs/triggers/round.js";
import { PERSON, plantState, testHome } from "../../src/testing.js";
import { WORLD_SOURCE, world, type World, type WorldState } from "./world.js";

export interface TriggerHome {
  paths: HomePaths;
  projectDir: string;
  w: World;
  /** "start <runId>" or "resume <runId>", in order. */
  launched: string[];
  launch: Launcher;
  told: string[];
  tell: (title: string, body: string) => void;
  lines: string[];
  /** Write a workflow with this meta.on, and more meta when given. */
  workflow(name: string, on: unknown, meta?: Record<string, unknown>, body?: string): string;
  /** The clock the next round reads. */
  now(): Date;
  /** Move the clock on. */
  wait(ms: number): void;
  /** The person's turn-on, with the terms the file has as the call starts, unless `extra` names others. */
  on(extra?: Partial<TurnOnRequest>): ReturnType<typeof turnOn>;
  round(extra?: Partial<RoundDeps>): ReturnType<typeof round>;
}

export function workflowText(name: string, on: unknown, meta: Record<string, unknown> = {}, body = "return 'ok'"): string {
  return `export const meta = ${JSON.stringify({ name, description: `the ${name} workflow`, place: "none", ...meta, on })}\n${body}\n`;
}

export function triggerHome(options: { world?: Partial<WorldState>; on?: Record<string, unknown>; meta?: Record<string, unknown>; config?: Record<string, unknown> } = {}): TriggerHome {
  const { paths, projectDir } = testHome({}, options.config);
  const w = world(mkdtempSync(join(tmpdir(), "sous-world-")), options.world);
  mkdirSync(join(projectDir, ".sous", "sources"), { recursive: true });
  copyFileSync(WORLD_SOURCE, join(projectDir, ".sous", "sources", "world.mjs"));
  const launched: string[] = [];
  const told: string[] = [];
  const lines: string[] = [];
  let clock = Date.now();
  const tell = (title: string, body: string) => told.push(`${title}: ${body}`);
  // A launched run has a state, as one whose worker started has. A run with none never started,
  // and holds no place under maxActive.
  const launch: Launcher = (_paths, runId, mode) => {
    launched.push(`${mode} ${runId}`);
    const at = new Date(clock).toISOString();
    if (mode === "start") plantState(paths, { runId, status: "running", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [] });
  };
  const workflow = (name: string, on: unknown, meta?: Record<string, unknown>, body?: string) => {
    const file = join(projectDir, ".sous", "workflows", `${name}.js`);
    writeFileSync(file, workflowText(name, on, meta, body));
    return file;
  };
  workflow("fix", { source: "world", watch: w.watch(), ...options.on }, options.meta);
  return {
    paths,
    projectDir,
    w,
    launched,
    launch,
    told,
    tell,
    lines,
    workflow,
    now: () => new Date(clock),
    wait: (ms) => {
      clock += ms;
    },
    on: async (extra = {}) => {
      const workflow = extra.workflow ?? "fix";
      // A file sous cannot read has no terms, and turnOn gives its own refusal for it.
      const terms = () => {
        try {
          return { terms: previewOn(paths, { workflow, projectDir: extra.projectDir ?? projectDir, ...(extra.shipped ? { shipped: extra.shipped } : {}) }).terms };
        } catch {
          return {};
        }
      };
      return turnOn(paths, { workflow, projectDir, who: PERSON, tell, now: new Date(clock), ...("terms" in extra ? {} : terms()), ...extra });
    },
    round: (extra = {}) => {
      clock += 10 * 60_000;
      return round(paths, { launch, tell, log: (line) => lines.push(line), now: new Date(clock), ...extra });
    },
  };
}
