// The subagents the agent's program started by itself in a step call, in the step's panel, in the
// order they started. Each shows how it ended, its type, its id and what it was asked. One with no
// end shows as running while its call runs. Once the call has ended, it says no end was seen,
// since its program may have closed before it ended. A subagent goes by its type and its id, such
// as "Explore task-1", here, on its activity and on the sous calls it made. Its type and what it was asked are words an agent
// wrote, so each hidden character shows as its code.
import type { Subagent } from "../../api/contract.ts";
import { StatusIcon, type Status } from "../../ui/status-icon.tsx";
import { visible, visibleLines } from "../../visible.ts";

const ENDED: Record<NonNullable<Subagent["ended"]>, Status> = { completed: "done", failed: "failed", stopped: "stopped" };

/** The name a subagent goes by: its type and its id, or its id alone when the program gave no type. */
export function subagentName(id: string, subagents: readonly Subagent[] | undefined): string {
  const type = subagents?.find((one) => one.id === id)?.type;
  return type ? `${type} ${id}` : id;
}

/** The list of a step call's subagents. `live` says the call still runs. */
export function Subagents({ subagents, live }: { subagents: readonly Subagent[]; live: boolean }) {
  return (
    <ol aria-label="Subagents" className="m-0 flex list-none flex-col gap-2 p-0 text-xs">
      {subagents.map((one) => (
        <li key={one.id} className="flex min-w-0 items-start gap-2">
          {one.ended || live ? <StatusIcon status={one.ended ? ENDED[one.ended] : "running"} size={12} className="mt-0.5" /> : <span aria-hidden className="w-3 flex-none" />}
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2">
              {one.type && <span className="font-medium">{visible(one.type)}</span>}
              <code className="font-mono text-muted">{visible(one.id)}</code>
              {!one.ended && !live && <span className="text-muted">No end seen</span>}
            </div>
            {one.description && <p className="mt-0.5 whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{visibleLines(one.description)}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}
