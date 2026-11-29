// The claim rule of createRun. Every start of a workflow with meta.on carries an event, and goes
// through the claim of the event's item: a trigger's start must be the run its claim names, the
// person's start joins the claim or makes it, and any other caller is refused.

import { bootId } from "../../process-alive.js";
import { recordAction, type Who } from "../actions.js";
import type { HomePaths } from "../home.js";
import { isRunId, loadRecord, noteRunItem, personReruns, runItems, workerAlive, type RunRecord } from "../records.js";
import { Refusal } from "../refusal.js";
import { readState } from "../store.js";
import { checkEvent, isEventName, urlOf, type CheckedEvent } from "./event.js";
import { claimHasRun, createClaim, readClaim, updateClaim, withClaim, type Claim } from "./items.js";
import { appendTriggerLog, keyHash, removeMarker } from "./store.js";

/** Only a trigger or the person starts a workflow with meta.on. createRun asks this before it
 *  checks the inputs, so an agent learns that first, and not how to write the event. */
export function refuseOtherStarters(who: Who, workflow: string): void {
  const through = who.through;
  if (through.kind === "trigger" || through.kind === "person") return;
  const caller = through.kind === "agent" ? (through.program === "claude" ? "Claude Code" : "Codex") : through.kind === "run" ? `a step of run ${through.runId}` : `the ${through.kind}`;
  throw new Refusal(
    "needs_person",
    `${caller} cannot start ${workflow} with an event. Only a trigger the person turned on, or the person, starts a run of an outside item.`,
    `Ask the person to run it with sous run ${workflow} --event <url or key>, or to turn its trigger on.`,
    null,
  );
}

/**
 * Check an event start before anything is written. Gives the checked event, or the problem with
 * it. Throws for a trigger whose claim does not name this run, and refuses any caller other than
 * a trigger or the person.
 */
export function checkEventStart(paths: HomePaths, args: Record<string, unknown>, who: Who, runId: string | undefined, workflow: string): { event: CheckedEvent } | { problem: string } {
  refuseOtherStarters(who, workflow);
  const through = who.through;
  // The event comes from a claim or from itemEvent, which checked it already.
  const checked = checkEvent(args.event, "checked");
  if ("error" in checked) return { problem: `--event: ${checked.error}` };
  if (through.kind === "trigger") {
    const claim = readClaim(paths, checked.event.key);
    if (!claim || claim.runId !== runId || claim.by.kind !== "trigger" || claim.by.trigger !== through.trigger || claim.state !== "claimed") {
      throw new Error(`the trigger ${through.trigger} has no waiting claim on ${checked.event.key} for run ${runId}`);
    }
  }
  return checked;
}

/**
 * Whether a claim's run has yet to launch, so a person's start, a stop or a turn-off may still
 * skip it. Call it under the claim's lock. A claim without launchingAt never launched. The round
 * launches under the lock too, and the launcher writes the worker's pid before it lets go, so a
 * claimed claim whose run has neither a state nor a live worker had its launch cut off by a crash,
 * or its worker ended at once. The next round would launch it again. A trigger's started claim
 * whose worker died with the machine before its first state waits the same way.
 */
export function waitsToLaunch(paths: HomePaths, claim: Claim): boolean {
  if (claim.stoppedAt) return false;
  if (claim.state === "started") {
    if (claim.by.kind !== "trigger" || !claim.launchingAt) return false;
    const record = loadRecord(paths, claim.runId);
    return !!record && diedWithMachine(paths, record) && !laterRunOnItem(paths, record);
  }
  if (claim.state !== "claimed") return false;
  if (!claim.launchingAt) return true;
  const record = loadRecord(paths, claim.runId);
  // A run the person replaced by hand never launches again.
  return !!record && !readState(paths, claim.runId) && !workerAlive(record) && !laterRunOnItem(paths, record);
}

/**
 * Whether the run's worker died with an earlier boot of the machine before it saved a state: the
 * pid was saved in another boot, and the worker refused nothing. A worker that ended in this boot
 * before its first state ended by itself, and launching it again would end the same way.
 */
function diedWithMachine(paths: HomePaths, record: RunRecord): boolean {
  const now = bootId();
  return record.boot !== undefined && now !== undefined && record.boot !== now && !record.refused && !readState(paths, record.runId);
}

