// One round of the triggers, under triggers/lock: poll each trigger that is due, claim the items
// its events start, then settle each claim that still needs a start, oldest first. The service
// runs a round after each tick. A round decides from the files alone, so a round after a crash or
// a power cut goes on from what the last one left. The cursor moves last, after every event of its
// poll has a claim or a logged decision, and a run's id comes from its claim.

import type { DurableIo } from "../../json-file.js";
import { resolveWorkflow } from "../../workflows/dir.js";
import type { OnEntry } from "../../workflows/meta.js";
import { approveCall, needApproval, NotApproved } from "../approval-check.js";
import { loadConfig, type HomePaths } from "../home.js";
import { createRun, type Launcher } from "../launch.js";
import { notify, type Tell } from "../notify.js";
import { generateRunId } from "../persistence/run-persistence.js";
import { loadRecord, workerAlive } from "../records.js";
import { word } from "../refusal.js";
import { listRuns, type RunView } from "../run.js";
import { readState } from "../store.js";
import { backoffMs, burstHit, decideEvent, holdFor, LAUNCH_GRACE_MS, launchStep, nextPollMs, type TriggerLoad } from "./decide.js";
import { checkEvent, type CheckedEvent } from "./event.js";
import { createClaim, readClaim, readClaimByHash, updateClaim, withClaim, type Claim } from "./items.js";
import { laterRunOnItem, waitsToLaunch } from "./start.js";
import { onHash, readTriggers, writeTriggers, type TriggerEntry } from "./registry.js";
import { findSource, getFromSource, pollSource, SourceError, sourceHash, type CallOptions, type SourceFile } from "./source.js";
import { addMarker, appendTriggerLog, ClaimLockTimeout, keyHash, markers, readCursor, releaseTriggerLock, removeMarker, takeTriggerLock, writeCursor, type CursorFile, type TriggerLogLine } from "./store.js";

/** The points of the power cut table, where a test makes the round stop as a cut would. */
export type CutPoint = "poll" | "answer" | "marker" | "claim" | "cursor" | "createRun" | "record" | "launch" | "launched";

export interface RoundDeps {
  /** Starts a run's worker, as the service's ticks do. */
  launch: Launcher;
  now?: Date;
  log?: (line: string) => void;
  tell?: Tell;
  /** Called at each cut point. A test throws there. */
  cut?: (point: CutPoint) => void;
  io?: DurableIo;
  /** The folder of the sources sous ships. */
  shipped?: string;
  /** The time a source call may take. Default 30 seconds. */
  timeoutMs?: number;
}

/** What a round did, for the service's log and for tests. */
export interface RoundReport {
  /** False when another process held the lock, and the round did nothing. */
  ran: boolean;
  polled: string[];
  claimed: string[];
  started: string[];
  failed: string[];
}

interface Context {
  paths: HomePaths;
  deps: RoundDeps;
  now: Date;
  at: string;
  log: (line: string) => void;
  tell: Tell;
  cut: (point: CutPoint) => void;
  report: RoundReport;
  /** Whether each trigger's workflow has the person's yes, as approvedNow found this round. */
  approved: Map<string, boolean>;
  /** Each trigger's source, or why it stops, as sourceNow found this round. */
  sources: Map<string, { source: SourceFile } | { stopped: string }>;
}

/** The most pages one trigger's poll takes in a round. A source with more goes on at the next round. */
const PAGES_PER_ROUND = 10;
const DAY_MS = 24 * 3600_000;

