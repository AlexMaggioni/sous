// The triggers that are on, in triggers/triggers.json. Only the person turns one on, by a command
// in their own terminal or the page's button. An agent's call writes a request for the person,
// and a step of a run gets nothing. The entry pins what the person said yes to: the workflow file,
// the project, a hash of the on entry and the source file with a hash of its text.

import { createHash } from "node:crypto";
import { readStrictJsonFile, writeJsonFileDurably, type DurableIo } from "../../json-file.js";
import { resolveWorkflow, type ResolvedWorkflow } from "../../workflows/dir.js";
import type { OnEntry } from "../../workflows/meta.js";
import { recordAction, type Who } from "../actions.js";
import { needApproval } from "../approval-check.js";
import { loadConfig, type HomePaths } from "../home.js";
import { notify, type Tell } from "../notify.js";
import { Refusal, word } from "../refusal.js";
import { decideEvent, nextPollMs, startKinds } from "./decide.js";
import { checkEvent, isEventName, type CheckedEvent } from "./event.js";
import { listClaims, readClaim, updateClaim } from "./items.js";
import { describeSource, findSource, getFromSource, pollSource, SourceError, sourceHash, type Describe, type SourceFile } from "./source.js";
import { folderFor, keyHash, readCursor, readRequests, releaseTriggerLock, removeCursor, removeMarker, removeRequest, takeTriggerLock, triggerLockHolder, triggersFile, writeCursor, writeRequest, type CursorFile } from "./store.js";

/** One trigger that is on: one entry of a workflow's meta.on. */
export interface TriggerEntry {
  /** The workflow's name and 16 hex of its file and the entry's place, such as bugfix-1a2b3c4d5e6f7a8b. */
  id: string;
  name: string;
  /** The workflow file the person turned on. */
  file: string;
  projectDir: string;
  /** The entry's place in meta.on. */
  index: number;
  on: OnEntry;
  /** The sha256 of the entry. When the file's entry no longer has it, the trigger stops. */
  onHash: string;
  /** The source file, with the sha256 of its text when sous does not ship it. */
  source: SourceFile & { hash?: string };
  /** The kinds that start a run, by the entry or the source's describe. */
  starts: string[];
  turnedOnAt: string;
  by: Who;
  /** Why every claim of the trigger waits until the person releases it: a burst or a gap. */
  held?: string;
  heldAt?: string;
  /** Why the trigger polls no more: its entry or its source changed since the person's yes. */
  stopped?: string;
  /** The notices the person got about this trigger, so each goes once. */
  told?: string[];
}

/** The terms of an on entry that the person reads before they turn it on. */
export interface TriggerTerms {
  source: string;
  /** The source's file when sous does not ship it, so the person sees whose code polls. */
  sourceFile?: string;
  watch: Record<string, unknown>;
  events?: string[];
  from?: OnEntry["from"];
  limits: Pick<OnEntry, "every" | "budget" | "maxActive" | "perDay" | "burst">;
}

/** An agent's request to turn a trigger on, until the person answers it. readTriggerRequests
 *  gives the terms as the workflow file says now, since those are what the person's turn-on
 *  turns on, and sets changed when they differ from what the agent asked. */
export interface TriggerRequest extends TriggerTerms {
  trigger: string;
  workflow: string;
  file: string;
  projectDir: string;
  /** The entry's place in meta.on, the sha256 of the entry the agent asked for, and how many
   *  entries the file had then. */
  index: number;
  onHash: string;
  count: number;
  /** The kinds that start a run: the entry's events, else the source's describe starts. */
  starts: string[];
  /** The kinds the source's describe said start a run when the agent asked. */
  described?: string[];
  /** The source the entry named when the agent asked, and the folder of the sources sous ships
   *  then, so a read finds the source the same way. */
  sourceAt?: SourceTerms;
  shipped?: string;
  by: Who;
  at: string;
  /** The command the person types. readTriggerRequests adds --terms with the terms the file has
   *  now, and leaves it unset when the entry or its source is gone, since nothing turns on then. */
  command?: string;
  /** The hash of the terms the file has now, from termsHash. Unset when the entry or its source
   *  is gone, since no terms in the file are the ones the agent asked for. */
  terms?: string;
  /** Why the terms are not what the agent asked for. Unset when they are. */
  changed?: string;
}

/** A source as the person reads it: one sous ships by its name, any other by its file and the
 *  sha256 of its text, so a file that stands in for it later gives other terms. */
export type SourceTerms = { name: string; builtin: true } | { name: string; file: string; hash: string };

