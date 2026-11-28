// What a trigger would do, asked without turning anything on: a test poll, the event of one item
// for a start by hand, and the problems of each on entry for sous check. None of them writes a
// claim, a cursor or the triggers file.

import { resolveWorkflow } from "../../workflows/dir.js";
import type { OnEntry } from "../../workflows/meta.js";
import type { Who } from "../actions.js";
import { loadConfig, type HomePaths } from "../home.js";
import { Refusal, word } from "../refusal.js";
import { decideEvent, startKinds } from "./decide.js";
import { checkEvent, isEventName, type CheckedEvent } from "./event.js";
import { readClaim } from "./items.js";
import { describeSource, findSource, getFromSource, pollSource, SourceError, type SourceFile } from "./source.js";
import { readCursor } from "./store.js";
import { entryProblems, onEntries, onHash, readTriggers, secretsFor, sourceOf, triggerId, withTriggerLock } from "./registry.js";

/** What one event of a test poll would lead to. */
export interface TestEvent {
  key: string;
  kind: string;
  url?: string;
  title?: string;
  /** What sous would do with it. */
  would: string;
}

/** One entry's test poll. */
export interface TriggerTest {
  trigger: string;
  on: boolean;
  /** The entry's problems against the source's describe. The poll does not run when there are some. */
  problems: string[];
  events: TestEvent[];
  /** The source has more pages after this one. */
  more: boolean;
  /** The poll failed, or gave a bad event. */
  error?: string;
}

/**
 * One poll per on entry of a workflow, which writes nothing. A trigger that is on polls from its
 * cursor, and each event says what the round would do. One that is off polls from the start, and
 * its events are where a turn-on would start from, so none of them would start a run.
 */
export async function testTrigger(paths: HomePaths, request: { workflow: string; projectDir: string; who: Who; shipped?: string; timeoutMs?: number; lockWaitMs?: number }): Promise<TriggerTest[]> {
  const { resolved, entries } = onEntries(paths, request.projectDir, request.workflow);
  const sources = entries.map((entry) => sourceOf(paths, request.projectDir, entry, request.shipped));
  const optionsFor = (source: SourceFile) => ({ projectDir: request.projectDir, secrets: secretsFor(paths, source, request.who), ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}) });
  return withTriggerLock(
    paths,
    async () => {
      const tests: TriggerTest[] = [];
      for (const [index, entry] of entries.entries()) {
        const id = triggerId(resolved.name, resolved.file, index);
        const on = readTriggers(paths).find((trigger) => trigger.id === id);
        const test: TriggerTest = { trigger: id, on: !!on, problems: [], events: [], more: false };
        tests.push(test);
        try {
          const options = optionsFor(sources[index]!);
          const described = await describeSource(paths, sources[index]!, options);
          test.problems = entryProblems(entry, described);
          if (test.problems.length) continue;
          const starts = on && on.onHash === onHash(entry) ? on.starts : startKinds(entry, described.starts);
          const answer = await pollSource(paths, sources[index]!, entry.watch, on ? (readCursor(paths, id)?.cursor ?? null) : null, options);
          test.more = answer.more;
          for (const raw of answer.events) {
            const checked = checkEvent(raw);
            if ("error" in checked) throw new SourceError(`the source ${sources[index]!.name} gave a bad event: ${checked.error}`);
            const event = checked.event;
            const title = event.text.title?.slice(0, 120);
            test.events.push({ key: event.key, kind: event.kind, ...(event.url ? { url: event.url } : {}), ...(title ? { title } : {}), would: on ? wouldDo(paths, event, entry, starts) : "nothing: it matched before the turn-on, and the trigger starts from that moment" });
          }
          if (answer.gap) test.error = `the source says it may have missed events: ${answer.gap}`;
        } catch (error) {
          if (!(error instanceof SourceError)) throw error;
          test.error = error.message;
        }
      }
      return tests;
    },
    request.lockWaitMs,
  );
}

