import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { homeQuery } from "../api/queries.ts";
import { HomeIcon, PlusIcon, RunIcon } from "../ui/icons.tsx";
import { lastPage, modeOf, type Mode } from "./prefs.ts";

// E's sidebar: the brand, the Run and Build switch, and the list of the mode. Groups by project or
// status, and the Build lists with their counts, come in stage 4.

const on = (state: { pressed: boolean }) => (state.pressed ? "on" : "");

function RunMode() {
  const runs = useQuery(homeQuery()).data?.runs ?? [];
  const needs = runs.filter((run) => run.needsYou).length;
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
      {/* A run's link is on at any page of that run: its members' pages too, with any search. */}
      {runs.map((run) => (
        <Link
          key={run.id}
          className="nav-item"
          to="/runs/$id"
          params={{ id: run.id }}
          title={run.title}
          activeProps={{ className: "on" }}
          activeOptions={{ exact: false, includeSearch: false }}
        >
          <RunIcon status={run.status} />
          <span className="t">{run.title}</span>
        </Link>
      ))}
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