/** A file that does not read gets a hash no file has, so its trigger stops at the next round. */
function sourceTerms(source: SourceFile & { hash?: string }, kept = false): SourceTerms {
  return source.builtin ? { name: source.name, builtin: true } : { name: source.name, file: source.file, hash: (kept ? source.hash : sourceHash(source.file)) ?? "unreadable" };
}

const sameSource = (a: SourceTerms | undefined, b: SourceTerms) => !!a && sortedHash(a) === sortedHash(b);

/** The terms of an entry, with only the limits it sets, and the source's file when sous does not ship it. */
export function triggerTerms(entry: OnEntry, source?: SourceFile): TriggerTerms {
  return {
    source: entry.source,
    ...(source && !source.builtin ? { sourceFile: source.file } : {}),
    watch: entry.watch,
    ...(entry.events ? { events: entry.events } : {}),
    ...(entry.from !== undefined ? { from: entry.from } : {}),
    limits: Object.fromEntries((["every", "budget", "maxActive", "perDay", "burst"] as const).filter((name) => entry[name] !== undefined).map((name) => [name, entry[name]])),
  };
}

/** The triggers that are on. A file that does not parse throws, so no round reads it as "none on"
 *  and skips the claims that wait. Only a person's edit breaks it, since sous writes it whole. */
export function readTriggers(paths: HomePaths): TriggerEntry[] {
  const value = readStrictJsonFile<unknown>(triggersFile(paths), []);
  if (!Array.isArray(value)) throw new Error(`${triggersFile(paths)} is not a list of triggers. Fix or remove it, then turn the triggers on again.`);
  return value as TriggerEntry[];
}

/** The list reaches the disk before the return. Only a holder of the trigger lock writes it. */
export function writeTriggers(paths: HomePaths, triggers: TriggerEntry[], io?: DurableIo): void {
  writeJsonFileDurably(folderFor(triggersFile(paths)), triggers, undefined, io);
}

/**
 * The agents' requests, each with the terms its workflow file says now. The person's turn-on turns
 * on every entry of the file, so each entry of a file with a request shows, even one whose request
 * file is gone. An agent that drops or removes one entry's request hides nothing the command turns on.
 */
export function readTriggerRequests(paths: HomePaths): TriggerRequest[] {
  const files = new Map<string, TriggerRequest[]>();
  for (const request of readRequests<TriggerRequest>(paths)) {
    const key = `${request.projectDir}\0${request.file}`;
    files.set(key, [...(files.get(key) ?? []), request]);
  }
  const rows: TriggerRequest[] = [];
  for (const asked of files.values()) {
    asked.sort((a, b) => a.index - b.index);
    rows.push(...asked.map((request) => requestNow(paths, request)));
    let resolved: ResolvedWorkflow | undefined;
    try {
      resolved = resolveWorkflow(paths, asked[0]!.projectDir, asked[0]!.file);
    } catch {
      continue;
    }
    for (const index of (resolved.extras.on ?? []).keys()) {
      if (asked.some((request) => request.index === index)) continue;
      const { described: _described, sourceAt: _sourceAt, ...first } = asked[0]!;
      rows.push(requestNow(paths, { ...first, index, trigger: triggerId(resolved.name, resolved.file, index), onHash: "", starts: [] }, true));
    }
  }
  return rows;
}

/** A request with its entry and source as the file says now. The person's turn-on reads the
 *  file, so the person must read what the file says, not what the agent asked for. The command
 *  carries the hash of those terms, so a turn-on after a later edit, or with another source
 *  file, is refused. */