function wouldDo(paths: HomePaths, event: CheckedEvent, entry: OnEntry, starts: string[]): string {
  const claim = readClaim(paths, event.key);
  const decision = decideEvent(event, claim, entry, starts);
  if (decision.what === "claim") return "claim the item and start a run";
  if (decision.what === "ignored") return `ignore it: ${decision.why}`;
  const run = claim!.runId ? `run ${claim!.runId}` : "the person, with no run";
  return decision.what === "own" ? `nothing: its claim, for ${run}, has this event` : `log a follow-up: the item is claimed for ${run}`;
}

/** The event of one item, for a start by hand or a dry run, and whether it meets the conditions now. */
export interface ItemEvent {
  event: CheckedEvent;
  /** From the claim, with no call to the source. */
  fromClaim: boolean;
  matches?: boolean;
  why?: string;
}

/**
 * The event of one item, by its key or its URL. A key with a claim gives the claim's event. Else
 * each on entry's source is asked with get, in order, and the first answer wins.
 */
export async function itemEvent(paths: HomePaths, request: { workflow: string; projectDir: string; item: string; who: Who; shipped?: string; timeoutMs?: number }): Promise<ItemEvent> {
  const { resolved, entries } = onEntries(paths, request.projectDir, request.workflow);
  const byUrl = request.item.startsWith("https://");
  if (!byUrl && !isEventName(request.item)) {
    throw new Refusal("workflow_invalid", `--event ${request.item} is neither an https:// address nor an item key`, "Give the item's URL, or its key as sous trigger items shows it.", "sous trigger items --json");
  }
  const claimed = byUrl ? undefined : readClaim(paths, request.item)?.event;
  if (claimed) {
    const checked = checkEvent(claimed);
    if ("event" in checked) return { event: checked.event, fromClaim: true };
  }
  const failures: string[] = [];
  for (const entry of entries) {
    const source = sourceOf(paths, request.projectDir, entry, request.shipped);
    try {
      const answer = await getFromSource(paths, source, entry.watch, byUrl ? { url: request.item } : { key: request.item }, { projectDir: request.projectDir, secrets: secretsFor(paths, source, request.who), ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}) });
      if (answer.event === undefined) throw new SourceError(`the source ${source.name} has no such item: ${answer.why ?? "it is gone"}`);
      const checked = checkEvent(answer.event);
      if ("error" in checked) throw new SourceError(`the source ${source.name} gave a bad event: ${checked.error}`);
      return { event: checked.event, fromClaim: false, matches: answer.matches, ...(answer.why ? { why: answer.why } : {}) };
    } catch (error) {
      if (!(error instanceof SourceError)) throw error;
      failures.push(error.message);
    }
  }
  throw new Refusal("workflow_invalid", `no source of ${resolved.name} found ${request.item}: ${failures.join("; ")}`, "Check the URL or the key, and that the source can reach the outside system.", `sous trigger test ${word(resolved.name)}`);
}

/**
 * The problems of each on entry against its source, for sous check: a source that is missing or
 * fails to describe itself, and events or watch settings it does not know. Empty with no meta.on.
 */
export async function checkOnEntries(paths: HomePaths, request: { workflow: string; projectDir: string; who: Who; shipped?: string; timeoutMs?: number }): Promise<string[]> {
  const resolved = resolveWorkflow(paths, request.projectDir, request.workflow);
  const entries = resolved.extras.on ?? [];
  const problems: string[] = [];
  if (entries.length && (resolved.extras.place ?? loadConfig(paths).defaultPlace) === "folder") {
    problems.push(`meta.place: a run an outside event starts never works in the project folder. Set place: "worktree" or place: "none"`);
  }
  for (const [index, entry] of entries.entries()) {
    const where = entries.length > 1 ? `meta.on[${index}]` : "meta.on";
    const source = findSource(paths, request.projectDir, entry.source, request.shipped);
    if (!source) {
      problems.push(`${where}: no source ${entry.source}. sous looks in .sous/sources, ${paths.home}/sources and the sources sous ships`);
      continue;
    }
    try {
      const described = await describeSource(paths, source, { projectDir: request.projectDir, secrets: secretsFor(paths, source, request.who), ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}) });
      problems.push(...entryProblems(entry, described).map((problem) => `${where}: ${problem}`));
    } catch (error) {
      if (!(error instanceof SourceError)) throw error;
      problems.push(`${where}: ${error.message}`);
    }
  }
  return problems;
}
