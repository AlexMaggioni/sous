// A step's `until` as the engine reads it. A script writes "turn" or "done". turns/loop.ts sends
// the object form, which also carries `ask` and the step's limits for the steps module. Nothing
// here does I/O.

import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import type { StepLimits, StepRequest } from "../steps/agent-run.js";

/** How a step ends, with what the steps module reads: ask, and the limits of StepLimits. */
export interface StepUntil extends StepLimits {
  end: "turn" | "done";
  ask?: boolean;
  /** The turn is the step's status question (recovery.ts). */
  statusQuestion?: true;
}

export type Until = "turn" | "done" | StepUntil;

const LIMITS = ["maxRepairs", "maxTurns", "turnsLeft", "repairsLeft"];

/** A step's until as the runner gets it. A step with no until runs one turn. */
export function untilFields(until: Until | undefined): Pick<StepRequest, "untilDone" | "ask" | "limits" | "statusQuestion"> {
  if (until === undefined || typeof until === "string") return until === "done" ? { untilDone: true } : {};
  const { end, ask, statusQuestion, ...limits } = until;
  const asked = statusQuestion ? { statusQuestion } : {};
  return { ...(end === "done" ? { untilDone: true } : {}), ...(ask === false ? { ask } : {}), ...(Object.keys(limits).length ? { limits } : {}), ...asked };
}

/** What the call hash holds of a step's until: "done", and ask when it is false, since both change
 *  what the model sees. The limits change no turn the model sees, so they stay out. */
export function untilHash(until: Until | undefined): { until?: "done"; ask?: false } {
  const fields = untilFields(until);
  return { ...(fields.untilDone ? { until: "done" as const } : {}), ...(fields.ask === false ? { ask: false as const } : {}) };
}

/** Refuses an until that is not "turn", "done" or the object form. */
export function checkUntil(until: unknown): void {
  const refuse = (message: string): never => {
    throw new WorkflowError(message, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, { recoverable: false });
  };
  if (until === undefined || until === "turn" || until === "done") return;
  if (until === null || typeof until !== "object" || Array.isArray(until)) refuse('until is "turn" or "done"');
  const { end, ask, statusQuestion, ...limits } = until as Record<string, unknown>;
  if (end !== "turn" && end !== "done") refuse('until.end is "turn" or "done"');
  if (ask !== undefined && typeof ask !== "boolean") refuse("until.ask is true or false");
  if (statusQuestion !== undefined && statusQuestion !== true) refuse("until.statusQuestion is true");
  for (const [name, value] of Object.entries(limits)) {
    if (!LIMITS.includes(name)) refuse(`until takes end, ask, ${LIMITS.join(", ")}, not ${name}`);
    // A turn after the person had the session may go out with no turns left (loop.ts).
    const least = name === "maxTurns" ? 1 : 0;
    if (!Number.isInteger(value) || (value as number) < least) refuse(`until.${name} is a whole number of ${least === 0 ? "0 or more" : "at least 1"}`);
  }
}