function requestNow(paths: HomePaths, request: TriggerRequest, unasked = false): TriggerRequest {
  const { source: _source, watch: _watch, events: _events, from: _from, limits: _limits, sourceFile: _sourceFile, command, ...kept } = request;
  let entries: OnEntry[] | undefined;
  try {
    entries = resolveWorkflow(paths, request.projectDir, request.file).extras.on;
  } catch {
    // The file is gone or does not parse. The person's turn-on refuses it too.
  }
  const entry = entries?.[request.index];
  if (!entries || !entry) {
    // No command: the file has nothing the agent asked for, so a turn-on would refuse or turn on something else.
    const { command: _gone, ...asked } = request;
    return { ...asked, changed: `${request.file} has no on entry ${request.index + 1} now, so there is nothing to turn on. These terms are what the agent asked for.` };
  }
  const sources = entries.map((one) => findSource(paths, request.projectDir, one.source, request.shipped));
  const source = sources[request.index];
  const lost = entries.filter((_, index) => !sources[index]).map((one) => one.source);
  const now: TriggerRequest = { ...kept, ...triggerTerms(entry, source) };
  const changed: string[] = [];
  if (unasked) changed.push(`the agent's request for on entry ${request.index + 1} of ${request.file} is gone, but sous trigger on turns on each entry of the file, this one too.`);
  else if (onHash(entry) !== request.onHash) changed.push(`the on entry changed in ${request.file} since the agent asked. These terms are what the file says now, and what sous trigger on turns on.`);
  // A source's describe runs its code, so a read never runs it. The kinds it gave hold only for the same source.
  const sourceSame = !!source && sameSource(request.sourceAt, sourceTerms(source));
  now.starts = sourceSame ? startKinds(entry, request.described ?? request.starts) : (entry.events ?? []);
  if (source && !sourceSame && !unasked) {
    const is = sourceTerms(source);
    const was = request.sourceAt;
    const said = (terms: SourceTerms) => ("builtin" in terms ? "the one sous ships" : `the file ${terms.file}`);
    const what = was && "file" in was && "file" in is && was.file === is.file ? `the text of the source file ${is.file} changed since the agent asked` : `the source ${entry.source} is ${said(is)} now, not ${was ? said(was) : "what it was"} as when the agent asked`;
    changed.push(`${what}.${entry.events ? "" : " sous trigger test shows which events start a run."}`);
  }
  if (entries.length !== request.count) {
    changed.push(`${request.file} has ${entries.length} on entries now, not ${request.count} as when the agent asked, and sous trigger on turns on each of them. sous check ${word(request.file)} shows them all.`);
  }
  if (lost.length) {
    changed.push(`sous finds no source ${lost.join(", ")} now, so sous trigger on refuses the file.`);
    return { ...now, changed: changed.join(" ") };
  }
  const terms = termsHash(request.file, entries, (sources as SourceFile[]).map((one) => sourceTerms(one)));
  Object.assign(now, { terms, ...(command ? { command: `${command} --terms ${terms}` } : {}) });
  return changed.length ? { ...now, changed: changed.join(" ") } : now;
}

/** A hash of a workflow file's path, all its on entries and their sources: the terms a person read. */
function termsHash(file: string, entries: OnEntry[], sources: SourceTerms[]): string {
  return sortedHash({ file, on: entries, sources }).slice(0, 32);
}

/** The id of a workflow file's entry. Turning the same entry on again gives the same id. */
function triggerId(name: string, file: string, index: number): string {
  const tail = createHash("sha256").update(`${file}#${index}`).digest("hex").slice(0, 16);
  return `${name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80)}-${tail}`;
}

/** The sha256 of an on entry, with its keys in order, so the same entry gives the same hash. */
export function onHash(entry: OnEntry): string {
  return sortedHash(entry);
}

function sortedHash(value: unknown): string {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted((value as Record<string, unknown>)[key])]))
        : value;
  return createHash("sha256").update(JSON.stringify(sorted(value))).digest("hex");
}

/** Run `work` while this process holds the trigger lock. Waits up to `waitMs` for a round to end. */
async function withTriggerLock<T>(paths: HomePaths, work: () => Promise<T>, waitMs = 60_000): Promise<T> {
  const until = Date.now() + waitMs;
  let token = takeTriggerLock(paths);
  while (!token) {
    if (Date.now() >= until) {
      const holder = triggerLockHolder(paths);
      throw new Error(`another sous process${holder ? ` (pid ${holder})` : ""} polls the triggers now. Try again in a minute.`);
    }
    await new Promise((done) => setTimeout(done, 200));
    token = takeTriggerLock(paths);
  }
  try {
    return await work();
  } finally {
    releaseTriggerLock(paths, token);
  }
}

/** What the person's turn-on did. */
export interface TurnOnResult {
  triggers: TriggerEntry[];
  /** Things the person should know: a source another trigger uses too, a wide `from`. */
  notes: string[];
}

export interface TurnOnRequest {
  workflow: string;
  projectDir: string;
  who: Who;
  /** --yes: the person accepts from "anyone". */
  yes?: boolean;
  /** The folder of the sources sous ships. */
  shipped?: string;
  timeoutMs?: number;
  /** The command the person types for this workflow file, for an agent's refusal. Default: sous
   *  trigger on and the file. */
  command?: (file: string) => string;
  /** --terms: the terms the person read, from termsHash. A file whose terms differ now is refused. */
  terms?: string;
  tell?: Tell;
  now?: Date;
  /** How long to wait for a round that holds the lock. Default a minute. */
  lockWaitMs?: number;
}

/** The most pages a first poll may take to say where the outside system stands. */
const FIRST_POLL_PAGES = 50;

