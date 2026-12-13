// The checks of design 3.6 on the steps of one workflow as a graph: ids used twice, exits of the
// same name, a `to`, an `on_fail` or an `inputs` reference that names no step, a reference to a
// file its step does not declare, a step no exit reaches, and a workflow where no path reaches
// done. It reads no file: resolve.ts gives it the steps and what each declares.

import { joined } from "./errors.js";
import type { Exit } from "./plan.js";

/** A step of the graph. */
export interface Node {
  id: string;
  /** "Step a", to start a sentence. */
  title: string;
  /** "step a", inside a sentence. */
  label: string;
  exits: Exit[];
  onFail?: string;
  /** The files the step declares, by the names a reference to it gives, or undefined when they are not known, such as those of a nested workflow sous could not read. */
  declares?: string[];
}

/** An artifact reference of a step, of a branch or of the workflow's results, which names a step of this workflow. */
export interface Reference {
  /** The step or branch that lists it: "step a", or "branch x of step r". */
  label: string;
  /** <step>/<name>, as written. */
  ref: string;
  /** What starts a problem of it, when not "`inputs` of <label> names <ref>", such as "`results` names <ref> for pr_url". */
  names?: string;
}

/** The problems of the graph of `nodes`, in the order of design 3.6. The first node is where the workflow starts. */
export function graphProblems(nodes: Node[], references: Reference[]): string[] {
  const problems: string[] = [];
  const ids = [...new Set(nodes.map((node) => node.id))];
  for (const id of ids) if (nodes.filter((node) => node.id === id).length > 1) problems.push(`Two steps have the id ${id}. Give each step an id of its own.`);
  for (const node of nodes) {
    const names = node.exits.map((exit) => exit.name);
    for (const name of new Set(names.filter((name, index) => names.indexOf(name) !== index))) problems.push(`${node.title} has two exits named ${name}. Give each exit its own \`name\`.`);
  }
  const steps = `The steps are ${joined(ids)}, and done ends the workflow.`;
  const known = (to: string) => to === "done" || ids.includes(to);
  for (const node of nodes) {
    for (const exit of node.exits) if (!known(exit.to)) problems.push(`\`to\` of ${node.label} names ${exit.to}, which is no step. ${steps}`);
    if (node.onFail !== undefined && !known(node.onFail)) problems.push(`\`on_fail\` of ${node.label} names ${node.onFail}, which is no step. ${steps}`);
  }
  for (const { label, ref, names } of references) {
    const start = names ?? `\`inputs\` of ${label} names ${ref}`;
    const slash = ref.indexOf("/");
    const step = ref.slice(0, slash);
    const name = ref.slice(slash + 1);
    const node = nodes.find((one) => one.id === step);
    if (node === undefined) problems.push(`${start}, and the workflow has no step ${step}.`);
    else if (node.declares !== undefined && !node.declares.includes(name)) {
      const declared = node.declares.length ? joined(node.declares) : "none";
      problems.push(`${start}, and step ${step} declares no output ${name}. It declares ${declared}.`);
    }
  }
  if (nodes.length === 0) return problems;
  // The exits of the steps of each id, merged, so an id used twice does not also hide a step.
  const next = new Map<string, string[]>();
  for (const node of nodes) next.set(node.id, [...(next.get(node.id) ?? []), ...node.exits.map((exit) => exit.to), ...(node.onFail !== undefined ? [node.onFail] : [])]);
  const reached = new Set<string>([nodes[0]!.id]);
  const queue = [nodes[0]!.id];
  while (queue.length) {
    for (const to of next.get(queue.shift()!) ?? []) {
      // A target that is no step already has its problem above, so it counts as reaching done
      // rather than naming the same mistake twice.
      const step = to === "done" || next.has(to) ? to : "done";
      if (reached.has(step)) continue;
      reached.add(step);
      if (step !== "done") queue.push(step);
    }
  }
  for (const id of ids) if (!reached.has(id)) problems.push(`No exit reaches step ${id}, so it never runs.`);
  if (!reached.has("done")) problems.push("No path from the first step reaches done, so the workflow never ends.");
  return problems;
}
