import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { Home, RunRow, ScheduleRow } from "../api/contract.ts";
import { homeQuery } from "../api/queries.ts";
import { formatAgo, formatMinute } from "../format.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { FailedIcon, PlusIcon, RunIcon } from "../ui/icons.tsx";
import { NeedsCard } from "./needs-card.tsx";

// E's pageHome, after the schedules that fire next: what needs the person first, as one card for
// each run that waits on the person, then the running runs, then the finished runs, newest first.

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

/** The line under Next when no service is installed (decision 35). */
const SERVICE_LINE = "Schedules fire while this sous serve runs. sous service install starts it at each login.";

/**
 * One schedule of Next, linking to its workflow's page in its project: the workflow, the project
 * and the next time, or "held". Under them, each row has its last run's status, then a held row
 * its reason and an on row its last skip. Each text wraps where it does not fit, so a phone shows
 * it whole (style.css, .row.next).
 */
function NextRow({ row }: { row: ScheduleRow }) {
  const held = row.state === "held";
  const when = held ? "held" : row.next ? `next at ${formatMinute(row.next)}` : row.state;
  const said = [
    row.lastRun ? `Last run ${row.lastRun.status}` : "",
    held ? (row.held ?? "") : row.lastSkip ? `Skipped ${formatMinute(row.lastSkip.minute)}: ${row.lastSkip.reason}` : "",
  ];
  const lines = said.filter((line) => line !== "");
  return (
    <Link className="row plain next" to="/workflows/$name" params={{ name: row.workflow }} search={{ project: row.project.dir }}>
      <span className="t">{row.workflow}</span>
      <span className="r">
        {row.project.name}, {when}
      </span>
      {lines.length ? (
        <span className="s">
          {lines.map((line) => (
            <span key={line} title={line}>
              {line}
            </span>
          ))}
        </span>
      ) : null}
    </Link>
  );
}

/**
 * E has no Next. It shows when a schedule is on or held, or when schedule-state.json cannot be
 * read (decision 66), in the order sous serve gives: by next time, held last. With no service
 * installed, a line says what fires the schedules. It shows no awake notice, since the sous serve
 * that sends the page is itself awake (decision 35). Its heading counts the rows when it has any.
 */
function NextSection({ home }: { home: Home }) {
  if (home.schedules.length === 0 && !home.schedulesProblem) return null;
  return (
    <div className="sec">
      <h2>
        Next{home.schedules.length ? <> <span className="n">{home.schedules.length}</span></> : null}
      </h2>
      {home.schedulesProblem ? (
        <div className="check-line">
          <FailedIcon />
          <span>{home.schedulesProblem}</span>
        </div>
      ) : null}
      <div className="rows">
        {home.schedules.map((row) => (
          <NextRow key={`${row.project.dir} ${row.workflow}`} row={row} />
        ))}
      </div>
      {home.service ? null : <p className="muted">{SERVICE_LINE}</p>}
    </div>
  );
}

const live = (row: RunRow) => row.status === "running" || row.status === "waiting";
const ended = (row: RunRow) => new Date(row.endedAt ?? row.createdAt).getTime();

/**
 * The home page at /. A live run with needs shows one card, with its oldest need, and "1 of N" when
 * it has N needs. The cards come newest need first, as E's do. Needs you counts the cards. A run
 * that ended with an open need has no card and shows once, under Finished, as E builds needs from
 * waiting runs only. A run whose only need sits in a helper has no card, so it shows under Running.
 * The head's Start a run shows at every width, as E's does. Next, the schedules that are on or
 * held, comes first.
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
            <NextSection home={home} />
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