/**
 * Turn on each entry of a workflow's meta.on, from this moment. The person's call approves the
 * workflow's text, asks each source where the outside system stands, and keeps that as the
 * trigger's cursor. An agent's call writes a request and is refused with trigger_for_people.
 */
export async function turnOn(paths: HomePaths, request: TurnOnRequest): Promise<TurnOnResult> {
  const now = request.now ?? new Date();
  const { resolved, entries } = onEntries(paths, request.projectDir, request.workflow);
  const through = request.who.through;
  if (process.platform === "win32") throw new Error("triggers need macOS or Linux for now");
  if (through.kind === "run") {
    throw new Refusal("no_person_here", `a step of run ${through.runId} cannot turn a trigger on, and has no person to ask`, "Only the person turns a trigger on. Leave it to them.", null);
  }
  const { sources, pinned, terms } = termsOf(paths, request.projectDir, resolved, entries, request.shipped);
  const command = `${request.command?.(resolved.file) ?? `sous trigger on ${word(resolved.file)}`} --terms ${terms}`;
  const config = loadConfig(paths);
  if ((resolved.extras.place ?? config.defaultPlace) === "folder") {
    throw new Refusal("workflow_invalid", `${resolved.name} works in the project folder, and a run an outside event starts never does`, `Set place: "worktree" or place: "none" in the meta of ${resolved.file}.`, null);
  }
  if (through.kind !== "person") {
    // A request checks the entry as sous check does, so the person never sees one that cannot turn on.
    const described: string[][] = [];
    for (const [index, entry] of entries.entries()) described.push((await describedEntry(paths, resolved, entries.length, index, entry, sources[index]!, request)).starts);
    const on = alreadyOn(paths, resolved, entries, pinned);
    if (on) return { triggers: on, notes: [`${resolved.name} is on already with these terms, so nothing changed.`] };
    return askThePerson(paths, resolved, entries, pinned, described, request, command, now);
  }
  if (request.terms === undefined) {
    throw new Refusal(
      "terms_needed",
      `sous turns ${resolved.name} on only with the hash of the terms you read, so an edit you have not seen never turns on`,
      "Read the terms sous trigger list or sous trigger on in a terminal shows, then type the command with --terms.",
      command,
    );
  }
  if (request.terms !== terms) {
    throw new Refusal(
      "terms_changed",
      `the on entries of ${resolved.file} changed since you read them, so sous turns nothing on`,
      "Read what the trigger watches now, then type the command shown there.",
      "sous trigger list",
    );
  }
  const anyone = entries.filter((entry) => fromAnyone(entry));
  if (anyone.length && !request.yes) {
    const words = [...new Set(anyone.flatMap(strangersIn))].map((word) => `"${word}"`).join(", ");
    throw new Refusal("needs_person", `${resolved.name} takes items from ${words}, so people outside your team who can write an item it watches start runs on this machine.`, "Type the command again with --yes when you mean it.", `${command} --yes`);
  }
  needApproval(paths, request.projectDir, resolved, request.who);
  return withTriggerLock(
    paths,
    async () => {
      const made: TriggerEntry[] = [];
      // Each cursor is written once every first poll answered, so a failed poll leaves a trigger
      // that is on now with its own cursor.
      const cursors: Array<{ id: string; value: CursorFile }> = [];
      const current = readTriggers(paths);
      for (const index of entries.keys()) notTaken(resolved, triggerId(resolved.name, resolved.file, index), current);
      for (const [index, entry] of entries.entries()) {
        const source = sources[index]!;
        const options = { projectDir: request.projectDir, secrets: secretsFor(paths, source, request.who), ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}) };
        const described = await describedEntry(paths, resolved, entries.length, index, entry, source, request);
        // The first call says where the outside system stands. Its events are what matched before
        // this moment, and start nothing.
        let answer = await pollSource(paths, source, entry.watch, null, options);
        for (let page = 1; answer.more && page < FIRST_POLL_PAGES; page++) answer = await pollSource(paths, source, entry.watch, answer.cursor, options);
        // A cursor saved mid-way would let the rest of the first call's events start runs.
        if (answer.more) throw new SourceError(`the source ${source.name} still had more after ${FIRST_POLL_PAGES} pages of its first poll, so sous cannot tell where the outside system stands. Nothing was turned on`);
        const id = triggerId(resolved.name, resolved.file, index);
        const at = now.toISOString();
        // A round cut off before its burst check left claiming. Its claims still wait for that check.
        const claiming = readCursor(paths, id)?.claiming;
        cursors.push({ id, value: { cursor: answer.cursor, lastGood: at, lastPoll: at, failures: 0, nextAt: new Date(now.getTime() + nextPollMs(entry, answer.next)).toISOString(), ...(claiming ? { claiming } : {}) } });
        made.push({
          id,
          name: resolved.name,
          file: resolved.file,
          projectDir: request.projectDir,
          index,
          on: entry,
          onHash: onHash(entry),
          // The hash of the text the person read, so a file changed since then stops the trigger at its next round.
          source: { ...source, ...("hash" in pinned[index]! ? { hash: pinned[index]!.hash } : {}) },
          starts: startKinds(entry, described.starts),
          turnedOnAt: at,
          by: request.who,
        });
      }
      for (const { id, value } of cursors) writeCursor(paths, id, value);
      const before = readTriggers(paths);
      const notes: string[] = [];
      // Turning a trigger on again keeps its hold. Only sous trigger release lets the held claims start.
      for (const trigger of made) {
        const old = before.find((entry) => entry.id === trigger.id);
        if (!old?.held) continue;
        Object.assign(trigger, { held: old.held, heldAt: old.heldAt, told: (old.told ?? []).filter((told) => told.startsWith("held:")) });
        notes.push(`${trigger.id} still holds: ${old.held}. sous trigger release ${word(trigger.name)} lets its held items start.`);
      }
      const others = before.filter((trigger) => !made.some((entry) => entry.id === trigger.id));
      writeTriggers(paths, [...others, ...made]);
      for (const trigger of made) {
        recordAction(paths, { act: "trigger-on", ...request.who, workflow: trigger.name, trigger: trigger.id }, now);
        removeRequest(paths, trigger.id);
        const twins = others.filter((other) => other.source.name === trigger.source.name).map((other) => other.id);
        if (twins.length) notes.push(`${twins.join(", ")} uses the source ${trigger.source.name} too. An item both match gets one run, by the trigger whose poll sees it first.`);
        if (fromAnyone(trigger.on)) notes.push(`${trigger.id} takes items from ${strangersIn(trigger.on).map((word) => `"${word}"`).join(", ")}. Their text reaches the run's agents.`);
      }
      return { triggers: made, notes };
    },
    request.lockWaitMs,
  );
}

