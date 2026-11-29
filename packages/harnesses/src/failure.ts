// The error run() throws, the check a step passes before it runs, and the usage sums both
// adapters keep.

import type { Failure, HarnessFailure, Step, StepResult, Usage } from "./types.js";

export class StepFailure extends Error implements HarnessFailure {
  failure: Failure;
  usage?: Usage;
  sessionId?: string;
  notes?: string[];
  refusedStops?: number;
  subagents?: StepResult["subagents"];
  toolCalls?: StepResult["toolCalls"];

  constructor(message: string, failure: Failure, extra: { usage?: Usage; sessionId?: string; notes?: string[] } & Pick<StepResult, "refusedStops" | "subagents" | "toolCalls"> = {}) {
    super(message);
    this.name = "HarnessFailure";
    this.failure = failure;
    if (extra.usage) this.usage = extra.usage;
    if (extra.sessionId) this.sessionId = extra.sessionId;
    if (extra.notes?.length) this.notes = extra.notes;
    if (extra.refusedStops) this.refusedStops = extra.refusedStops;
    if (extra.subagents?.length) this.subagents = extra.subagents;
    if (extra.toolCalls?.length) this.toolCalls = extra.toolCalls;
  }
}

/** One segment of a kept-out entry as a regular expression, "*" and "?" matching within the segment. */
function segment(part: string): RegExp {
  return new RegExp(`^${part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")}$`);
}

/** Whether the kept-out entry, a path or a pattern, matches the path or a folder above it. */
function covers(entry: string, path: string): boolean {
  const parts = entry.split("/").filter(Boolean);
  const under = path.split("/").filter(Boolean);
  return parts.length <= under.length && parts.every((part, at) => segment(part).test(under[at]!));
}

/**
 * Throws when a step asks for what no adapter can do: a fork with no session to fork, or a
 * kept-out entry that covers a path the step must write. Each program's sandbox lets the deny win,
 * so the step would lose a path it needs, and dropping the entry would let it write sous's data.
 */
export function checkStep(step: Step, notes: string[] = []): void {
  const fail = (message: string) => new StepFailure(message, { kind: "failed", retry: false }, { notes });
  if (step.fork && !step.resume) throw fail("A step with fork needs resume, the session to fork.");
  for (const entry of step.sandbox?.denyWrite ?? []) {
    const path = step.sandbox!.allowWrite.find((path) => covers(entry, path));
    if (path !== undefined) throw fail(`The kept-out entry ${entry} covers ${path}, which the step must write, so the step does not run.`);
  }
}

export const noUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });

/** A usage with its total set by the one rule. */
export function usage(input: number, output: number, cacheRead: number, cacheWrite: number, costUsd?: number): Usage {
  const result: Usage = { input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite };
  if (costUsd !== undefined) result.costUsd = costUsd;
  return result;
}

export function addUsage(a: Usage, b: Usage): Usage {
  const cost = a.costUsd === undefined && b.costUsd === undefined ? undefined : (a.costUsd ?? 0) + (b.costUsd ?? 0);
  return usage(a.input + b.input, a.output + b.output, a.cacheRead + b.cacheRead, a.cacheWrite + b.cacheWrite, cost);
}
