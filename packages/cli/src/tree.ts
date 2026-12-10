// The trees of sous status. With no run, it lists every run that no other run started, each with
// its helpers indented under it. With --tree <run>, it prints that run and its helpers at every
// depth, one line each: the list line, with what the run runs (its one member's harness, model and
// effort, or its workflow and number of members), the worktree mark, and whom a helper's question
// went to. No thread. --json gives the same runs as objects.

import type { HomePaths } from "./home.js";
import { helperTree, topRuns } from "./helpers.js";
import { helperMembers, lineOf, listLine, needsYou, oneLine, runKind, saidOf, shownStatus, starterQuestion } from "./show.js";
import { readRecord, type RunPaths, type RunRecord } from "./store.js";

/** The runs no other run started, each followed by its helpers, indented. The trees that need the person come first. */
export function listTrees(home: Pick<HomePaths, "runs">): string[] {
  const trees = topRuns(home).map((run) => treeOf(run));
  const needs = (tree: typeof trees[number]) => tree.some(({ run }) => needsYou(run));
  return [...trees.filter(needs), ...trees.filter((tree) => !needs(tree))].flat().map((one) => listLine(one.run, one.depth, "helper" in one ? one.helper.name : undefined));
}

/** The run, then its helpers and theirs, depth first, each with its record as read once here and its depth under the run. */
const treeOf = (run: RunPaths) => [{ run, record: readRecord(run)!, depth: 0 }, ...helperTree(run)];

/** What the run runs, in parentheses: its one member's harness, model and effort, or its workflow and number of members, then the worktree mark. */
function shapeOf(record: RunRecord): string {
  const members = helperMembers(record);
  const one = members.length === 1 ? members[0]! : undefined;
  const what = one ? [one.harness, one.model, one.effort].filter(Boolean).join(" ") : `${record.workflow ? `workflow ${record.workflow.name}, ` : ""}${members.length} members`;
  return `(${what}${record.place === "worktree" ? ", worktree" : ""})`;
}

/** The lines of `sous status --tree <run>`: a helper's name, what it runs, whom its question went to, then what its list line says, cut to 70 characters. */
export function treeLines(run: RunPaths): string[] {
  return treeOf(run).map(({ run: one, record, depth }) => {
    const asks = starterQuestion(one) ? ` asks ${record.parent!.member}` : "";
    return lineOf(record, depth, `${record.parent ? `${record.parent.name} ` : ""}${shapeOf(record)}${asks}: ${oneLine(saidOf(one, record), 70)}`);
  });
}

/** What `sous status --tree <run> --json` prints: one object for each line of the tree, with the fields a run has. says is uncut. */
export function treeJson(run: RunPaths): Array<Record<string, unknown>> {
  return treeOf(run).map(({ run: one, record, depth }) => {
    const { parent } = record;
    const members = helperMembers(record);
    const asks = starterQuestion(one)?.text;
    return {
      id: record.id,
      ...(parent ? { name: parent.name, starter: { run: parent.run, member: parent.member } } : {}),
      depth,
      status: shownStatus(record),
      kind: runKind(record, members),
      members,
      place: record.place,
      ...(record.branch === undefined ? {} : { branch: record.branch }),
      folder: record.folder,
      ...(parent?.why === undefined ? {} : { why: parent.why }),
      ...(asks === undefined ? {} : { asks }),
      says: saidOf(one, record),
    };
  });
}