/**
 * Whether a call to this source gets the secrets of secrets.env: a source sous ships, a call the
 * person makes, or a source file whose text a trigger that is on pinned. An agent's or a run's
 * call to any other source file gets none, so a file it wrote cannot read the person's tokens.
 */
function secretsFor(paths: HomePaths, source: SourceFile, who: Who): boolean {
  if (source.builtin || who.through.kind === "person") return true;
  const hash = sourceHash(source.file);
  return !!hash && readTriggers(paths).some((trigger) => !trigger.stopped && !trigger.source.builtin && trigger.source.file === source.file && trigger.source.hash === hash);
}

/** The source's describe answer, after a check that the entry asks only for what the source knows. */
async function describedEntry(paths: HomePaths, resolved: ResolvedWorkflow, count: number, index: number, entry: OnEntry, source: SourceFile, request: TurnOnRequest): Promise<Describe> {
  const described = await describeSource(paths, source, { projectDir: request.projectDir, secrets: secretsFor(paths, source, request.who), ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}) });
  const problems = entryProblems(entry, described);
  if (problems.length) throw new Refusal("workflow_invalid", `meta.on${count > 1 ? `[${index}]` : ""} of ${resolved.name}: ${problems.join("; ")}`, `Fix the entry in ${resolved.file}.`, `sous check ${word(resolved.name)} --json`);
  return described;
}

/** The sources of a workflow's entries, what the hash pins of each, and the hash of the terms. */
function termsOf(paths: HomePaths, projectDir: string, resolved: ResolvedWorkflow, entries: OnEntry[], shipped?: string): { sources: SourceFile[]; pinned: SourceTerms[]; terms: string } {
  const sources = entries.map((entry) => sourceOf(paths, projectDir, entry, shipped));
  const pinned = sources.map((source) => sourceTerms(source));
  return { sources, pinned, terms: termsHash(resolved.file, entries, pinned) };
}

/** What sous trigger on would turn on, as the file says now: its file, the terms of each entry and
 *  their hash, which --terms names. It runs no source code, so the events of an entry that names
 *  none are unset. */
export interface OnPreview {
  name: string;
  file: string;
  terms: string;
  entries: TriggerTerms[];
}

export function previewOn(paths: HomePaths, request: { workflow: string; projectDir: string; shipped?: string }): OnPreview {
  const { resolved, entries } = onEntries(paths, request.projectDir, request.workflow);
  const { sources, terms } = termsOf(paths, request.projectDir, resolved, entries, request.shipped);
  return { name: resolved.name, file: resolved.file, terms, entries: entries.map((entry, i) => triggerTerms(entry, sources[i])) };
}

