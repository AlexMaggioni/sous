import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { RunRow } from "../api/contract.ts";
import { homeQuery } from "../api/queries.ts";
import { formatAgo } from "../format.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { PlusIcon, RunIcon } from "../ui/icons.tsx";
import { NeedsCard } from "./needs-card.tsx";

// E's pageHome: what needs the person first, as one card for each run that waits on the person,
// then the running runs, then the finished runs, newest first.

/** E's memberLine for the holder: what it does now, in a few words. */
function holderLine(row: RunRow, holder: NonNullable<RunRow["holder"]>): string {
  if (holder.now) return holder.now;
  if (holder.state === "joined") return "you are in this session";
  if (holder.state === "working") return "working";
  if (holder.state === "asking") {
    const need = row.needs.find((each) => each.member === holder.member);
    return need?.kind === "approval" ? "waits for your approval" : "asks you a question";
  }
  if (holder.state === "failed") return "its handoff failed";
  return holder.state;
}

/** The member of a session: the first of its avatars that is neither setup nor the overseer. */
const sessionMember = (row: RunRow) => row.avatars.find((each) => each.member !== "setup" && each.member !== "overseer")?.member;

/**
 * E's runRow: a live run, with its holder's avatar and what it does now. A session with no holder
 * says its member is idle, as E's runRow shows a line for every session.
 */
function LiveRow({ row }: { row: RunRow }) {
  const member = row.size === "session" ? sessionMember(row) : undefined;
  const holder = row.holder ?? (member ? { member, state: "idle" as const } : undefined);
  const avatar = holder && row.avatars.find((each) => each.member === holder.member)?.avatar;
  return (
    <Link className="row" to="/runs/$id" params={{ id: row.id }}>
      <RunIcon status={row.status} />
      <span className="t">{row.title}</span>
      <span className="r">
        {row.project.name}, started {formatAgo(new Date(row.createdAt))}
      </span>
      {holder ? (
        <span className="s">
          {avatar ? <AvatarSvg spec={avatar} size={16} /> : null}
          <span>
            {holder.member} is {holderLine(row, holder)}
          </span>
        </span>
      ) : null}
    </Link>
  );
}

/** E's finRow: a finished run, with when it ended and its result or reason. */
function FinishedRow({ row }: { row: RunRow }) {
  return (
    <Link className="row" to="/runs/$id" params={{ id: row.id }}>
      <RunIcon status={row.status} />
      <span className="t">{row.title}</span>
      <span className="r">
        {row.project.name}, {row.status} {formatAgo(new Date(row.endedAt ?? row.createdAt))}
      </span>
      <span className="s">
        <span>{row.result || row.reason || ""}</span>
      </span>
    </Link>
  );
}

const live = (row: RunRow) => row.status === "running" || row.status === "waiting";
const ended = (row: RunRow) => new Date(row.endedAt ?? row.createdAt).getTime();

/**
 * The home page at /. A live run with needs shows one card, with its oldest need, and "1 of N" when
 * it has N needs. The cards come newest need first, as E's do. Needs you counts the cards. A run
 * that ended with an open need has no card and shows once, under Finished, as E builds needs from
 * waiting runs only. A run whose only need sits in a helper has no card, so it shows under Running.
 * The head's Start a run shows at every width, as E's does.
 */
export function HomePage() {
  const home = useQuery(homeQuery()).data;
  const runs = home?.runs ?? [];
  const needs = runs.flatMap((row) => (live(row) && row.needs[0] ? [{ row, need: row.needs[0] }] : [])).sort((a, b) => Date.parse(b.need.at) - Date.parse(a.need.at));
  const running = runs.filter((row) => live(row) && row.needs.length === 0);
  const finished = runs.filter((row) => !live(row)).sort((a, b) => ended(b) - ended(a));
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
        {home ? (
          <>
            <div className="sec">
              <h2 className="needs">
                Needs you <span className="n">{needs.length}</span>
              </h2>
              <div className="home-needs">
                {needs.length ? (
                  needs.map(({ row, need }) => <NeedsCard key={`${row.id}-${need.seq}`} run={row} need={need} count={row.needs.length} />)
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
