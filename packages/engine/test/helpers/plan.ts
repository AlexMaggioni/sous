// Plans built by hand, since the tests of the runs do not read workflow files. Each builder fills
// what a test leaves out with what a workflow file that does not say would give.

import type { AgentStep, ApprovalStep, Exit, Output, ParallelStep, Plan, PlanStep, Script, ScriptStep, SessionSettings, WorkflowStep } from "../../src/plan.js";
import type { RunRecord } from "../../src/record.js";

/** What a test may set of an agent step. */
export interface AgentOptions {
  exits?: Exit[];
  maxEntries?: number;
  session?: string;
  fresh?: boolean;
  harness?: SessionSettings["harness"];
  settings?: Partial<SessionSettings>;
  handoff?: Script[];
  outputs?: Output[];
  inputs?: string[];
  /** Whether the agent may start helpers, and its caps. Left out, it may not. */
  helpers?: AgentStep["helpers"];
}

/** An agent step with the prompt `prompt` and one exit to done, unless the test gives exits. */
export function agent(id: string, prompt: string, options: AgentOptions = {}): AgentStep {
  return {
    kind: "agent",
    id,
    prompt,
    exits: options.exits ?? [{ name: "done", to: "done" }],
    inputs: options.inputs ?? [],
    ...(options.maxEntries !== undefined ? { maxEntries: options.maxEntries } : {}),
    session: options.session ?? id,
    fresh: options.fresh ?? false,
    settings: { harness: options.harness ?? "claude", avatar: { shape: "circle", color: "sage" }, ...options.settings },
    outputs: options.outputs ?? [],
    handoff: options.handoff ?? [],
    helpers: options.helpers ?? { mode: "off", max: 0, depth: 0 },
  };
}

/** An exit named `name` to the step `to`. */
export const exit = (name: string, to = name, when?: string): Exit => ({ name, to, ...(when ? { when } : {}) });

/** A script step that runs `command`, with one exit to done unless the test gives exits. */
export function script(id: string, command: Script, options: { exits?: Exit[]; onFail?: string; outputs?: Output[]; inputs?: string[] } = {}): ScriptStep {
  return { kind: "script", id, exits: options.exits ?? [{ name: "done", to: "done" }], inputs: options.inputs ?? [], command, ...(options.onFail !== undefined ? { onFail: options.onFail } : {}), outputs: options.outputs ?? [] };
}

/** An approval step with the text `text` and these exits. */
export const approval = (id: string, text: string, exits: Exit[], inputs: string[] = []): ApprovalStep => ({ kind: "approval", id, exits, inputs, text });

/** A workflow step that runs the nested plan `nested`, with one exit to done unless the test gives exits. */
export function workflow(id: string, nested: Plan, options: { exits?: Exit[]; inputs?: string[]; maxEntries?: number } = {}): WorkflowStep {
  return { kind: "workflow", id, exits: options.exits ?? [{ name: "done", to: "done" }], inputs: options.inputs ?? [], ...(options.maxEntries !== undefined ? { maxEntries: options.maxEntries } : {}), plan: nested };
}

/** A parallel step whose branches are these steps, each a plan of that one step named by its id, with one exit to done unless the test gives exits. */
export function parallel(id: string, branches: PlanStep[], options: { exits?: Exit[]; inputs?: string[]; context?: string } = {}): ParallelStep {
  return { kind: "parallel", id, exits: options.exits ?? [{ name: "done", to: "done" }], inputs: options.inputs ?? [], branches: branches.map((step) => ({ id: step.id, plan: plan(step.id, [step], options.context) })) };
}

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
