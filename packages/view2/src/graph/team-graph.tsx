import { useMemo } from "react";
import type { WorkflowView } from "../api/contract.ts";
import { FlowGraph } from "./flow-graph.tsx";
import { layoutTeam } from "./layout.ts";
import { workflowFlow, workflowLabels } from "./workflow-flow.ts";

// The graph of a workflow's team: layoutTeam places it as E's graph() does, and FlowGraph draws it.
// It has no state classes or counts, and only a click on a node selects. The run page draws its
// steps with run/graph.tsx.

export interface WorkflowGraphProps {
  workflow: WorkflowView;
  /** The member, done or person whose card is open, or null. */
  selection: string | null;
  /** A click on a node, which toggles its card, or on the empty graph, with null. */
  onSelect: (selection: string | null) => void;
}

/** E's graph of a workflow's team, with no run: no helpers, no state classes and no counts. */
export function WorkflowGraph({ workflow, selection, onSelect }: WorkflowGraphProps) {
  const { team } = workflow;
  const layout = useMemo(() => (team ? layoutTeam(team, workflowLabels(team), []) : null), [team]);
  const flow = useMemo(() => (layout ? workflowFlow(workflow, layout, selection, onSelect) : null), [workflow, layout, selection, onSelect]);
  if (!layout || !flow) return <div className="graph" />;
  return <FlowGraph layout={layout} nodes={flow.nodes} edges={flow.edges} onPaneClick={() => onSelect(null)} onFocusRoute={() => undefined} />;
}
