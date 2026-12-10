// Plans built by hand, since the tests of the runs do not read workflow files. Each builder fills
// what a test leaves out with what a workflow file that does not say would give.

import type { AgentStep, Exit, Plan, PlanStep, SessionSettings } from "../../src/plan.js";
import type { RunRecord } from "../../src/record.js";

/** What a test may set of an agent step. */
export interface AgentOptions {
  exits?: Exit[];
  maxEntries?: number;
  session?: string;
  fresh?: boolean;
  harness?: SessionSettings["harness"];
  settings?: Partial<SessionSettings>;
}

/** An agent step with the prompt `prompt` and one exit to done, unless the test gives exits. */
export function agent(id: string, prompt: string, options: AgentOptions = {}): AgentStep {
  return {
    kind: "agent",
    id,
    prompt,
    exits: options.exits ?? [{ name: "done", to: "done" }],
    inputs: [],
    ...(options.maxEntries !== undefined ? { maxEntries: options.maxEntries } : {}),
    session: options.session ?? id,
    fresh: options.fresh ?? false,
    settings: { harness: options.harness ?? "claude", avatar: { shape: "circle", color: "sage" }, ...options.settings },
    outputs: [],
    handoff: [],
    helpers: { mode: "off", max: 0, depth: 0 },
  };
}

/** An exit named `name` to the step `to`. */
export const exit = (name: string, to = name, when?: string): Exit => ({ name, to, ...(when ? { when } : {}) });

/** A plan of these steps. */
export const plan = (name: string, steps: PlanStep[], context?: string): Plan => ({ name, ...(context ? { context } : {}), steps });

/** A record of a run of `p` that works in `folder`, as the run functions write it. */
export function record(id: string, p: Plan, folder: string): RunRecord {
  return {
    format: "steps-1",
    id,
    status: "running",
    createdAt: new Date().toISOString(),
    title: p.name,
    projectDir: folder,
    folder,
    place: "folder",
    inputs: {},
    plan: p,
    worktrees: [],
  };
}
