// The runs that a run's steps started with sous run, under the run's plan: each with its status, a
// link to its page and the label of the session that started it. A run started outside any session
// names none. The workflow's name and the session's label are words an agent can choose, so each
// hidden character shows as its code.
import { Link } from "@tanstack/react-router";
import type { ChildRun } from "../../api/contract.ts";
import { StatusIcon } from "../../ui/status-icon.tsx";
import { visible } from "../../visible.ts";

/** The Child runs part, or nothing when the run started none. */
export function ChildRuns({ runs }: { runs: readonly ChildRun[] }) {
  if (!runs.length) return null;
  return (
    <section aria-labelledby="child-runs-heading" className="mt-8">
      <h2 id="child-runs-heading" className="mb-2 text-sm font-medium">
        Child runs
      </h2>
      <ul className="m-0 list-none border-t border-line p-0">
        {runs.map((run) => (
          <li key={run.id} className="flex h-9 min-w-0 items-center gap-2 border-b border-line px-1 text-xs">
            <StatusIcon status={run.status} label={false} />
            <Link to="/runs/$runId" params={{ runId: run.id }} className="min-w-0 truncate rounded-sm font-mono text-fg underline decoration-1 underline-offset-2">
              {visible(run.workflow)}
            </Link>
            <span className="flex-none text-muted">{run.statusText}</span>
            {run.startedBy !== undefined && <span className="min-w-0 truncate text-muted">started by {visible(run.startedBy)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