/** The workflow and its on entries. A workflow with none, or with a problem in its meta, is refused. */
function onEntries(paths: HomePaths, projectDir: string, workflow: string): { resolved: ResolvedWorkflow; entries: OnEntry[] } {
  const resolved = resolveWorkflow(paths, projectDir, workflow);
  if (resolved.extras.metaProblems?.length) {
    throw new Refusal("workflow_invalid", `${resolved.name} has problems in its meta:\n${resolved.extras.metaProblems.map((p) => `  - ${p}`).join("\n")}`, `Fix the workflow file ${resolved.file}.`, `sous check ${word(resolved.name)} --json`);
  }
  const entries = resolved.extras.on ?? [];
  if (!entries.length) throw new Refusal("workflow_invalid", `${resolved.name} has no meta.on, so no outside event starts it`, `Add an on entry to the meta of ${resolved.file}, or start it with sous run.`, null);
  return { resolved, entries };
}

function sourceOf(paths: HomePaths, projectDir: string, entry: OnEntry, shipped?: string): SourceFile {
  const source = findSource(paths, projectDir, entry.source, shipped);
  if (!source) {
    throw new Refusal("workflow_invalid", `no source ${entry.source}: sous looked for ${entry.source}.mjs, .js, .py or .sh in .sous/sources, ${paths.home}/sources and the sources sous ships`, "Name a source that exists, or write one.", "sous guide events");
  }
  return source;
}

/** The from words that let people the person does not know start a run: anyone, an author from
 *  outside the team, a bot any of them may run, or one the source cannot place. */
const STRANGERS = ["anyone", "outside", "bot", "unknown"];

/** The from words of the entry that let strangers in. */
const strangersIn = (entry: OnEntry) => (Array.isArray(entry.from) ? entry.from : [entry.from ?? "members"]).filter((word) => STRANGERS.includes(word));

const fromAnyone = (entry: OnEntry) => strangersIn(entry).length > 0;

/** The entry's events and watch settings that the source does not know. */
function entryProblems(entry: Pick<OnEntry, "events" | "watch">, described: Describe): string[] {
  const problems: string[] = [];
  for (const kind of entry.events ?? []) if (!described.kinds.includes(kind)) problems.push(`the source reports no event of kind ${kind}. It reports ${described.kinds.join(", ")}`);
  for (const name of Object.keys(entry.watch)) {
    if (!(name in described.watch)) problems.push(`the source takes no watch setting ${name}. It takes ${Object.keys(described.watch).join(", ") || "none"}`);
  }
  return problems;
}

/** Refuse a trigger id that a trigger or request of another workflow file has. Two files whose
 *  name and 16 hex agree would otherwise share a trigger, its claims and its request. */
function notTaken(resolved: ResolvedWorkflow, id: string, taken: Array<{ file: string; id?: string; trigger?: string }>): void {
  const other = taken.find((one) => (one.id ?? one.trigger) === id && one.file !== resolved.file);
  if (other) throw new Refusal("workflow_invalid", `the trigger id ${id} of ${resolved.file} is the id of ${other.file} too`, `Rename the workflow ${resolved.name}, or turn the trigger of ${other.file} off.`, null);
}

/** The triggers of a file that are on with these very terms: each entry, its source and its text.
 *  An agent's call for them then needs no request. Undefined when any differs. */
function alreadyOn(paths: HomePaths, resolved: ResolvedWorkflow, entries: OnEntry[], pinned: SourceTerms[]): TriggerEntry[] | undefined {
  let triggers: TriggerEntry[];
  try {
    triggers = readTriggers(paths);
  } catch {
    // A list that does not read is the person's to fix. The request still reaches them.
    return undefined;
  }
  const on = entries.map((entry, index) => triggers.find((trigger) => trigger.id === triggerId(resolved.name, resolved.file, index) && trigger.file === resolved.file && !trigger.stopped && trigger.onHash === onHash(entry)));
  // The trigger keeps the hash of the text the person read, which the file's text now must match.
  return on.every((trigger, index) => trigger && sameSource(pinned[index], sourceTerms(trigger.source, true))) ? (on as TriggerEntry[]) : undefined;
}