export async function round(paths: HomePaths, deps: RoundDeps): Promise<RoundReport> {
  const report: RoundReport = { ran: false, polled: [], claimed: [], started: [], failed: [] };
  const token = takeTriggerLock(paths);
  if (!token) return report;
  report.ran = true;
  const now = deps.now ?? new Date();
  const ctx: Context = {
    paths,
    deps,
    now,
    at: now.toISOString(),
    log: deps.log ?? ((line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`)),
    tell: deps.tell ?? ((title, body) => notify(title, body, loadConfig(paths).notify)),
    cut: deps.cut ?? (() => {}),
    report,
    approved: new Map(),
    sources: new Map(),
  };
  try {
    for (const trigger of readTriggers(paths)) {
      if (trigger.stopped) continue;
      const saved = readCursor(paths, trigger.id);
      if (!saved) {
        stop(ctx, trigger, "its cursor file is gone");
        continue;
      }
      if (saved.nextAt && Date.parse(saved.nextAt) > now.getTime()) continue;
      await pollTrigger(ctx, trigger, saved);
    }
    await settle(ctx);
  } finally {
    releaseTriggerLock(paths, token);
  }
  return report;
}

// ── Polling ──────────────────────────────────────────────────────────────────────────────────────

async function pollTrigger(ctx: Context, trigger: TriggerEntry, saved: CursorFile): Promise<void> {
  const { paths, now, at } = ctx;
  const found = currentSource(ctx, trigger);
  if ("stopped" in found) return stop(ctx, trigger, found.stopped);
  const options = roundOptions(ctx, trigger);
  let last = saved;
  // A round cut off after it wrote claims left claiming set. Its claims count toward this burst.
  let newClaims = saved.claiming ? claimsSince(ctx, trigger, saved.claiming) : 0;
  let events = 0;
  // The first claim of the round marks the cursor, so a cut before the burst check leaves the claims waiting.
  const mark = () => {
    if (last.claiming) return;
    last = { ...last, claiming: at };
    writeCursor(paths, trigger.id, last, ctx.deps.io);
  };
  try {
    for (let page = 1; ; page++) {
      ctx.cut("poll");
      const answer = await pollSource(paths, found.source, trigger.on.watch, last.cursor, options);
      ctx.cut("answer");
      // One bad event fails the whole poll before any claim, and the cursor stays.
      const checked = answer.events.map((raw) => checkEvent(raw));
      const bad = checked.find((entry): entry is { error: string } => "error" in entry);
      if (bad) throw new SourceError(`the source ${found.source.name} gave a bad event: ${bad.error}`);
      for (const entry of checked as Array<{ event: CheckedEvent }>) newClaims += onEvent(ctx, trigger, entry.event, mark);
      events += checked.length;
      // A hold reaches the disk before the cursor moves, so a cut between the two still holds.
      if (!trigger.held && burstHit(trigger.on, newClaims)) holdTrigger(ctx, trigger, `burst: ${newClaims} new items in one poll, more than burst ${trigger.on.burst}`);
      if (!trigger.held && answer.gap) holdTrigger(ctx, trigger, `gap: ${answer.gap}`);
      const more = answer.more && page < PAGES_PER_ROUND;
      // The source's last page checked every claim since the mark against burst, so it clears
      // claiming. A source with more to give keeps it, and the next round counts these claims too.
      last = {
        cursor: answer.cursor,
        lastGood: at,
        lastPoll: at,
        failures: 0,
        nextAt: new Date(now.getTime() + (answer.more ? 0 : nextPollMs(trigger.on, answer.next))).toISOString(),
        ...(answer.more && last.claiming ? { claiming: last.claiming } : {}),
      };
      ctx.cut("cursor");
      writeCursor(paths, trigger.id, last, ctx.deps.io);
      if (!more) break;
    }
    ctx.report.polled.push(trigger.id);
    appendTriggerLog(paths, { at, decision: "polled", trigger: trigger.id, why: `${events} events, ${newClaims} new claims` });
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    const failures = last.failures + 1;
    // A source that asks for a wait, such as at a rate limit, gets at least that wait.
    const waitMs = Math.max(backoffMs(failures), error.waitMs ?? 0);
    writeCursor(paths, trigger.id, { ...last, lastPoll: at, failures, error: error.message, nextAt: new Date(now.getTime() + waitMs).toISOString() }, ctx.deps.io);
    ctx.report.failed.push(trigger.id);
    appendTriggerLog(paths, { at, decision: "failed", trigger: trigger.id, why: error.message });
    ctx.log(`trigger ${trigger.id}: the poll failed, try ${failures}: ${error.message}`);
  }
}

/**
 * The source to call, or why the trigger stops: its on entry or its source is no longer what the
 * person turned on. A source sous ships is found again each time, since an update moves its file.
 */
function currentSource(ctx: Context, trigger: TriggerEntry): { source: SourceFile } | { stopped: string } {
  let entry: OnEntry | undefined;
  try {
    entry = resolveWorkflow(ctx.paths, trigger.projectDir, trigger.file).extras.on?.[trigger.index];
  } catch (error) {
    return { stopped: `the workflow file ${trigger.file} cannot be read: ${(error as Error).message}` };
  }
  if (!entry) return { stopped: `the workflow file ${trigger.file} has no on entry ${trigger.index + 1} now` };
  if (onHash(entry) !== trigger.onHash) return { stopped: `the on entry of ${trigger.file} changed since it was turned on` };
  const found = findSource(ctx.paths, trigger.projectDir, trigger.source.name, ctx.deps.shipped);
  if (!found) return { stopped: `the source ${trigger.source.name} is gone` };
  if (trigger.source.builtin) return found.builtin ? { source: found } : { stopped: `${found.file} now stands in for the source ${trigger.source.name} that sous ships` };
  if (found.file !== trigger.source.file || sourceHash(found.file) !== trigger.source.hash) return { stopped: `the source file ${trigger.source.file} changed since the trigger was turned on` };
  return { source: found };
}

/** currentSource, found once a round for each trigger. */
function sourceNow(ctx: Context, trigger: TriggerEntry): { source: SourceFile } | { stopped: string } {
  let found = ctx.sources.get(trigger.id);
  if (!found) ctx.sources.set(trigger.id, (found = currentSource(ctx, trigger)));
  return found;
}

/** A round's calls get the secrets with no person at the terminal, so they run on the fixed PATH,
 *  and a source file runs only with the text the person pinned. */
const roundOptions = (ctx: Context, trigger: TriggerEntry): CallOptions => ({
  secrets: true,
  fixedPath: true,
  ...(trigger.source.builtin ? {} : { pin: trigger.source.hash }),
  ...(ctx.deps.timeoutMs ? { timeoutMs: ctx.deps.timeoutMs } : {}),
});

/** This trigger's claims that wait for a start and were made at `since` or later. */
function claimsSince(ctx: Context, trigger: TriggerEntry, since: string): number {
  let count = 0;
  for (const marker of markers(ctx.paths)) {
    const claim = readClaimByHash(ctx.paths, marker.hash);
    if (claim && !claim.broken && claim.state === "claimed" && claim.by.kind === "trigger" && claim.by.trigger === trigger.id && claim.claimedAt >= since) count++;
  }
  return count;
}

/** Claim, log or pass on one checked event. Gives 1 when it counts toward the trigger's burst.
 *  mark runs before the first claim is written. */
function onEvent(ctx: Context, trigger: TriggerEntry, event: CheckedEvent, mark: () => void): number {
  const { paths, at } = ctx;
  const claim = readClaim(paths, event.key);
  const decision = decideEvent(event, claim, trigger.on, trigger.starts);
  const line: TriggerLogLine = { at, decision: "ignored", trigger: trigger.id, key: event.key, kind: event.kind, ...(event.url ? { url: event.url } : {}) };
  if (decision.what === "own") {
    const mine = claim!.by.kind === "trigger" && claim!.by.trigger === trigger.id;
    // Another trigger that watches the same items claimed this event first.
    if (!mine) appendTriggerLog(paths, { ...line, runId: claim!.runId, why: `another trigger or the person claimed the item first, for run ${claim!.runId || "none"}` });
    // A claim a cut-off round made counts through claimsSince, so it is not counted again here.
    return 0;
  }
  if (decision.what === "follow-up") {
    followUp(ctx, trigger, claim!, event);
    return 0;
  }
  if (decision.what === "ignored") {
    appendTriggerLog(paths, { ...line, why: decision.why });
    return 0;
  }
  const runId = generateRunId();
  mark();
  // The marker comes first, so no claim exists without one.
  ctx.cut("marker");
  addMarker(paths, event.key, at, ctx.deps.io);
  ctx.cut("claim");
  const made = createClaim(
    paths,
    {
      key: event.key,
      ...(event.url ? { url: event.url } : {}),
      claimedAt: at,
      by: { kind: "trigger", trigger: trigger.id, workflow: trigger.file, projectDir: trigger.projectDir, onHash: trigger.onHash },
      runId,
      event: { ...event },
      state: "claimed",
      again: [],
    },
    ctx.deps.io,
  );
  if (!made) {
    // Another process claimed the key since the read. Its claim decides, and this event follows.
    const other = readClaim(paths, event.key);
    if (other) followUp(ctx, trigger, other, event);
    return 0;
  }
  ctx.report.claimed.push(event.key);
  appendTriggerLog(paths, { ...line, decision: "claimed", runId });
  return 1;
}

/** A later event on a claimed item. It starts nothing. The feature that messages a running run
 *  will deliver it from here, to the claim's run or the last run the person started again. */
function followUp(ctx: Context, trigger: TriggerEntry, claim: Claim, event: CheckedEvent): void {
  const runId = claim.again.at(-1)?.runId ?? claim.runId;
  appendTriggerLog(ctx.paths, { at: ctx.at, decision: "follow-up", trigger: trigger.id, key: event.key, kind: event.kind, runId, ...(event.url ? { url: event.url } : {}) });
}

// ── The trigger's own state ──────────────────────────────────────────────────────────────────────

/** Write one trigger's entry. The round holds the lock, so no other process writes the list now. */
function saveTrigger(ctx: Context, trigger: TriggerEntry): void {
  writeTriggers(
    ctx.paths,
    readTriggers(ctx.paths).map((entry) => (entry.id === trigger.id ? trigger : entry)),
    ctx.deps.io,
  );
}

/** Tell the person once per `what`. True when this call told them. */
function tellOnce(ctx: Context, told: string[] | undefined, what: string, title: string, body: string): string[] | undefined {
  if (told?.includes(what)) return undefined;
  ctx.tell(title, body);
  return [...(told ?? []), what];
}

function stop(ctx: Context, trigger: TriggerEntry, why: string): void {
  trigger.stopped = why;
  const command = `sous trigger on ${word(trigger.file)} --project ${word(trigger.projectDir)}`;
  trigger.told = tellOnce(ctx, trigger.told, `stopped:${why}`, `${trigger.name} stopped watching`, `${why}. ${command} turns it on again, from that moment.`) ?? trigger.told;
  saveTrigger(ctx, trigger);
  appendTriggerLog(ctx.paths, { at: ctx.at, decision: "stopped", trigger: trigger.id, why });
  ctx.log(`trigger ${trigger.id}: stopped, ${why}`);
}

function holdTrigger(ctx: Context, trigger: TriggerEntry, why: string): void {
  trigger.held = why;
  trigger.heldAt = ctx.at;
  const release = `sous trigger release ${word(trigger.name)} --project ${word(trigger.projectDir)}`;
  trigger.told = tellOnce(ctx, trigger.told, `held:${why}`, `${trigger.name} holds its new items`, `${why}. sous trigger items --held lists them. ${release} lets them start, sous trigger off ${word(trigger.name)} skips them.`) ?? trigger.told;
  saveTrigger(ctx, trigger);
  appendTriggerLog(ctx.paths, { at: ctx.at, decision: "held", trigger: trigger.id, why });
  ctx.log(`trigger ${trigger.id}: held, ${why}`);
}

// ── Settling ─────────────────────────────────────────────────────────────────────────────────────

/** Start each claim that waits, oldest first. A marker whose claim needs nothing more goes. */
async function settle(ctx: Context): Promise<void> {
  const triggers = new Map(readTriggers(ctx.paths).map((trigger) => [trigger.id, trigger]));
  const loadOf = loads(ctx);
  const open = markers(ctx.paths).sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  for (const marker of open) {
    const claim = readClaimByHash(ctx.paths, marker.hash);
    if (!claim || claim.broken || (claim.state !== "claimed" && claim.state !== "started") || claim.by.kind !== "trigger") {
      removeMarker(ctx.paths, marker.hash);
      continue;
    }
    try {
      if (claim.state === "started") watchLaunch(ctx, claim);
      else await settleClaim(ctx, claim, triggers.get(claim.by.trigger), loadOf);
    } catch (error) {
      // A claim another process keeps locked waits for the next round. The claims after it go on.
      if (!(error instanceof ClaimLockTimeout)) throw error;
      ctx.log(`claim ${claim.key}: ${error.message}. It waits for the next round`);
    }
  }
}

/** Each trigger's load, read from the runs once per round and only for a trigger with a limit. */
function loads(ctx: Context): { of(trigger: TriggerEntry): TriggerLoad; started(trigger: TriggerEntry): void } {
  let runs: RunView[] | undefined;
  const cache = new Map<string, TriggerLoad>();
  const limited = (trigger: TriggerEntry) => trigger.on.maxActive !== undefined || trigger.on.perDay !== undefined;
  const of = (trigger: TriggerEntry): TriggerLoad => {
    if (!limited(trigger)) return { active: 0, lastDay: 0 };
    let load = cache.get(trigger.id);
    if (!load) {
      runs ??= listRuns(ctx.paths);
      const mine = runs.filter((run) => run.record.event?.trigger === trigger.id);
      load = { active: mine.filter((run) => run.unfinished && (run.status !== "not started" || mayStillStart(ctx, run))).length, lastDay: mine.filter((run) => ctx.now.getTime() - Date.parse(run.record.createdAt) < DAY_MS).length };
      cache.set(trigger.id, load);
    }
    return load;
  };
  const started = (trigger: TriggerEntry) => {
    const load = cache.get(trigger.id);
    if (load) Object.assign(load, { active: load.active + 1, lastDay: load.lastDay + 1 });
  };
  return { of, started };
}

/** Whether a run with no state may still start: its claim waits to launch it, or launched it so
 *  lately that its worker may be loading. A run whose worker refused it, whose claim was skipped,
 *  or whose worker never wrote a thing never starts by itself, so it holds no place under maxActive. */
function mayStillStart(ctx: Context, run: RunView): boolean {
  if (run.record.refused || !run.record.event) return false;
  const claim = readClaim(ctx.paths, run.record.event.key);
  if (!claim || claim.broken || claim.runId !== run.runId) return false;
  if (claim.state === "claimed") return true;
  return claim.state === "started" && !!claim.launchingAt && ctx.now.getTime() - Date.parse(claim.launchingAt) < LAUNCH_GRACE_MS;
}

async function settleClaim(ctx: Context, claim: Claim, trigger: TriggerEntry | undefined, load: ReturnType<typeof loads>): Promise<void> {
  const { paths } = ctx;
  const record = loadRecord(paths, claim.runId);
  // launchingAt is written only after the run's record is on disk. A claim that has it and no
  // record had its run launched, then removed by the person or by sous prune. It started once.
  if (!record && claim.launchingAt) return startedOnce(ctx, claim, trigger);
  // The person started the item by hand since this run launched. Their run goes on, and this one
  // never launches again, whatever cut its first launch.
  const later = record && claim.launchingAt ? laterRunOnItem(paths, record) : undefined;
  if (later) return replaced(ctx, claim, later.runId);
  // A launch a crash cut off, or a worker that died with the machine, goes back to the launch
  // with no worker in sight. Its claim may have waited days, so it is checked as a claim that
  // never launched is.
  const before = record && claim.launchingAt ? launchStep(claim, { state: !!readState(paths, claim.runId), workerAlive: workerAlive(record) }, ctx.now) : undefined;
  if (before === "wait") return;
  // A run never launched waits on its trigger as a claim with no run does. Only its limits are
  // counted already, since its record counts toward them.
  if (!claim.launchingAt || before === "launch") {
    if (!trigger) return skip(ctx, claim, "its trigger is off", false);
    if (claim.by.kind === "trigger" && claim.by.onHash && claim.by.onHash !== trigger.onHash) {
      return skip(ctx, claim, "the trigger was turned on with another on entry since the item matched", true);
    }
    const why = trigger.stopped ? `the trigger stopped: ${trigger.stopped}` : record ? trigger.held : holdFor(trigger, trigger.on, load.of(trigger));
    if (why) return holdClaim(ctx, claim, why);
    const cursor = readCursor(paths, trigger.id);
    // A round that wrote claims was cut off before it checked them against burst. The next poll that answers does.
    if (!record && cursor?.claiming) return;
    // With no record, createRun refuses an unapproved workflow. A record made before an edit would
    // launch the run under texts the person has not approved, so the claim waits for them here.
    if (record && !approvedNow(ctx, trigger)) return holdClaim(ctx, claim, "not approved");
    // The person may have changed the workflow's on entry, or its source, since the last poll. The
    // next poll stops the trigger. Until then, no claim of it starts, even one checked lately.
    const source = sourceNow(ctx, trigger);
    if ("stopped" in source) return holdClaim(ctx, claim, `the trigger stopped: ${source.stopped}`);
    // A claim that waited, for any reason, is checked again, since the item may have closed
    // meanwhile. Its age says so, so no path that leaves a claim waiting skips the check. One get a poll
    // interval is enough, none goes to a source that failed its last poll or asked for a wait,
    // and none to an item whose workflow waits for the person's approval.
    const unchecked = !checkedLately(ctx, claim, trigger);
    if (unchecked && approvedNow(ctx, trigger)) {
      if (cursor?.failures) return;
      if (claim.getRetryAt && ctx.now.getTime() < Date.parse(claim.getRetryAt)) return;
      if (!(await stillMatches(ctx, claim, trigger))) return;
    }
    if (!record) {
      // The person's start by hand reads the claim under the same lock. It skips a claim whose
      // run has not launched, record or not, and joins one whose run has, never in between.
      const made = withClaim(paths, claim.key, () => {
        const now = readClaim(paths, claim.key);
        if (!now || now.state !== "claimed") return "gone";
        if (loadRecord(paths, claim.runId)) return "made";
        return startRun(ctx, now, trigger) ? "made" : "held";
      });
      if (made === "held") return;
      if (made === "made") load.started(trigger);
      // The person approved the texts after this round read them, so createRun made the run and
      // no get ran. The next round runs it before the launch, as for any record that waited.
      if (unchecked && !approvedNow(ctx, trigger)) return;
    }
  }
  // A person who started the item by hand meanwhile may have skipped the claim.
  const current = readClaim(paths, claim.key);
  if (!current || current.state !== "claimed") return removeMarker(paths, keyHash(claim.key));
  const step = launchStep(current, { state: !!readState(paths, claim.runId), workerAlive: workerAlive(loadRecord(paths, claim.runId)!) }, ctx.now);
  if (step === "wait") return;
  if (step === "launch") {
    // Under the claim's lock, so a sous stop, a turn-off or a start by hand that skipped the claim
    // since the read above wins. The launcher writes the worker's pid before the lock goes, so
    // each of them sees the run launched, or not launched, and a launch a crash cut off as not.
    const launched = withClaim(paths, claim.key, () => {
      const launching = updateClaim(paths, claim.key, (value) => (value.state === "claimed" ? { ...value, launchingAt: ctx.at } : value), ctx.deps.io);
      if (launching.state !== "claimed") return false;
      ctx.cut("launch");
      ctx.deps.launch(paths, claim.runId, "start");
      ctx.cut("launched");
      return true;
    });
    if (!launched) return removeMarker(paths, keyHash(claim.key));
  }
  // The claim's lock went with the launch, so a sous stop, a turn-off or a start by hand may have
  // skipped the claim since. Only a claim that still waits becomes started. Writing over a skip
  // would let watchLaunch take a dead worker for a cut launch and launch the run again.
  let marked = false;
  const startedClaim = updateClaim(paths, claim.key, (value) => (value.state === "claimed" ? ((marked = true), { ...value, state: "started", startedAt: ctx.at, held: undefined }) : value), ctx.deps.io);
  if (!marked) return removeMarker(paths, keyHash(claim.key));
  watchLaunch(ctx, startedClaim);
  ctx.report.started.push(claim.runId);
  appendTriggerLog(paths, { at: ctx.at, decision: "started", trigger: trigger?.id ?? (claim.by.kind === "trigger" ? claim.by.trigger : undefined), key: claim.key, runId: claim.runId, ...(claim.url ? { url: claim.url } : {}) });
  ctx.log(`trigger ${trigger?.id ?? "(off)"}: started run ${claim.runId} for ${claim.url ?? claim.key}`);
}

/**
 * A started claim keeps its marker until its run has a saved state. A live worker with no state
 * yet keeps it too: the launcher writes the worker's pid before it returns, so the worker is alive
 * in the round that launches it, and the machine may still go down before its first state. A
 * worker that died with the machine before its first state goes back to claimed, as a
 * launch a crash cut off, and the next round launches it again. A worker that refused the run, or
 * ended in this boot before it wrote a thing, never starts it, and the run keeps its item, as a
 * failed run does. The person hears once, with the rerun command.
 */
function watchLaunch(ctx: Context, claim: Claim): void {
  const record = loadRecord(ctx.paths, claim.runId);
  if (!record || readState(ctx.paths, claim.runId)) return removeMarker(ctx.paths, keyHash(claim.key));
  // A run the person replaced by hand stays started, and its item stays with their run.
  if (laterRunOnItem(ctx.paths, record)) return removeMarker(ctx.paths, keyHash(claim.key));
  if (workerAlive(record)) return;
  // The person stopped the run before its first state. It stays stopped and keeps its item.
  if (claim.stoppedAt) return removeMarker(ctx.paths, keyHash(claim.key));
  const again = withClaim(ctx.paths, claim.key, () => {
    const current = readClaim(ctx.paths, claim.key);
    if (!current || current.broken || current.state !== "started" || current.runId !== claim.runId || !waitsToLaunch(ctx.paths, current)) return false;
    updateClaim(ctx.paths, claim.key, (value) => ({ ...value, state: "claimed", startedAt: undefined }), ctx.deps.io);
    return true;
  });
  if (again) return ctx.log(`claim ${claim.key}: the worker of run ${claim.runId} died with the machine before it started, so the next round launches it again`);
  if (!record.refused && claim.launchingAt && ctx.now.getTime() - Date.parse(claim.launchingAt) < LAUNCH_GRACE_MS) return;
  const why = record.refused ?? `run ${claim.runId} launched, and its worker ended before it wrote a thing`;
  appendTriggerLog(ctx.paths, { at: ctx.at, decision: "failed", trigger: claim.by.kind === "trigger" ? claim.by.trigger : undefined, key: claim.key, runId: claim.runId, why });
  ctx.log(`claim ${claim.key}: ${why}`);
  ctx.tell(`${record.workflow} did not start`, `${claim.url ?? claim.key}: ${why}. The item stays with this run. sous rerun ${claim.runId} starts it again.`);
  removeMarker(ctx.paths, keyHash(claim.key));
}

/** Ask the source whether a claim's item still meets every condition. False when the claim was
 *  skipped or stays held. */
async function stillMatches(ctx: Context, claim: Claim, trigger: TriggerEntry): Promise<boolean> {
  const found = sourceNow(ctx, trigger);
  if ("stopped" in found) {
    holdClaim(ctx, claim, `the trigger stopped: ${found.stopped}`);
    return false;
  }
  try {
    const options = roundOptions(ctx, trigger);
    const got = await getFromSource(ctx.paths, found.source, trigger.on.watch, { key: claim.key, ...(claim.url ? { url: claim.url } : {}) }, options);
    if (got.matches) {
      updateClaim(ctx.paths, claim.key, (value) => ({ ...value, checkedAt: ctx.at, getFailures: undefined, getRetryAt: undefined }), ctx.deps.io);
      return true;
    }
    skip(ctx, claim, got.why ?? "the item no longer matches", true);
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    updateClaim(ctx.paths, claim.key, (value) => {
      const failures = (value.getFailures ?? 0) + 1;
      return { ...value, getFailures: failures, getRetryAt: new Date(ctx.now.getTime() + Math.max(backoffMs(failures), error.waitMs ?? 0)).toISOString() };
    }, ctx.deps.io);
    holdClaim(ctx, claim, `the source's get failed: ${error.message}`);
  }
  return false;
}

/** Whether a poll or the source's get said the claim's item matches within the trigger's poll
 *  interval. The poll that claimed it counts, so a claim that starts in its own round needs no get. */
function checkedLately(ctx: Context, claim: Claim, trigger: TriggerEntry): boolean {
  const last = Math.max(Date.parse(claim.claimedAt), claim.checkedAt ? Date.parse(claim.checkedAt) : 0);
  return ctx.now.getTime() - last < nextPollMs(trigger.on, undefined);
}

/** Whether the trigger's workflow has the person's yes now, asked once a round for each trigger. */
function approvedNow(ctx: Context, trigger: TriggerEntry): boolean {
  let approved = ctx.approved.get(trigger.id);
  if (approved === undefined) {
    try {
      needApproval(ctx.paths, trigger.projectDir, resolveWorkflow(ctx.paths, trigger.projectDir, trigger.file), { by: "sous", through: { kind: "trigger", trigger: trigger.id } });
      approved = true;
    } catch (error) {
      // Any other problem shows when the run is made, which tells the person.
      approved = !(error instanceof NotApproved);
    }
    ctx.approved.set(trigger.id, approved);
  }
  return approved;
}

/** Write the claim's run with the claim's run id. False when createRun refused, and the claim waits. */
function startRun(ctx: Context, claim: Claim, trigger: TriggerEntry): boolean {
  ctx.cut("createRun");
  try {
    createRun(ctx.paths, {
      runId: claim.runId,
      workflow: trigger.file,
      projectDir: trigger.projectDir,
      inputs: { ...trigger.on.inputs, event: claim.event },
      priority: "schedule",
      origin: "event",
      ...(trigger.on.budget ? { budget: trigger.on.budget } : {}),
      who: { by: "sous", through: { kind: "trigger", trigger: trigger.id } },
      command: `sous run ${word(trigger.name)} --event ${word(claim.url ?? claim.key)}`,
    });
  } catch (error) {
    if (error instanceof NotApproved) {
      holdClaim(ctx, claim, "not approved");
      // The person hears once per edit, however many claims wait on it.
      const hashes = error.texts.map((text) => text.hash).join(",");
      const project = ` --project ${word(trigger.projectDir)}`;
      const approve = error.texts.map((text) => `${approveCall(text.workflow, true)}${project}`).join(", then ");
      const told = tellOnce(ctx, trigger.told, `approval:${hashes}`, `${error.workflow} needs your approval`, `The trigger ${trigger.id} holds its items, because ${error.texts.map((text) => text.workflow).join(", ")} is new or changed since you approved it. ${approve} lets them start.`);
      if (told) {
        trigger.told = told;
        saveTrigger(ctx, trigger);
      }
      return false;
    }
    const why = `the run could not start: ${(error as Error).message}`;
    holdClaim(ctx, claim, why);
    const told = tellOnce(ctx, claim.told, why, `${trigger.name} could not start`, `${why}. The item ${claim.url ?? claim.key} waits.`);
    if (told) updateClaim(ctx.paths, claim.key, (value) => ({ ...value, told }), ctx.deps.io);
    return false;
  }
  ctx.cut("record");
  return true;
}

function holdClaim(ctx: Context, claim: Claim, why: string): void {
  if (claim.held === why) return;
  updateClaim(ctx.paths, claim.key, (value) => ({ ...value, held: why, heldAt: value.heldAt ?? ctx.at }), ctx.deps.io);
  appendTriggerLog(ctx.paths, { at: ctx.at, decision: "held", ...(claim.by.kind === "trigger" ? { trigger: claim.by.trigger } : {}), key: claim.key, runId: claim.runId, why });
}

/** A claim whose run the person replaced with a run of their own by hand. It stays started, so no
 *  round launches it again. */
function replaced(ctx: Context, claim: Claim, by: string): void {
  const done = withClaim(ctx.paths, claim.key, () => updateClaim(ctx.paths, claim.key, (value) => (value.state === "claimed" ? { ...value, state: "started", startedAt: value.launchingAt, held: undefined } : value), ctx.deps.io));
  removeMarker(ctx.paths, keyHash(claim.key));
  if (claim.state === "claimed" && done.state === "started") ctx.log(`claim ${claim.key}: run ${by} replaced run ${claim.runId} by hand, so ${claim.runId} does not launch again`);
}

/** A claim whose run was launched and then removed. It never starts again. */
function startedOnce(ctx: Context, claim: Claim, trigger: TriggerEntry | undefined): void {
  const done = updateClaim(ctx.paths, claim.key, (value) => (value.state === "claimed" ? { ...value, state: "started", startedAt: value.launchingAt, held: undefined } : value), ctx.deps.io);
  removeMarker(ctx.paths, keyHash(claim.key));
  if (done.state !== "started" || claim.state !== "claimed") return;
  appendTriggerLog(ctx.paths, { at: ctx.at, decision: "started", ...(trigger ? { trigger: trigger.id } : {}), key: claim.key, runId: claim.runId, why: "its run launched, and was removed before sous noted the start" });
}

function skip(ctx: Context, claim: Claim, why: string, tell: boolean): void {
  // The person's start by hand may have changed the claim during the source's get. Theirs stands.
  const now = updateClaim(ctx.paths, claim.key, (value) => (value.state === "claimed" ? { ...value, state: "skipped", why, held: undefined } : value), ctx.deps.io);
  removeMarker(ctx.paths, keyHash(claim.key));
  if (now.state !== "skipped" || now.why !== why) return;
  appendTriggerLog(ctx.paths, { at: ctx.at, decision: "skipped", ...(claim.by.kind === "trigger" ? { trigger: claim.by.trigger } : {}), key: claim.key, runId: claim.runId, why });
  if (tell) ctx.tell("An item that waited was skipped", `${claim.url ?? claim.key}: ${why}. sous run with --event starts it by hand.`);
}