/**
 * Join the run to its item's claim, just before its record is written. The person's run makes the
 * claim, or joins the claim's `again` list. A claim that waits with no run yet then gives way, so
 * the item still gets one run. Gives what the record keeps of the event.
 */
export function joinClaim(paths: HomePaths, event: CheckedEvent, who: Who, runId: string, workflow: string, now = new Date()): NonNullable<RunRecord["event"]> {
  const kept = { key: event.key, ...(event.url ? { url: event.url } : {}) };
  if (who.through.kind === "trigger") return { ...kept, trigger: who.through.trigger };
  const at = now.toISOString();
  recordAction(paths, { act: "item-start", ...who, runId, workflow, key: event.key }, now);
  const made = createClaim(paths, { ...kept, claimedAt: at, by: { kind: "person" }, runId, event: { ...event }, state: "started", startedAt: at, again: [] });
  if (!made) {
    updateClaim(paths, event.key, (claim) => {
      // The round writes launchingAt under this lock, and only while the claim is claimed. A claim
      // that has not launched its run, or whose launch a crash cut off, gives way.
      const waiting = waitsToLaunch(paths, claim);
      return {
        ...claim,
        again: [...claim.again, { runId, at }],
        ...(waiting ? { state: "skipped" as const, why: `the person started run ${runId} by hand`, held: undefined } : {}),
      };
    });
  }
  return kept;
}

/** An event run keeps its questions for people: another person's text reaches its agents, so no
 *  agent may answer for them. Refuses --let-agent-answer on a start or a resume of one. */
export function refuseAgentAnswers(workflow: string, eventRun: boolean, letAgentAnswer: boolean): void {
  if (!eventRun || !letAgentAnswer) return;
  throw new Refusal("needs_person", `${workflow} runs on an outside item, whose text reaches its agents, so only the person answers its questions`, "Start or resume it without --let-agent-answer. The person answers its questions in sous inbox, and a step's agent in sous join.", null);
}

/**
 * `sous item claim <key>`: give a step of a run, or the person, the claim of an item that its
 * workflow found by itself. The claim is the caller's when this call made it or the caller's run
 * holds it already. Any other holder refuses with item_taken, so the caller leaves the item.
 */
export function claimItem(paths: HomePaths, key: string, who: Who, url?: string, now = new Date()): Claim {
  if (!isEventName(key)) throw new Refusal("workflow_invalid", `an item key must be 1 to 200 letters, digits or . _ - / : @ # +, got ${JSON.stringify(key).slice(0, 80)}`, "Give the key the source builds, such as github/pull/<id>.", null);
  const through = who.through;
  if (through.kind !== "run" && through.kind !== "person") {
    throw new Refusal("needs_person", `only a step of a run or the person claims an item, not ${through.kind === "agent" ? "an agent outside a run" : `the ${through.kind}`}`, "Claim the item from a step of the run that works on it.", null);
  }
  if (url !== undefined && urlOf(url) === undefined) {
    throw new Refusal("workflow_invalid", `the item's URL must be an https:// address of letters, digits and . _ - / : @ # + % = ?, with no name and @ before its first / and no credential, got ${JSON.stringify(url).slice(0, 80)}`, "Give the item's own link, or leave --url out.", null);
  }
  if (through.kind === "run" && !isRunId(through.runId)) throw new Refusal("no_such_run", `the step's SOUS_SESSION_TOKEN names ${JSON.stringify(through.runId).slice(0, 80)}, which is not a run id`, "Claim the item from a step of the run that works on it.", null);
  // A dry run claims nothing. Its step gets the answer a real run would get, and no file changes.
  const dry = through.kind === "run" && loadRecord(paths, through.runId)?.origin === "check";
  // A run the person reran claims nothing more: a usage limit could pause it before its claim
  // step, and the rerun the person made meanwhile claims the item itself.
  const rerun = through.kind === "run" && !dry ? personReruns(paths, through.runId)[0] : undefined;
  if (through.kind === "run" && rerun) throw new Refusal("item_taken", `the person reran ${through.runId} as run ${rerun}, which claims ${key} instead, so this run leaves it`, `Look at run ${rerun}, which works on the item.`, `sous show ${rerun} --json`);
  if (through.kind === "run" && !dry) noteRunItem(paths, through.runId, key);
  const at = now.toISOString();
  const claim: Claim =
    through.kind === "run"
      ? { key, ...(url ? { url } : {}), claimedAt: at, by: { kind: "run", runId: through.runId }, runId: through.runId, state: "started", startedAt: at, again: [] }
      : { key, ...(url ? { url } : {}), claimedAt: at, by: { kind: "person" }, runId: "", state: "skipped", why: "the person claimed it by hand, with no run", again: [] };
  if (dry && !readClaim(paths, key)) return claim;
  if (!dry && createClaim(paths, claim)) {
    recordAction(paths, { act: "item-claim", ...who, key, ...(through.kind === "run" ? { runId: through.runId } : {}) }, now);
    return claim;
  }
  const held = readClaim(paths, key)!;
  if (through.kind === "run" && claimHasRun(held, through.runId)) return held;
  // The person's rerun of a run that holds the item joins the claim, as a start by hand does.
  const caller = through.kind === "run" ? loadRecord(paths, through.runId) : undefined;
  if (caller?.rerunOf && caller.through?.kind === "person" && claimHasRun(held, caller.rerunOf) && !held.broken) {
    return updateClaim(paths, key, (value) => ({ ...value, again: [...value.again, { runId: caller.runId, at }] }));
  }
  const holder = held.runId ? `run ${held.runId}` : held.by.kind === "person" ? "the person" : "a claim with no run";
  throw new Refusal("item_taken", `${key} is claimed by ${holder} since ${held.claimedAt}, so this run leaves it`, "Leave the item. Another run does its work, or did.", null);
}

