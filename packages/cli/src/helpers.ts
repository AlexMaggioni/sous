// Helpers: the runs a member starts with the tool start, for a side task. A helper is a run of its
// own, with its own worker, and its record names its parent: the run and the member that started
// it, and its name there.
//
// - name is a saved workflow (.sous/workflows/<name>.md, then the home's), else an agent file, else
//   a plain session of that name. A name that ends in .md is the path of a workflow file, from the
//   member's folder. A workflow's brief comes first and the prompt after it, and the prompt may be
//   left out. Otherwise the helper is one member, named after its agent, that hands to done with
//   the prompt as brief.
// - inputs are a workflow's inputs, checked as sous run checks them. A plain session or an agent
//   takes none. An input given as null counts as left out, and so do a null set, place and why.
// - set holds settings, each [<member>.]<key>=<value>, which settings.ts reads and checks at the
//   call, against what the programs offer, before the helper is listed, so a refusal leaves nothing.
// - A helper works in its starter's folder, unless its workflow says `place: worktree`: then in a
//   new worktree branched from the HEAD of that folder. place on start wins over the workflow's
//   line, and place: worktree needs the folder to be in a git repository with a commit.
// - why is the starter's one line on why this helper. The helper's record keeps it in its parent.
// - A helper keeps its starter's run's hands-off and --env-file, and gets no overseer.
// - A helper whose team has no top `sous:` line takes its starter member's line as its top line:
//   the member's own line, else its run's top line. A starter with no line gives none. A line on a
//   member of the helper's workflow stays and wins over the top line.
// - Its name in the starter's run is the name it was started with, or for a file the workflow's
//   name, with -2, -3 and on when a member or another helper has that name. A file whose workflow's
//   name breaks the rule of NAME does not start.
// - The starter's loop delivers a helper's done or failed ending as a message from the helper to
//   the member that started it. A helper counts as pending until then, also while it waits for the
//   person, was stopped or was interrupted, and the starter's run keeps running meanwhile.
// - A helper's question to the person goes to the member that started it, unless its route needs
//   approval. The starter's loop sends each one on, once, as a message from the helper whose by
//   names the helper's run and the member that asks. The question stays open in the helper's
//   thread, so the person may answer it first, and then it is not sent on.

import { basename, dirname, resolve } from "node:path";
import { resolveTeam } from "./agents.js";
import { START_INPUTS, type StartArgs } from "./endpoint.js";
import { Usage } from "./errors.js";
import type { HomePaths } from "./home.js";
import { hasCommit } from "./place.js";
import { launchRun, loadWorkflow, stopRun, type Launch } from "./runs.js";
import { applySettings, checkedSettings, type Asked, type Offers, type Setting } from "./settings.js";
import { personQuestions } from "./show.js";
import {
  appendMessage,
  appendRefused,
  listRuns,
  locked,
  newRunId,
  readMessages,
  readRecord,
  runPaths,
  updateRecord,
  type Helper,
  type Message,
  type RunPaths,
  type RunRecord,
} from "./store.js";
import { FILE_NAME, helperPlace, helperShape, replies, type Reply } from "./words.js";
import { DONE, isInputs, isPlace, PERSON, workflowNames, type Team } from "./workflow.js";

/** A helper's name: letters, digits, dashes and underscores, so it is also a file name. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** The paths of a helper's run, which is next to its starter's. */
const helperRun = (run: RunPaths, id: string): RunPaths => runPaths({ runs: dirname(run.dir) }, id);

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a helper runs: its name before numbering, the team, the brief and the place. */
type Shape = Pick<Launch, "team" | "brief" | "inputs" | "place" | "copy" | "workflow"> & { name: string };

/**
 * What a helper runs, or the refusal. `path` is the workflow file's absolute path when the name
 * ends in .md. Inputs go to a workflow only: a plain session or an agent refuses them.
 */
