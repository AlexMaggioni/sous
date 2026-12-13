import type { RunRow, Waits } from "@sous-run/sdk";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { runsQuery } from "../api/queries.ts";
import { formatAgo } from "../format.ts";
import { folderName, needsYou } from "../shell/run-groups.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { PlusIcon, StateIcon } from "../ui/icons.tsx";
import { NeedsCard } from "./needs-card.tsx";

// E's pageHome: what needs the person first, as one card for each question or approval that waits
// in a run, then the running runs, then the finished runs, newest first.

/**
 * What a live row says of its work: the avatar of the first entry at work and "<entry> is <now>"
 * when the row has its now line, else the entries at work, else nothing.
 */
function AtWork({ row }: { row: RunRow }) {
  const [first] = row.at;
  if (row.now && first)
    return (
      <span className="s">
        {row.avatar ? <AvatarSvg spec={row.avatar} size={16} /> : null}
        <span>
          {first} is {row.now}
        </span>
      </span>
    );
  if (!row.at.length) return null;
  return (
    <span className="s">
      <span className="mono">At work: {row.at.join(", ")}</span>
    </span>
  );
}

/** E's runRow: a live run, with its project, when it started and what its entry at work does. A queued run says it waits for a slot, and when it was asked for. */
function LiveRow({ row }: { row: RunRow }) {
  return (
    <Link className="row" to="/runs/$id" params={{ id: row.id }}>
      <StateIcon state={row.status} />
      <span className="t">{row.title}</span>
      <span className="r">
        {row.status === "queued" ? (
          <>
            {folderName(row.project)}, waits for a slot, asked for {formatAgo(new Date(row.createdAt))}
          </>
        ) : (
          <>
            {folderName(row.project)}, started {formatAgo(new Date(row.createdAt))}
          </>
        )}
      </span>
      <AtWork row={row} />
    </Link>
  );
}

/** E's finRow: a run at rest, with its project, its status, when it ended, and its result or reason. */
function FinishedRow({ row }: { row: RunRow }) {
  const said = row.result || row.reason;
  return (
    <Link className="row" to="/runs/$id" params={{ id: row.id }}>
      <StateIcon state={row.status} />
      <span className="t">{row.title}</span>
      <span className="r">
        {folderName(row.project)}, {row.status} {formatAgo(new Date(row.endedAt ?? row.createdAt))}
      </span>
      {said ? (
        <span className="s">
          <span>{said}</span>
        </span>
      ) : null}
    </Link>
  );
}

const live = (row: RunRow) => row.status === "queued" || row.status === "running" || row.status === "waiting";
const ended = (row: RunRow) => Date.parse(row.endedAt ?? row.createdAt);
/** When a wait began, or 0 when it does not say, so it sorts last. */
const began = (wait: Waits) => Date.parse(wait.since) || 0;

/**
 * The home page at /. Needs you has one card for each wait of each running or waiting run, the
 * newest need first (view decision 123), and its count is the number of cards. A run at rest
 * needs no one, even with a question left open (view decision 67). Running has the live runs that
 * wait for nobody, and the runs that wait in the queue for a slot. Finished has the runs at rest, latest end first: a run that is blocked,
 * stopped, failed or interrupted is at rest, so it shows there too. The head's Start a run shows
 * at every width, as E's does.
 */
export function HomePage() {
  const runs = useQuery(runsQuery()).data;
  const needs = (runs ?? [])
    .filter(needsYou)
    .flatMap((row) => row.waits.map((wait) => ({ row, wait })))
    .sort((a, b) => began(b.wait) - began(a.wait));
  const running = (runs ?? []).filter((row) => live(row) && !needsYou(row));
  const finished = (runs ?? []).filter((row) => !live(row)).sort((a, b) => ended(b) - ended(a));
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
