// What the tests of the queue read: the ids in ~/.sous/queue.json in order, a run's status events,
// a workflow file of one script step that waits for a file, and the worktrees of the project.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readEvents } from "../../src/events.js";
import { git, type World } from "./world.js";

/** One entry of queue.json, as the tests write it by hand. */
export interface QueueEntry {
  id: string;
  groups: { name: string; cap: number }[];
  at: string;
}

/** The file of the queue. */
export const queueFile = (w: World): string => join(w.home.home, "queue.json");

/** The entries of queue.json in order, or none when there is no file. */
export const queueEntries = (w: World): QueueEntry[] => (existsSync(queueFile(w)) ? (JSON.parse(readFileSync(queueFile(w), "utf8")) as QueueEntry[]) : []);

/** The ids of queue.json in order. */
export const queueIds = (w: World): string[] => queueEntries(w).map((entry) => entry.id);

/** Writes queue.json by hand, as another process could. */
export const writeQueue = (w: World, entries: QueueEntry[]): void => writeFileSync(queueFile(w), JSON.stringify(entries));

/** The statuses of run `id`'s status events of the run's own frame, in order. */
export const statuses = (w: World, id: string): string[] => readEvents(w.run(id)).flatMap((event) => (event.kind === "status" && event.frame === "" ? [event.status] : []));

/** The reason of run `id`'s last status event with this status. */
export const reasonOf = (w: World, id: string, status: string): string | undefined =>
  readEvents(w.run(id))
    .filter((event) => event.kind === "status" && event.frame === "" && event.status === status)
    .map((event) => (event as { reason?: string }).reason)
    .at(-1);

/** The text of a workflow of one script step `work` that waits until the world's file `name` exists. */
export const holding = (w: World, name: string): string => `steps:\n  - id: work\n    run: while [ ! -f '${join(w.dir, name)}' ]; do sleep 0.1; done\n`;

/** The folders of the project's worktrees, the project's own first. */
export const worktreesOf = (w: World): string[] =>
  git(w.projectDir, "worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));

/** The branches of the project's repository under sous/. */
export const sousBranches = (w: World): string[] => git(w.projectDir, "branch", "--list", "sous/*", "--format=%(refname:short)").split("\n").filter(Boolean);

/** The group every run of the project is in. */
export const projectGroup = (w: World): string => `project:${w.projectDir}`;
