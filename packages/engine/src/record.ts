// The record of a run (design 17.2), the content of its run.json. The engine's run functions write
// it when the run starts, and they and the worker change it under the run's lock after that.

import type { Plan, SessionSettings } from "./plan.js";

/** A run's run.json. */
export interface RunRecord {
  /** The record's format. A folder in runs/ whose run.json lacks it is a run of an older sous, which this one leaves alone. */
  format: "steps-1";
  /** The run's id, such as 20261210-101500-3f9a. */
  id: string;
  /** Where the run is. A `queued` run waits in ~/.sous/queue.json for a slot of its project or its group. */
  status: "queued" | "running" | "waiting" | "blocked" | "done" | "failed" | "stopped";
  /** When the run started, as an ISO time. */
  createdAt: string;
  /** When the run ended, as an ISO time. */
  endedAt?: string;
  /** The worker's process id. */
  pid?: number;
  /** What the lists show: the workflow's name and its first input's value, or the prompt's first line. */
  title: string;
  /** The project folder the run started from. */
  projectDir: string;
  /**
   * What a queued run that never began needs to begin: the place asked for, and the remote and
   * branch asked for with `from`. While it is set, the run has no place yet: its folder is the
   * project folder, and it has no branch, worktree or startCommit. Its begin makes the place from
   * the latest commit, or from the commit it fetches then, and removes this field.
   */
  start?: { place: "worktree" | "folder"; from?: { remote: string; branch?: string } };
  /** A group the run is in beside its project, from the start's `group`, with the cap it asked for. */
  group?: { name: string; cap: number };
  /**
   * True while a queued run waits at the front of the queue, as an answer or recovery put it. The
   * queue file is made again from the records with these runs first, so a process that died before
   * it wrote the entry does not send the run to the back. The worker's start removes it.
   */
  front?: true;
  /** The folder the run works in: its worktree, or the project folder. */
  folder: string;
  /** Whether the run works in a worktree of its own or in the project folder. */
  place: "worktree" | "folder";
  /** The run's git branch, for a run in a worktree. */
  branch?: string;
  /** The commit the run started from, in a git repository. For a run `from` a remote, the commit sous fetched. */
  startCommit?: string;
  /** For a run started `from` a remote: the remote, and the branch sous fetched. Its scripts come from startCommit. */
  from?: { remote: string; branch: string };
  /** The files attached to the run's start, in order. Each is in <run>/attached/<name>. */
  attached?: { name: string; about?: string }[];
  /** The run's tags, by key. */
  tags?: Record<string, string>;
  /** The workflow's name and file, for a run of a workflow. */
  workflow?: { name: string; file: string };
  /** The run's inputs, by name. */
  inputs: Record<string, string>;
  /** The workflow after reading. */
  plan: Plan;
  /** Set when the run was started hands-off, so a question gets no answer from the person. */
  handsOff?: true;
  /** The overseer's settings, from --overseer. */
  overseer?: SessionSettings;
  /** The file of variables for the scripts, from --env-file. */
  envFile?: string;
  /** The files git ignores that sous copies into a new worktree, from the project's config. */
  copy?: string[];
  /** The project's setup script, as a path from the project folder. */
  setup?: string;
  /** The project's teardown script, as a path from the project folder. */
  teardown?: string;
  /** The last step's message, for a run that is done. */
  result?: string;
  /** Why the run failed, stopped or is blocked. */
  reason?: string;
  /** The process groups of the scripts that run now, so a new worker or a stop ends those a dead worker left. */
  scriptPids?: number[];
  /** An entry that waits for its program's usage limit to reset. The run stays `running`. */
  limit?: { entry: string; until: string };
  /**
   * Every worktree sous made for the run, its branches and its helpers, so discard finds them. A
   * branch's or a helper's line names the frame that holds it, written before git makes the
   * worktree (decision 122). The run's own line names none. A helper that waits for the person's
   * approval holds its name with a line marked `unmade`, which discard passes over, since its folder
   * and branch were never made (decision 124).
   */
  worktrees: { folder: string; branch: string; frame?: string; unmade?: true }[];
}
