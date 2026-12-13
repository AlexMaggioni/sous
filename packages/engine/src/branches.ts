// The branches of a parallel step (design 8.2). Entering a parallel step adds one branch per branch
// of the step, each waiting for its worktree. The worker makes each worktree outside the run's lock,
// from the last commit of the parent's folder, with a note when that folder has changes that are not
// committed. The project's setup then runs there (script-runs.ts), or the branch's frame starts at
// once. A branch frame's path is the parallel step's entry and the branch's id, such as
// review.1/tests. Once every branch's frame has ended, the parallel step's entry hands off by the
// step's exit, with a message that lists each branch, and the artifacts each one ended with (7.3).

import { artifactNames } from "./artifacts.js";
import { recordEndedWith, writeMessage } from "./entries.js";
import type { Emit } from "./events.js";
import { makeWorktree } from "./helpers.js";
import type { Ctx } from "./machine.js";
import { hasChanges } from "./place.js";
import type { ParallelStep } from "./plan.js";
import { emptyFrame, entryAt, entryPart, folderOf, frameOf, inFrame, runnerOf, stepAt, type RunState } from "./state.js";
import { branchesMessage, uncommitted } from "./words.js";

/** The frame paths of the branches of a parallel step's entry, in the plan's order. */
const branchFrames = (step: ParallelStep, entry: string): string[] => step.branches.map((branch) => inFrame(entry, branch.id));

/** Adds the branches of a parallel step's new entry, each waiting for its worktree. Called under the run's lock. */
export function addBranches(state: RunState, step: ParallelStep, entry: string): void {
  for (const path of branchFrames(step, entry)) (state.branches ??= {})[path] = { waits: "worktree" };
}

/** The frame paths of the branches whose worktree waits for the project's setup. */
export const branchSetups = (state: RunState): string[] => Object.entries(state.branches ?? {}).flatMap(([path, branch]) => (branch.waits === "setup" ? [path] : []));

/** Starts the frame of the branch `path`, once its worktree is made and the setup passed there. Called under the run's lock. */
export function beginBranch(state: RunState, path: string): void {
  const branch = state.branches?.[path];
  if (!branch) return;
  delete branch.waits;
  state.frames[path] ??= emptyFrame();
}

/**
 * Makes the worktree of each branch that waits for one, outside the run's lock, then starts the
 * branch, or makes it wait for the project's setup there. The first worktree of a parallel step's
 * entry adds a note when the parent's folder has changes that are not committed, since the branch
 * starts from its last commit. A worktree that cannot be made fails the run. Gives true when a
 * branch waited for one.
 */
export function placeBranches(ctx: Ctx): boolean {
  const waiting = Object.entries(ctx.state.branches ?? {}).flatMap(([path, branch]) => (branch.waits === "worktree" ? [path] : []));
  for (const path of waiting) {
    const entry = runnerOf(path);
    const from = folderOf(ctx.record.folder, ctx.state, entry);
    const first = !Object.entries(ctx.state.branches ?? {}).some(([other, branch]) => runnerOf(other) === entry && branch.worktree);
    // The files the project's copy lists are copied in, so they are no change to leave behind (decision 123).
    const changed = first && hasChanges(from, ctx.record.copy ?? []);
    let worktree: { folder: string; branch: string };
    try {
      worktree = makeWorktree(ctx, path, `the branch ${entryPart(path).step} of ${entry}`);
    } catch (error) {
      ctx.failure ??= error instanceof Error ? error.message : String(error);
      return true;
    }
    ctx.update((state, emit) => {
      const branch = state.branches?.[path];
      if (branch?.waits !== "worktree") return;
      // Only a branch that goes on starts without the changes.
      if (changed) emit({ kind: "note", frame: frameOf(entry), text: uncommitted(from, entry) });
      branch.worktree = worktree;
      if (ctx.record.setup !== undefined) branch.waits = "setup";
      else beginBranch(state, path);
    });
  }
  return waiting.length > 0;
}

/**
 * Hands off the parallel step's entry that runs the branch frame `path`, once that frame and every
 * other branch's have ended: by the step's exit, with a message that lists each branch (8.2), and
 * the artifacts each branch's frame ended with, as <branch>/<file> (7.3). Called under the run's lock.
 */
export function branchEnded(ctx: Ctx, state: RunState, emit: Emit, path: string): void {
  const entry = runnerOf(path);
  const step = stepAt(ctx.plan, entry);
  const runner = entryAt(state, entry);
  if (step?.kind !== "parallel" || !runner) return;
  const frames = branchFrames(step, entry);
  const ends = frames.map((frame) => state.frames[frame]?.ended);
  if (ends.some((end) => !end)) return;
  recordEndedWith(ctx.run, entry, ends.map((end) => end!.entry));
  const message = branchesMessage(step.branches.map((branch, i) => ({ id: branch.id, ...state.branches![frames[i]!]!.worktree!, message: ends[i]!.message })));
  writeMessage(ctx.run, entry, message);
  const exit = step.exits[0]!;
  runner.handed = { exit: exit.name, to: exit.to, message };
  emit({ kind: "handoff", frame: frameOf(entry), entry, exit: exit.name, to: exit.to, message, artifacts: artifactNames(ctx.run, entry) });
}