function shapeOf(home: HomePaths, asked: string, path: string | undefined, inputs: Record<string, string>, prompt: string, projectDir: string): Shape | Reply {
  const loaded = loadWorkflow(path ?? asked, inputs, projectDir, home.workflows);
  if (!loaded) {
    if (path !== undefined) return replies.startNoFile(path);
    if (Object.keys(inputs).length) return replies.startNoWorkflow(asked, workflowNames(projectDir, home.workflows));
    if (!prompt) return replies.startArgs();
    const team: Team = { start: asked, members: { [asked]: { agent: asked, fresh: false, to: { [DONE]: {} }, next: DONE } } };
    return { name: asked, team, brief: prompt, inputs: {}, place: "folder", copy: [] };
  }
  const name = path === undefined ? asked : loaded.name;
  // The name's problem comes first, so the closing line of startProblems follows the inputs' problems.
  const problems = [...(NAME.test(name) ? [] : [FILE_NAME]), ...loaded.problems];
  if (problems.length || !loaded.workflow) return replies.startProblems(name, loaded.file, problems, loaded.missing.length);
  const { workflow } = loaded;
  return {
    name,
    team: workflow.team,
    brief: [loaded.brief.trim(), prompt].filter(Boolean).join("\n\n"),
    inputs: loaded.inputs,
    place: workflow.placeSaid && workflow.place === "worktree" ? "worktree" : "folder",
    copy: workflow.copy,
    workflow: { name: workflow.name, file: loaded.file },
  };
}

const isReply = (shape: Shape | Reply): shape is Reply => "accepted" in shape;

/** What a start call needs from the worker besides the run. */
interface StartContext {
  /** What the programs the settings ask offer. */
  offers(asked: Asked): Promise<Offers>;
  /** The refusal when the member's turn no longer runs or has handed off, else undefined. */
  refused(): Reply | undefined;
}

/** The settings a starter gave, read against the helper's team and what the programs offer, or the refusal. */
async function settingsOf(sets: string[], what: Omit<Shape, "name">, projectDir: string, context: StartContext): Promise<Setting[] | Reply> {
  const { agents, problems } = resolveTeam(what.team, projectDir);
  if (problems.length && what.workflow) return replies.startProblems(what.workflow.name, what.workflow.file, problems, 0);
  try {
    return await checkedSettings(sets, what.team, agents, { by: "start" }, (asked) => context.offers(asked));
  } catch (error) {
    if (error instanceof Usage) return replies.startSetting(error.message);
    throw error;
  }
}

/**
 * Starts a helper for `member` of the run, working from `folder`, and answers the start call. The
 * helper is listed in the run's record before its own run exists, so a stop of the run that comes
 * meanwhile finds it.
 */
