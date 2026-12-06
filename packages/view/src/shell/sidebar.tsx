import { Collapsible } from "@base-ui/react/collapsible";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useId, useState } from "react";
import type { RunRow } from "../api/contract.ts";
import { homeQuery } from "../api/queries.ts";
import { ChevronIcon, HomeIcon, PlusIcon, RunIcon } from "../ui/icons.tsx";
import { keepFolded, keepGroupBy, lastPage, modeOf, readFolded, readGroupBy, type GroupBy, type Mode } from "./prefs.ts";
import { ageOf, groupRuns, shortAge, type RunGroup } from "./run-groups.ts";

// E's sidebar: the brand, the Run and Build switch, and the list of the mode. Run mode lists Home,
// Start a run, and the runs by project or by status, as run-groups.ts groups them. The Build lists'
// counts come with their ticket.

const on = (state: { pressed: boolean }) => (state.pressed ? "on" : "");

/** E's item: a run's link, on at any page of that run (its members' pages too, with any search). */
function RunItem({ run, now }: { run: RunRow; now: number }) {
  return (
    <Link
      className="nav-item"
      to="/runs/$id"
      params={{ id: run.id }}
      title={run.title}
      activeProps={{ className: "on" }}
      activeOptions={{ exact: false, includeSearch: false }}
    >
      <RunIcon status={run.status} />
      <span className="t">{run.title}</span>
      {/* The age is the run page's to say, so the link's name is the title alone. */}
      <span className="age" aria-hidden="true">
        {shortAge(ageOf(run, now))}
      </span>
    </Link>
  );
}

/** A project's group. Its head folds it, and a folded project still shows the runs that need the person. */
function ProjectGroup({ group, now, onFold }: { group: RunGroup; now: number; onFold: (folded: boolean) => void }) {
  const { waiting } = group;
  // The waiting runs come first in shown and stay when folded. The panel holds the rest.
  return (
    <Collapsible.Root className="group" open={!group.folded} onOpenChange={(open) => onFold(!open)}>
      {/* The spaces between the parts keep the head's name readable, "web 1 run needs you 3". A
          flex box draws none of them. */}
      <Collapsible.Trigger className="group-h proj">
        <span className={group.folded ? "chev shut" : "chev"}>
          <ChevronIcon />
        </span>{" "}
        <span className="pn">{group.title}</span>{" "}
        {waiting ? <span className="pdot" title={`${waiting} ${waiting === 1 ? "run needs" : "runs need"} you`} /> : null}{" "}
        <span className="n">{group.runs.length}</span>
      </Collapsible.Trigger>
      {group.shown.slice(0, waiting).map((run) => (
        <RunItem key={run.id} run={run} now={now} />
      ))}
      <Collapsible.Panel>
        {group.shown.slice(waiting).map((run) => (
          <RunItem key={run.id} run={run} now={now} />
        ))}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

/** A status group: Needs you, Running or Finished. It does not fold. */
function StatusGroup({ group, now }: { group: RunGroup; now: number }) {
  return (
    <div className="group">
      <div className={group.key === "needs" ? "group-h needs" : "group-h"}>
        <span>{group.title}</span>{" "}
        <span className="n">{group.runs.length}</span>
      </div>
      {group.shown.map((run) => (
        <RunItem key={run.id} run={run} now={now} />
      ))}
    </div>
  );
}

function RunMode() {
  const home = useQuery(homeQuery()).data;
  const runs = home?.runs ?? [];
  const needs = runs.filter((run) => run.needsYou).length;
  // This browser keeps the grouping and the folds. Without storage they last for the visit.
  const [by, setBy] = useState(readGroupBy);
  const [folded, setFolded] = useState(readFolded);
  const label = useId();
  const pickBy = (value: unknown[]) => {
    const next = value[0] as GroupBy | undefined;
    if (!next || next === by) return;
    setBy(next);
    keepGroupBy(next);
  };
  const fold = (dir: string, shut: boolean) => {
    const next = shut ? [...folded.filter((one) => one !== dir), dir] : folded.filter((one) => one !== dir);
    setFolded(next);
    keepFolded(next);
  };
  const now = Date.now();
  const groups = groupRuns(runs, home?.projects ?? [], by, folded, now);
  return (
    <>
      <Link className="nav-item" to="/" activeProps={{ className: "on" }} activeOptions={{ exact: true }}>
        <HomeIcon />
        <span>Home</span>
        {needs ? (
          <span className="count" style={{ color: "var(--needs-text)" }}>
            {needs}
          </span>
        ) : null}
      </Link>
      <Link className="nav-item" to="/start" activeProps={{ className: "on" }}>
        <PlusIcon />
        <span>Start a run</span>
      </Link>
      <div className="runs-h">
        <span id={label}>Runs by</span>
        <ToggleGroup className="mini-seg" aria-labelledby={label} value={[by]} onValueChange={pickBy}>
          <Toggle className={on} value="project">
            project
          </Toggle>
          <Toggle className={on} value="status">
            status
          </Toggle>
        </ToggleGroup>
      </div>
      {groups.map((group) =>
        by === "project" ? (
          <ProjectGroup key={group.key} group={group} now={now} onFold={(shut) => fold(group.key, shut)} />
        ) : (
          <StatusGroup key={group.key} group={group} now={now} />
        ),
      )}
    </>
  );
}

function BuildMode() {
  return (
    <>
      <div className="group">
        <Link className="group-h" to="/workflows">Workflows</Link>
      </div>
      <div className="group">
        <Link className="group-h" to="/agents">Agents</Link>
      </div>
      <div className="group">
        <Link className="group-h" to="/skills">Skills</Link>
      </div>
      <div className="group">
        <Link className="group-h" to="/mcp">MCP servers</Link>
      </div>
    </>
  );
}

/** The sidebar's content. The switch opens the last page of the other mode, else its first page. */
export function Sidebar() {
  const mode = useRouterState({ select: (state) => modeOf(state.location.pathname) });
  const navigate = useNavigate();
  const pick = (value: unknown[]) => {
    const next = value[0] as Mode | undefined;
    if (next && next !== mode) void navigate({ href: lastPage(next) });
  };
  return (
    <>
      <div className="side-top">
        <Link className="brand" to="/">
          <span className="logo" aria-hidden="true">
            s
          </span>
          sous
        </Link>
      </div>
      <ToggleGroup className="seg" aria-label="Sidebar mode" value={[mode]} onValueChange={pick}>
        <Toggle className={on} value="run">
          Run
        </Toggle>
        <Toggle className={on} value="build">
          Build
        </Toggle>
      </ToggleGroup>
      <div className="side-scroll">{mode === "run" ? <RunMode /> : <BuildMode />}</div>
    </>
  );
}
