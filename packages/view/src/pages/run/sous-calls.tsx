// What the protocol recorded of a step call: the recoveries it took, and the calls its agent made
// to sous's tools, in the step's panel, in the order they came. Each call shows its tool, whether
// sous took it or the code it refused it with, whom a say named, its arguments and sous's reply.
// A call of the session the person stepped into, or of a subagent of the agent's program, says so.
// Arguments, replies and labels are words an agent wrote, so each hidden character shows as its
// code.
import type { SousCall, StepRecoveries, Subagent } from "../../api/contract.ts";
import { visible, visibleLines } from "../../visible.ts";
import { subagentName } from "./subagents.tsx";

/** How many recoveries a step took: its refused stops, status questions and refused calls. */
export const recoveryTotal = (took: StepRecoveries | undefined): number => (took ? took.refusedStops + took.statusQuestions + took.refusedCalls : 0);

/** The list of a step call's sous calls. `subagents` names the subagents that made some. */
export function SousCalls({ calls, subagents }: { calls: readonly SousCall[]; subagents?: readonly Subagent[] }) {
  return (
    <ol aria-label="Sous calls" className="m-0 flex list-none flex-col gap-3 p-0 text-xs">
      {calls.map((call, i) => (
        <li key={i} className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-mono">{visible(call.tool)}</span>
            <span className="text-muted">{call.accepted ? "Accepted" : call.code ? `Refused, ${visible(call.code)}` : "Refused"}</span>
            {call.to !== undefined && <span className="text-muted">To {call.to === "all" ? "all" : call.to.map(visible).join(", ")}</span>}
            {call.joined && <span className="text-muted">From your joined session</span>}
            {call.subagent !== undefined && <span className="text-muted">From subagent {visible(subagentName(call.subagent, subagents))}</span>}
          </div>
          {call.args !== undefined && <code className="mt-1 block font-mono [overflow-wrap:anywhere]">{visible(JSON.stringify(call.args))}</code>}
          <p className="mt-1 whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{visibleLines(call.text)}</p>
        </li>
      ))}
    </ol>
  );
}