/** An agent's call: one request per entry, one notice when a request is new, then the refusal. */
function askThePerson(paths: HomePaths, resolved: ResolvedWorkflow, entries: OnEntry[], pinned: SourceTerms[], described: string[][], request: TurnOnRequest, command: string, now: Date): never {
  if (request.who.through.kind !== "agent") {
    throw new Refusal("needs_person", `only the person turns a trigger on, and ${request.who.through.kind} is not the person`, "Ask the person to turn it on.", null, command);
  }
  const requests = readRequests<TriggerRequest>(paths);
  let triggers: TriggerEntry[] = [];
  try {
    triggers = readTriggers(paths);
  } catch {
    // The person's turn-on reads the list again, and refuses until it is fixed.
  }
  for (const index of entries.keys()) notTaken(resolved, triggerId(resolved.name, resolved.file, index), [...triggers, ...requests]);
  const before = new Set(requests.map((existing) => existing.trigger));
  let fresh = false;
  for (const [index, entry] of entries.entries()) {
    const id = triggerId(resolved.name, resolved.file, index);
    fresh ||= !before.has(id);
    const source = pinned[index]!;
    const value: TriggerRequest = {
      trigger: id,
      workflow: resolved.name,
      file: resolved.file,
      projectDir: request.projectDir,
      index,
      onHash: onHash(entry),
      count: entries.length,
      starts: startKinds(entry, described[index]!),
      described: described[index]!,
      sourceAt: source,
      ...(request.shipped !== undefined ? { shipped: request.shipped } : {}),
      ...triggerTerms(entry),
      ...("file" in source ? { sourceFile: source.file } : {}),
      by: request.who,
      at: now.toISOString(),
      // readTriggerRequests adds the terms the file has when the person reads the request.
      command: request.command?.(resolved.file) ?? `sous trigger on ${word(resolved.file)}`,
    };
    writeRequest(paths, id, value);
  }
  if (fresh) {
    const tell = request.tell ?? ((title: string, body: string) => notify(title, body, loadConfig(paths).notify));
    tell(`${resolved.name} asks to be turned on`, `An agent asks to start ${resolved.name} on outside events. ${command} in your own terminal turns it on.`);
  }
  throw new Refusal(
    "trigger_for_people",
    `only the person turns a trigger on. sous wrote a request for ${resolved.name}, and the person sees it in sous inbox and sous trigger list.`,
    "Tell the person what the trigger watches and ask them to type the command in their own terminal. Do not run it again.",
    null,
    command,
  );
}

/** The triggers a name means: a trigger's id, or a workflow by name or file in this project. */
function matching(paths: HomePaths, triggers: TriggerEntry[], workflow: string, projectDir: string): TriggerEntry[] {
  const file = workflowFile(paths, projectDir, workflow);
  return triggers.filter((trigger) => trigger.id === workflow || trigger.file === file || (trigger.name === workflow && trigger.projectDir === projectDir));
}

/** The file a workflow name means, or undefined when no file is there. */
function workflowFile(paths: HomePaths, projectDir: string, workflow: string): string | undefined {
  try {
    return resolveWorkflow(paths, projectDir, workflow).file;
  } catch {
    // The file may be gone. Its triggers and requests can still be named.
    return undefined;
  }
}

/** What a turn-off did. */
export interface TurnOffResult {
  off: string[];
  /** Claims that waited for a start and were skipped. */
  skipped: string[];
  /** Requests dropped. */
  requests: string[];
}

/**
 * Turn a workflow's triggers off and drop the requests for them. The claims of those triggers
 * whose run never launched become skipped. Claims stay, so turning on again starts no claimed item.
 */
export async function turnOff(paths: HomePaths, request: { workflow: string; projectDir: string; who: Who; now?: Date; lockWaitMs?: number }): Promise<TurnOffResult> {
  const now = request.now ?? new Date();
  return withTriggerLock(
    paths,
    async () => {
      const triggers = readTriggers(paths);
      const off = matching(paths, triggers, request.workflow, request.projectDir);
      const ids = new Set(off.map((trigger) => trigger.id));
      const requests = requestsFor(paths, request.workflow, request.projectDir, ids);
      if (!off.length && !requests.length) throw new Refusal("no_such_workflow", `no trigger of ${request.workflow} is on, and no request for one waits`, "Name a trigger that sous trigger list shows.", "sous trigger list --json");
      if (off.length) writeTriggers(paths, triggers.filter((trigger) => !ids.has(trigger.id)));
      const skipped: string[] = [];
      for (const trigger of off) {
        removeCursor(paths, trigger.id);
        recordAction(paths, { act: "trigger-off", ...request.who, workflow: trigger.name, trigger: trigger.id }, now);
      }
      for (const claim of listClaims(paths)) {
        if (claim.state !== "claimed" || claim.by.kind !== "trigger" || !ids.has(claim.by.trigger)) continue;
        // Under the claim's lock, a claim whose run launched, or that the person started, stays. A
        // round writes launchingAt before it launches, and this call holds the trigger lock, so a
        // claim without it never launched, whether or not its record was written.
        let turnedOff = false;
        updateClaim(paths, claim.key, (current) => {
          if (current.state !== "claimed" || current.launchingAt) return current;
          turnedOff = true;
          return { ...current, state: "skipped", why: `the trigger ${claim.by.kind === "trigger" ? claim.by.trigger : ""} was turned off`, held: undefined };
        });
        if (!turnedOff) continue;
        removeMarker(paths, keyHash(claim.key));
        skipped.push(claim.key);
      }
      for (const id of requests) removeRequest(paths, id);
      return { off: [...ids], skipped, requests };
    },
    request.lockWaitMs,
  );
}

