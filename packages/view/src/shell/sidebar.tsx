import { Collapsible } from "@base-ui/react/collapsible";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useId, useState, type Ref } from "react";
import type { Avatar, Project, RunRow, WorkflowRow } from "../api/contract.ts";
import { agentsQuery, homeQuery, mcpQuery, placeOf, skillsQuery, workflowsQuery } from "../api/queries.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { Hint } from "../ui/hint.tsx";
import { ChevronIcon, FlowIcon, HomeIcon, PlugIcon, PlusIcon, RunIcon, SearchIcon, SidebarIcon, SkillIcon } from "../ui/icons.tsx";
import { ariaShortcut, shortcutLabel } from "../ui/keys.ts";
import { keepFolded, keepGroupBy, lastPage, modeOf, readFolded, readGroupBy, type GroupBy, type Mode } from "./prefs.ts";
import { ageOf, groupRuns, shortAge, type RunGroup } from "./run-groups.ts";

// E's sidebar: the brand, the Search row, the Run and Build switch, and the list of the mode. Run mode lists Home,
// Start a run, and the runs by project or by status, as run-groups.ts groups them. Build mode lists
// the catalog: the workflows, the agents, the skills and the MCP servers, each with its count.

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
  // The waiting runs come first and stay when folded. The panel holds the rest whether folded or
  // not, so it folds shut over its height before Base UI hides it.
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
      {group.runs.slice(0, waiting).map((run) => (
        <RunItem key={run.id} run={run} now={now} />
      ))}
      <Collapsible.Panel className="fold">
        {group.runs.slice(waiting).map((run) => (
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

/** E's group head of a Build list: its link, and its count once the list has loaded. */
function BuildHead({ to, label, count }: { to: "/workflows" | "/agents" | "/skills" | "/mcp"; label: string; count?: number }) {
  return (
    <Link className="group-h" to={to}>
      {label}
      {count === undefined ? null : (
        <>
          {" "}
          <span className="n">{count}</span>
        </>
      )}
    </Link>
  );
}

/**
 * The words of a workflow's warning slot, and their title (G9). A workflow with problems shows
 * "N problems". One with warnings shows "1 warning" or "N warnings". One with neither shows none.
 */
function checkOf(row: WorkflowRow): { words: string; title: string } | undefined {
  const problems = row.problems.length;
  if (problems) return { words: `${problems} ${problems === 1 ? "problem" : "problems"}`, title: "sous check failed" };
  const warnings = row.warnings.length;
  if (warnings === 1) return { words: "1 warning", title: "sous check has a warning" };
  if (warnings) return { words: `${warnings} warnings`, title: `sous check has ${warnings} warnings` };
  return undefined;
}

/**
 * What a row of a Build list links to: its page, with ?project=<dir> for a project's thing (G1) and
 * ?project=~ for the user's, so every row has a URL of its own.
 */
interface Thing {
  name: string;
  project?: Project;
}

// A row is on at its own page only: the same name and the same project, so a user's agent and a
// project's agent of one name are never on together (G16).
const exactly = { exact: true, includeSearch: true } as const;

/** The name of a row, as E's sidebar shows it. */
const nameOf = (thing: Thing) => <span className="t">{thing.name}</span>;

/** An agent row's avatar, E's av() at 18 with the name's first letter. */
const avatarOf = (name: string, avatar: Avatar) => <AvatarSvg spec={avatar} letter={name.charAt(0).toUpperCase()} size={18} />;

// The button's look is the span's of E: the flex row fills the sidebar's width, as a link's does.
const wide = { width: "100%" } as const;

function BuildMode() {
  const workflows = useQuery(workflowsQuery()).data;
  const agents = useQuery(agentsQuery()).data;
  const skills = useQuery(skillsQuery()).data;
  const servers = useQuery(mcpQuery()).data;
  const search = (thing: Thing) => ({ project: placeOf(thing.project) });
  const key = (thing: Thing) => `${thing.name}\n${placeOf(thing.project)}`;
  return (
    <>
      <div className="group" style={{ marginTop: 4 }}>
        <BuildHead to="/workflows" label="Workflows" count={workflows?.length} />
        {workflows?.map((row) => {
          const check = checkOf(row);
          return (
            <Link key={key(row)} className="nav-item" to="/workflows/$name" params={{ name: row.name }} search={search(row)} activeProps={{ className: "on" }} activeOptions={exactly}>
              <FlowIcon />
              {nameOf(row)}
              {check ? (
                <span className="age" title={check.title}>
                  {check.words}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
      <div className="group">
        <BuildHead to="/agents" label="Agents" count={agents?.length} />
        {agents?.map((row) => (
          <Link key={key(row)} className="nav-item" to="/agents/$name" params={{ name: row.name }} search={search(row)} activeProps={{ className: "on" }} activeOptions={exactly}>
            {avatarOf(row.name, row.avatar)}
            {nameOf(row)}
            {row.model ? <span className="age">{row.model.replace("-codex", "")}</span> : null}
          </Link>
        ))}
        <Hint text="Creating agents from the page comes later">
          <button type="button" className="nav-item disabled" style={wide} aria-disabled="true" onClick={(event) => event.preventDefault()}>
            <PlusIcon />
            <span>New agent</span>
            <span className="age">later</span>
          </button>
        </Hint>
      </div>
      <div className="group">
        <BuildHead to="/skills" label="Skills" count={skills?.length} />
        {skills?.map((row) => (
          <Link key={key(row)} className="nav-item" to="/skills/$name" params={{ name: row.name }} search={search(row)} activeProps={{ className: "on" }} activeOptions={exactly}>
            <SkillIcon />
            {nameOf(row)}
          </Link>
        ))}
      </div>
      <div className="group">
        <BuildHead to="/mcp" label="MCP servers" count={servers?.length} />
        {servers?.map((row) => (
          <Link key={row.name} className="nav-item" to="/mcp/$name" params={{ name: row.name }} activeProps={{ className: "on" }} activeOptions={exactly}>
            <PlugIcon />
            {nameOf(row)}
          </Link>
        ))}
      </div>
    </>
  );
}

/**
 * The sidebar's content. The switch opens the last page of the other mode, else its first page.
 * With onHide the top row has a Hide button, which hideRef points at. With onSearch the Search row
 * opens the search palette.
 */
export function Sidebar({ onHide, hideRef, onSearch }: { onHide?: () => void; hideRef?: Ref<HTMLButtonElement>; onSearch?: () => void } = {}) {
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
        {onHide ? (
          <button
            type="button"
            className="icon-btn hide-side"
            aria-label="Hide the sidebar"
            title={`Hide the sidebar (${shortcutLabel("B")})`}
            aria-keyshortcuts={ariaShortcut("B")}
            onClick={onHide}
            ref={hideRef}
          >
            <SidebarIcon />
          </button>
        ) : null}
      </div>
      {onSearch ? (
        <div className="side-search">
          <button type="button" className="nav-item" style={wide} aria-keyshortcuts={ariaShortcut("K")} onClick={onSearch}>
            <SearchIcon />
            <span>Search</span>
            <kbd className="age" aria-hidden="true">
              {shortcutLabel("K")}
            </kbd>
          </button>
        </div>
      ) : null}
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