export async function startHelper(home: HomePaths, run: RunPaths, member: string, folder: string, args: StartArgs, context: StartContext): Promise<Reply> {
  const unknown = Object.keys(args).find((key) => !START_INPUTS.includes(key));
  if (unknown !== undefined) return replies.startUnknown(unknown);
  const asked = typeof args.name === "string" ? args.name.trim() : "";
  const path = asked.endsWith(".md") ? resolve(folder, asked) : undefined;
  const given = args.prompt ?? "";
  if ((path === undefined && !NAME.test(asked)) || typeof given !== "string") return replies.startArgs();
  const prompt = given.trim();
  if (asked === PERSON || asked === DONE) return replies.startReserved(asked);
  const inputs = args.inputs ?? {};
  if (!isInputs(inputs)) return replies.startInputs();
  const sets = args.set ?? [];
  if (!Array.isArray(sets) || !sets.every((set) => typeof set === "string")) return replies.startSet();
  const place = args.place ?? undefined;
  if (place !== undefined && !isPlace(place)) return replies.startPlace();
  const why = args.why ?? undefined;
  if (why !== undefined && (typeof why !== "string" || /[\r\n]/.test(why.trim()))) return replies.startWhy();
  if (place === "worktree" && !hasCommit(folder)) return replies.startNoCommit(folder);
  const parent = readRecord(run)!;
  const named = path === undefined ? asked : basename(path, ".md");
  let shape: Shape | Reply;
  let read: Setting[] | Reply = [];
  try {
    shape = shapeOf(home, asked, path, inputs, prompt, parent.projectDir);
    if (!isReply(shape)) {
      if (place !== undefined) shape.place = place;
      read = await settingsOf(sets, shape, parent.projectDir, context);
    }
  } catch (error) {
    return replies.startFailed(named, reasonOf(error));
  }
  if (isReply(shape)) return shape;
  if (!Array.isArray(read)) return read;
  const settings = read;
  const late = context.refused();
  if (late) return late;
  const { name: wanted, ...what } = shape;
  const members = Object.keys(what.team.members);
  const line = parent.team.members[member]?.sous ?? parent.team.sous;
  if (what.team.sous === undefined && line !== undefined) what.team = { ...what.team, sous: line };
  const entry = locked(run, () => {
    const record = readRecord(run)!;
    // A run that no longer runs starts no helper, so a stop can read its helpers as final.
    if (record.status !== "running") return undefined;
    const helpers = record.helpers ?? [];
    const taken = new Set([...Object.keys(record.team.members), ...helpers.map((helper) => helper.name), PERSON, DONE]);
    let name = wanted;
    for (let n = 2; taken.has(name); n++) name = `${wanted}-${n}`;
    let id = newRunId();
    while (readRecord(helperRun(run, id)) || helpers.some((helper) => helper.id === id)) id = newRunId();
    const made: Helper = { id, name, member };
    updateRecord(run, (r) => (r.helpers ??= []).push(made));
    return made;
  });
  if (!entry) return replies.startNoTurn();
  try {
    launchRun({
      ...what,
      home,
      projectDir: parent.projectDir,
      from: folder,
      id: entry.id,
      parent: { run: run.id, member, name: entry.name, ...(why?.trim() ? { why: why.trim() } : {}) },
      ...(parent.handsOff ? { handsOff: true } : {}),
      ...(parent.envFile !== undefined ? { envFile: parent.envFile } : {}),
      settle: (team, agents) => applySettings(team, agents, settings),
    });
  } catch (error) {
    // A helper whose worker could not start has a failed run, which the reply reports, so its
    // ending is not delivered again. One that has no run is no helper.
    const child = failUnstarted(helperRun(run, entry.id), reasonOf(error));
    updateRecord(run, (r) => {
      if (child) r.helpers!.find((helper) => helper.id === entry.id)!.delivered = child.endedAt;
      else r.helpers = r.helpers!.filter((helper) => helper.id !== entry.id);
    });
    return replies.startFailed(entry.name, reasonOf(error));
  }
  const child = readRecord(helperRun(run, entry.id))!;
  return replies.started(entry.name, entry.id, helperShape(child, asked, members), helperPlace(child));
}

/**
 * The helper's run after its launch threw, or undefined when it has none. A run the launch made
 * before it broke off has no worker and never gets one, so it is marked failed with the reason.
 */
function failUnstarted(child: RunPaths, reason: string): RunRecord | undefined {
  if (!readRecord(child)) return undefined;
  return locked(child, () => {
    const record = readRecord(child)!;
    if (record.status !== "running" || record.pid !== undefined) return record;
    return updateRecord(child, (r) => Object.assign(r, { status: "failed", endedAt: new Date().toISOString(), reason }));
  });
}

/** True when the helper's ending went to its starter, or has to: it ended done or failed. */
const ended = (child: RunRecord) => child.status === "done" || child.status === "failed";

/** The members of the run with a helper whose ending they have not got yet. A helper whose run is gone counts for none. */
export function pendingHelpers(run: RunPaths): Set<string> {
  const pending = new Set<string>();
  for (const helper of readRecord(run)!.helpers ?? []) {
    const child = readRecord(helperRun(run, helper.id));
    if (child && !(ended(child) && helper.delivered === child.endedAt)) pending.add(helper.member);
  }
  return pending;
}

/**
 * Sends each helper's new done or failed ending to the member that started it, as a message from
 * the helper. Gives true when it sent one.
 */
export function deliverHelpers(run: RunPaths): boolean {
  let sent = false;
  for (const helper of readRecord(run)!.helpers ?? []) {
    const child = readRecord(helperRun(run, helper.id));
    if (!child || !ended(child) || helper.delivered === child.endedAt) continue;
    locked(run, () => {
      const now = readRecord(run)!.helpers!.find((h) => h.id === helper.id)!;
      if (now.delivered === child.endedAt) return;
      const text = child.status === "done" ? (child.result ?? "") : `The helper ${helper.name} failed: ${child.reason ?? "it gave no reason."}`;
      appendMessage(run, helper.name, helper.member, text);
      updateRecord(run, (r) => (r.helpers!.find((h) => h.id === helper.id)!.delivered = child.endedAt));
    });
    sent = true;
  }
  return sent;
}

