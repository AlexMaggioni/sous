// Reads a workflow's text as `sous check` and the graph do, for the tests of the text readers.

import { testHome } from "../../src/testing.js";
import { checkWorkflow } from "../../src/workflows/check.js";
import { innerFlows, type FlowNode, type FlowStep } from "../../src/workflows/flow.js";

const NO_INPUTS = "declares no inputs, so it takes any";

/** The problems and notes `sous check` gives the saved workflow `name` whose text is the given
 *  lines, without the note that it declares no inputs. */
export function checkLines(name: string, lines: string[]): { problems: string[]; notes: string[] } {
  const { paths, projectDir } = testHome({ [name]: lines.join("\n") });
  const result = checkWorkflow(paths, projectDir, name);
  return { problems: result.problems, notes: result.notes.filter((note) => note !== NO_INPUTS) };
}

/** Every step of a flow, nested ones too, in order. */
export function flowSteps(nodes: FlowNode[]): FlowStep[] {
  return nodes.flatMap((node) => [...(node.t === "step" ? [node] : []), ...innerFlows(node).flatMap(flowSteps)]);
}
