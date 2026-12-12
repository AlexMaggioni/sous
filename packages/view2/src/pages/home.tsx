import type { RunRow } from "@sous-run/sdk";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { runsQuery } from "../api/queries.ts";
import { formatAgo } from "../format.ts";
import { folderName, needsYou } from "../shell/run-groups.ts";
import { PlusIcon, StateIcon } from "../ui/icons.tsx";
import { NeedsCard } from "./needs-card.tsx";

// E's pageHome: what needs the person first, as one card for each question or approval that waits
// in a run, then the running runs, then the finished runs, newest first.

/** E's runRow: a live run, with its project, when it started and the entries at work. */
function LiveRow({ row }: { row: RunRow }) {
  return (
    <Link className="row" to="/runs/$id" params={{ id: row.id }}>
      <StateIcon state={row.status} />
      <span className="t">{row.title}</span>
      <span className="r">
        {folderName(row.project)}, started {formatAgo(new Date(row.createdAt))}
      </span>
      {row.at.length ? (
        <span className="s">
          <span className="mono">At work: {row.at.join(", ")}</span>
        </span>
      ) : null}
    </Link>
  );
}

/** E's finRow: a run at rest, with its project, its status and when it ended. */
function FinishedRow({ row }: { row: RunRow }) {
  return (
    <Link className="row" to="/runs/$id" params={{ id: row.id }}>
      <StateIcon state={row.status} />
      <span className="t">{row.title}</span>
      <span className="r">
        {folderName(row.project)}, {row.status} {formatAgo(new Date(row.endedAt ?? row.createdAt))}
      </span>
    </Link>
  );
}

const live = (row: RunRow) => row.status === "running" || row.status === "waiting";
const ended = (row: RunRow) => Date.parse(row.endedAt ?? row.createdAt);

/**
 * The home page at /. Needs you has one card for each wait of each run, in the order GET /runs
 * gives the runs and each run its waits, and its count is the number of cards. Running has the
 * live runs that wait for nobody. Finished has the rest that wait for nobody, latest end first:
 * a run that is blocked, stopped, failed or interrupted is at rest, so it shows there too. The
 * head's Start a run shows at every width, as E's does.
 */
export function HomePage() {
  const runs = useQuery(runsQuery()).data;
  const needs = (runs ?? []).flatMap((row) => row.waits.map((wait) => ({ row, wait })));
  const running = (runs ?? []).filter((row) => live(row) && !needsYou(row));
  const finished = (runs ?? []).filter((row) => !live(row) && !needsYou(row)).sort((a, b) => ended(b) - ended(a));
  return (
    <div className="scroll">
      <div className="page narrow">
        <div className="head">
          <h1>Home</h1>
          <div className="actions">
            <Link className="btn" to="/start">
              <PlusIcon />
              Start a run
            </Link>
          </div>
        </div>
        {runs ? (
          <>
            <div className="sec">
              <h2 className="needs">
                Needs you <span className="n">{needs.length}</span>
              </h2>
              <div className="home-needs">
                {needs.length ? (
                  needs.map(({ row, wait }) => <NeedsCard key={`${row.id}\n${wait.entry}`} run={row} wait={wait} />)
                ) : (
                  <p className="muted">Nothing needs you.</p>
                )}
              </div>
            </div>
            <div className="sec">
              <h2>
                Running <span className="n">{running.length}</span>
              </h2>
              <div className="rows">
                {running.map((row) => (
                  <LiveRow key={row.id} row={row} />
                ))}
              </div>
            </div>
            <div className="sec">
              <h2>
                Finished <span className="n">{finished.length}</span>
              </h2>
              <div className="rows">
                {finished.map((row) => (
                  <FinishedRow key={row.id} row={row} />
                ))}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