/**
 * Sends each helper's new question to the person on to the member that started the helper, as a
 * message from the helper with `by` naming the helper's run and the member that asks, and sets the
 * helper's `asked` to its seq in the same locked change. An approval stays with the person, and a
 * question the person answered first is read, so it never goes. A hands-off starter's run also
 * gets a nobody line, so its result carries the notes. Gives true when it sent one.
 */
export function forwardQuestions(run: RunPaths): boolean {
  let sent = false;
  for (const helper of readRecord(run)!.helpers ?? []) {
    const child = helperRun(run, helper.id);
    const after = (asked: number | undefined) => readMessages(child).filter((m) => m.to === PERSON && !m.read && !m.approval && m.seq > (asked ?? 0));
    if (after(helper.asked).length === 0) continue;
    locked(run, () => {
      const record = readRecord(run)!;
      // Read again under the lock: another pass may have sent them, or the person answered first.
      for (const question of after(record.helpers!.find((h) => h.id === helper.id)!.asked)) {
        appendMessage(run, helper.name, helper.member, question.text, { by: { run: helper.id, member: question.from } });
        if (record.handsOff) appendRefused(run, helper.name, question.text, helper.member);
        updateRecord(run, (r) => (r.helpers!.find((h) => h.id === helper.id)!.asked = question.seq));
        sent = true;
      }
    });
  }
  return sent;
}

/**
 * The question in the run's tree that waits for the person while the run still runs, and the
 * helper it is in: the run's own last question while a helper is pending, else the last approval
 * of the first helper that waits for one, depth first. With no helper pending, the run's own
 * question waits as it did before helpers, until the run waits. A helper's other questions go to
 * its starter, so none of them counts.
 */
export function treeQuestion(run: RunPaths): { question: Message; helper?: string } | undefined {
  const own = personQuestions(run).at(-1);
  if (own && pendingHelpers(run).size > 0) return { question: own };
  for (const { run: child } of helperTree(run)) {
    const question = personQuestions(child).at(-1);
    if (question) return { question, helper: child.id };
  }
  return undefined;
}

/** The run's own helpers, in the order they started, each with its run. Helpers whose run is gone are left out. */
export function helpersOf(run: RunPaths): Array<{ run: RunPaths; helper: Helper }> {
  return (readRecord(run)?.helpers ?? []).flatMap((helper) => {
    const child = helperRun(run, helper.id);
    return readRecord(child) ? [{ run: child, helper }] : [];
  });
}

/** The run's helpers, each with its own helpers after it, depth first, with their depth under the run. Helpers whose run is gone are left out. */
export function helperTree(run: RunPaths, depth = 1): Array<{ run: RunPaths; helper: Helper; depth: number }> {
  return helpersOf(run).flatMap(({ run: child, helper }) => [{ run: child, helper, depth }, ...helperTree(child, depth + 1)]);
}

/** The runs no other run started, newest first. A helper whose starter is gone is one of them. */
export function topRuns(home: Pick<HomePaths, "runs">): RunPaths[] {
  return listRuns(home)
    .map((id) => runPaths(home, id))
    .filter((run) => {
      const parent = readRecord(run)?.parent;
      return parent === undefined || !readRecord(runPaths(home, parent.run));
    });
}

/** Stops the run, then each of its helpers, so none of them goes on without the others. */
export async function stopTree(run: RunPaths): Promise<void> {
  await stopRun(run);
  await stopHelpers(run);
}

/**
 * Stops the run's helpers and theirs, as when the run ended and nobody waits for them any more. It
 * reads a run's helpers only once that run no longer runs, since a run that is not running starts
 * no helper, so a helper started while the stop goes on is in the list it reads.
 */
export async function stopHelpers(run: RunPaths): Promise<void> {
  for (const helper of readRecord(run)?.helpers ?? []) {
    const child = helperRun(run, helper.id);
    if (readRecord(child)) await stopTree(child);
  }
}