/** The items a run holds through `sous item claim`: each key a step of it claimed whose claim
 *  still names the run. Its event's item is not among them, since the event start joins that one. */
export function claimsHeldBy(paths: HomePaths, runId: string): string[] {
  return runItems(paths, { runId }).filter((key) => {
    const claim = readClaim(paths, key);
    return !!claim && !claim.broken && claimHasRun(claim, runId);
  });
}

/**
 * The person's rerun takes over the items the run it repeats claimed, before its record is
 * written. A rerun that reuses the claim step never calls `sous item claim` again, so without this
 * it would work on the item while the run it replaced could still resume. Each key is noted beside
 * the new run's record before its claim's `again` list names the run, as a claim is.
 */
export function joinHeldClaims(paths: HomePaths, keys: string[], rerunOf: string, runId: string, who: Who, now = new Date()): void {
  const at = now.toISOString();
  for (const key of keys) {
    withClaim(paths, key, () => {
      const claim = readClaim(paths, key);
      if (!claim || claim.broken || !claimHasRun(claim, rerunOf) || claimHasRun(claim, runId)) return;
      noteRunItem(paths, runId, key);
      updateClaim(paths, key, (value) => ({ ...value, again: [...value.again, { runId, at }] }));
      recordAction(paths, { act: "item-claim", ...who, key, runId }, now);
    });
  }
}

/**
 * Stop a trigger's run before its claim launches it. The claim becomes skipped, so no later round
 * launches the run, and the item stays with it, as with any stopped run. True when it did. A claim
 * whose launch has begun is left as it is, since its worker may be loading, unless a crash cut the
 * launch off. With `launched`, any claim of the run not yet marked started becomes skipped.
 */
export function stopWaitingClaim(paths: HomePaths, record: RunRecord, now = new Date(), why = `sous stop stopped run ${record.runId} before it started`, launched = false): boolean {
  if (!record.event) return false;
  const key = record.event.key;
  const stopped = withClaim(paths, key, () => {
    const claim = readClaim(paths, key);
    if (!claim || claim.broken || claim.runId !== record.runId) return false;
    if (!(launched ? claim.state === "claimed" : waitsToLaunch(paths, claim))) return false;
    updateClaim(paths, key, (value) => ({ ...value, state: "skipped", why, held: undefined }));
    return true;
  });
  if (!stopped) return false;
  removeMarker(paths, keyHash(key));
  appendTriggerLog(paths, { at: now.toISOString(), decision: "skipped", ...(record.event.trigger ? { trigger: record.event.trigger } : {}), key, runId: record.runId, why });
  return true;
}

