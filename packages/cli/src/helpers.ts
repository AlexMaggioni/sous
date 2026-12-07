// Helpers: the runs a member starts with the tool start(name, prompt), for a side task. A helper is
// a run of its own, with its own worker, and its record names its parent: the run and the member
// that started it, and its name there.
//
// - name is a saved workflow (.sous/workflows/<name>.md, then the home's), else an agent file, else
//   a plain session of that name. A workflow's brief comes first and the prompt after it. Otherwise
//   the helper is one member, named after its agent, that hands to done with the prompt as brief.
// - A helper works in its starter's folder, unless its workflow says `place: worktree`: then in a
//   new worktree branched from the HEAD of that folder.
// - A helper keeps its starter's run's hands-off, overseer and --env-file.
// - A helper whose team has no top `sous:` line takes its starter member's line as its top line:
//   the member's own line, else its run's top line. A starter with no line gives none. A line on a
//   member of the helper's workflow stays and wins over the top line.
// - Its name in the starter's run is the name it was started with, or with -2, -3 and on when a
//   member or another helper has that name.
// - The starter's loop delivers a helper's done or failed ending as a message from the helper to
//   the member that started it. A helper counts as pending until then, also while it waits for the
//   person, was stopped or was interrupted, and the starter's run keeps running meanwhile.

import { dirname } from "node:path";
import type { StartArgs } from "./endpoint.js";
import type { HomePaths } from "./home.js";
import { launchRun, loadWorkflow, stopRun } from "./runs.js";
import { appendMessage, listRuns, locked, newRunId, readRecord, runPaths, updateRecord, type Helper, type RunPaths, type RunRecord } from "./store.js";
import { replies, type Reply } from "./words.js";
import { DONE, PERSON, type Team } from "./workflow.js";

/** A helper's name: letters, digits, dashes and underscores, so it is also a file name. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** The paths of a helper's run, which is next to its starter's. */
const helperRun = (run: RunPaths, id: string): RunPaths => runPaths({ runs: dirname(run.dir) }, id);

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a helper runs: the team, the brief and the place its name stands for. */
function shapeOf(home: HomePaths, name: string, prompt: string, projectDir: string) {
  const loaded = loadWorkflow(name, {}, projectDir, home.workflows);
  if (loaded) {
    if (loaded.problems.length || !loaded.workflow) throw new Error(`${loaded.file}: ${loaded.problems.join(" ")}`);
    const { workflow } = loaded;
    const place = workflow.placeSaid && workflow.place === "worktree" ? ("worktree" as const) : ("folder" as const);
    return { team: workflow.team, brief: [loaded.brief.trim(), prompt].filter(Boolean).join("\n\n"), inputs: loaded.inputs, place, copy: workflow.copy, workflow: { name: workflow.name, file: loaded.file } };
  }
  const team: Team = { start: name, members: { [name]: { agent: name, fresh: false, to: { [DONE]: {} }, next: DONE } } };
  return { team, brief: prompt, inputs: {}, place: "folder" as const, copy: [] as string[] };
}

/**
 * Starts a helper for `member` of the run, working from `folder`, and answers the start call. The
 * helper is listed in the run's record before its own run exists, so a stop of the run that comes
 * meanwhile finds it.
 */
export function startHelper(home: HomePaths, run: RunPaths, member: string, folder: string, args: StartArgs): Reply {
  const asked = typeof args.name === "string" ? args.name.trim() : "";
  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  if (!NAME.test(asked) || !prompt) return replies.startArgs();
  if (asked === PERSON || asked === DONE) return replies.startReserved(asked);
  const parent = readRecord(run)!;
  let shape: ReturnType<typeof shapeOf>;
  try {
    shape = shapeOf(home, asked, prompt, parent.projectDir);
  } catch (error) {
    return replies.startFailed(asked, reasonOf(error));
  }
  const line = parent.team.members[member]?.sous ?? parent.team.sous;
  if (shape.team.sous === undefined && line !== undefined) shape = { ...shape, team: { ...shape.team, sous: line } };
  const entry = locked(run, () => {
    const record = readRecord(run)!;
    // A run that no longer runs starts no helper, so a stop can read its helpers as final.
    if (record.status !== "running") return undefined;
    const helpers = record.helpers ?? [];
    const taken = new Set([...Object.keys(record.team.members), ...helpers.map((helper) => helper.name), PERSON, DONE]);
    let name = asked;
    for (let n = 2; taken.has(name); n++) name = `${asked}-${n}`;
    let id = newRunId();
    while (readRecord(helperRun(run, id)) || helpers.some((helper) => helper.id === id)) id = newRunId();
    const made: Helper = { id, name, member };
    updateRecord(run, (r) => (r.helpers ??= []).push(made));
    return made;
  });
  if (!entry) return replies.startNoTurn();
  const overseer = parent.overseer ? (parent.team.members[parent.overseer]?.agent ?? parent.overseer) : undefined;
  try {
    launchRun({
      ...shape,
      home,
      projectDir: parent.projectDir,
      from: folder,
      id: entry.id,
      parent: { run: run.id, member, name: entry.name },
      ...(parent.handsOff ? { handsOff: true } : {}),
      ...(overseer !== undefined ? { overseer } : {}),
      ...(parent.envFile !== undefined ? { envFile: parent.envFile } : {}),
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
  return replies.started(entry.name);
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