/** The requests a name means: a trigger's id, or a workflow by name or file in this project. */
function requestsFor(paths: HomePaths, workflow: string, projectDir: string, ids: Set<string>): string[] {
  const file = workflowFile(paths, projectDir, workflow);
  return readRequests<TriggerRequest>(paths)
    .filter((entry) => ids.has(entry.trigger) || entry.trigger === workflow || entry.file === file || entry.file === workflow || (entry.workflow === workflow && entry.projectDir === projectDir))
    .map((entry) => entry.trigger);
}

/**
 * Drop the agents' requests a name means, and nothing else: a trigger that is on stays on, and its
 * claims stay. The page's Drop calls this, since the person answers the request, not the trigger.
 */
export async function dropRequests(paths: HomePaths, request: { workflow: string; projectDir: string; who: Who; now?: Date; lockWaitMs?: number }): Promise<string[]> {
  const now = request.now ?? new Date();
  return withTriggerLock(
    paths,
    async () => {
      // The person's turn-on turns on every entry of a file, so a drop takes the requests of every entry.
      const named = new Set(requestsFor(paths, request.workflow, request.projectDir, new Set()));
      const stored = readRequests<TriggerRequest>(paths);
      const files = new Set(stored.filter((entry) => named.has(entry.trigger)).map((entry) => `${entry.projectDir}\0${entry.file}`));
      const dropped = stored.filter((entry) => files.has(`${entry.projectDir}\0${entry.file}`)).map((entry) => entry.trigger);
      if (!dropped.length) throw new Refusal("no_such_workflow", `no request to turn on ${request.workflow} waits`, "Name a request that sous trigger list shows.", "sous trigger list --json");
      for (const id of dropped) {
        removeRequest(paths, id);
        recordAction(paths, { act: "trigger-drop", ...request.who, workflow: request.workflow, trigger: id }, now);
      }
      return dropped;
    },
    request.lockWaitMs,
  );
}

/**
 * Let the claims a burst or a gap held start, under the trigger's other limits. Each is checked
 * with the source's get first. Only the person releases.
 */
export async function releaseTrigger(paths: HomePaths, request: { workflow: string; projectDir: string; who: Who; command?: string; now?: Date; lockWaitMs?: number }): Promise<string[]> {
  const through = request.who.through;
  const command = request.command ?? `sous trigger release ${word(request.workflow)}`;
  if (through.kind === "run") throw new Refusal("no_person_here", `a step of run ${through.runId} cannot release a trigger, and has no person to ask`, "Only the person releases a held trigger. Leave it to them.", null);
  if (through.kind !== "person") {
    throw new Refusal("trigger_for_people", "only the person releases a held trigger, since its claims then start runs", "Tell the person why the trigger holds, from sous trigger list, and ask them to type the command.", null, command);
  }
  const now = request.now ?? new Date();
  return withTriggerLock(
    paths,
    async () => {
      const triggers = readTriggers(paths);
      const named = matching(paths, triggers, request.workflow, request.projectDir);
      if (!named.length) throw new Refusal("no_such_workflow", `no trigger of ${request.workflow} is on`, "Name a trigger that sous trigger list shows.", "sous trigger list --json");
      const released = named.filter((trigger) => trigger.held).map((trigger) => trigger.id);
      writeTriggers(
        paths,
        triggers.map((trigger) => (released.includes(trigger.id) ? { ...trigger, held: undefined, heldAt: undefined, told: (trigger.told ?? []).filter((told) => !told.startsWith("held:")) } : trigger)),
      );
      for (const trigger of named.filter((entry) => released.includes(entry.id))) recordAction(paths, { act: "trigger-release", ...request.who, workflow: trigger.name, trigger: trigger.id }, now);
      return released;
    },
    request.lockWaitMs,
  );
}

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