/**
 * Before sous stop signals a live worker, mark its claim, so the stop holds whatever the worker
 * does. A claim not yet marked started becomes skipped: a round launched the run and had not marked
 * it, or a crash cut the round there. The claim gets stoppedAt and the pid it signalled. A worker that dies of the
 * signal before its first state, or a machine that goes down, would otherwise look like a launch a
 * crash cut off, and a round would launch the run again.
 */
export function markClaimStopped(paths: HomePaths, record: RunRecord, now = new Date()): void {
  if (!record.event) return;
  const key = record.event.key;
  withClaim(paths, key, () => {
    const claim = readClaim(paths, key);
    if (!claim || claim.broken || claim.runId !== record.runId) return;
    if (claim.state === "claimed") stopWaitingClaim(paths, record, now, undefined, true);
    else if (claim.state !== "started" || claim.stoppedPid === record.pid) return;
    updateClaim(paths, key, (value) => ({ ...value, stoppedAt: now.toISOString(), stoppedPid: record.pid }));
  });
}

/**
 * Whether the person stopped the go of this run that its record names, and its worker ended before
 * it saved the stop, as at a power cut or a signal that came while the worker loaded. Its state
 * then still says running, so the rule reads it as interrupted. A later go has another pid, so a
 * person's resume after the stop counts as a new go.
 */
export function stopNotSaved(paths: HomePaths, record: RunRecord): boolean {
  const claim = record.event ? readClaim(paths, record.event.key) : undefined;
  return !!claim && !claim.broken && claim.runId === record.runId && claim.stoppedPid !== undefined && claim.stoppedPid === record.pid && !workerAlive(record);
}

/**
 * A run a person started on one of this run's items after it, when one exists. Only the newest run
 * of an item goes on, so a run that a crash cut off or a usage limit paused never resumes beside
 * the rerun the person made meanwhile. The items are the run's event and the keys its steps
 * claimed. A run in the claim's list whose record is gone counts only when sous removed it.
 * Without that mark, a crash cut off the person's start before its record.
 */
export function laterRunOnItem(paths: HomePaths, record: RunRecord): { key: string; runId: string } | undefined {
  for (const key of runItems(paths, record)) {
    const claim = readClaim(paths, key);
    if (!claim || claim.broken || !claimHasRun(claim, record.runId)) continue;
    const later = claim.again.filter((entry) => entry.removedAt || loadRecord(paths, entry.runId)).map((entry) => entry.runId);
    const newest = later.at(-1) ?? claim.runId;
    if (newest && newest !== record.runId) return { key, runId: newest };
  }
  return undefined;
}

/** Mark the run removed in the `again` list of each of its items before its record goes, so the
 *  run the person started stays the newest one on the item, and the run it replaced still does not
 *  resume. */
export function markRemovedOnItem(paths: HomePaths, record: RunRecord, now = new Date()): void {
  const at = now.toISOString();
  for (const key of runItems(paths, record)) {
    const claim = readClaim(paths, key);
    if (!claim || claim.broken || !claim.again.some((entry) => entry.runId === record.runId)) continue;
    updateClaim(paths, key, (value) => ({ ...value, again: value.again.map((entry) => (entry.runId === record.runId && !entry.removedAt ? { ...entry, removedAt: at } : entry)) }));
  }
}

/** Whether the item's claim may still launch this run: it is claimed for it, or its worker died
 *  with the machine before its first state, which the round launches again. */
export function claimWaitsFor(paths: HomePaths, record: RunRecord): boolean {
  const claim = record.event ? readClaim(paths, record.event.key) : undefined;
  if (!claim || claim.broken || claim.runId !== record.runId) return false;
  return claim.state === "claimed" || waitsToLaunch(paths, claim);
}

/** Refuses to resume a run when a later run works on its item. */
export function refuseLaterRun(paths: HomePaths, record: RunRecord, mode: "start" | "resume" = "resume"): void {
  const later = laterRunOnItem(paths, record);
  if (!later) return;
  const message = `${record.runId} works on ${later.key}, and run ${later.runId} started on it since, so ${record.runId} does not ${mode}. One run works on an item at a time.`;
  throw new Refusal("item_taken", message, `Look at run ${later.runId}, which works on the item now.`, `sous show ${later.runId} --json`);
}
