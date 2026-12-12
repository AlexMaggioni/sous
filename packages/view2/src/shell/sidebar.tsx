import { Collapsible } from "@base-ui/react/collapsible";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useId, useState, type ReactNode, type Ref } from "react";
import type { Avatar, Project, RunRow, WorkflowRow } from "../api/contract.ts";
import { agentsQuery, homeQuery, mcpQuery, placeOf, skillsQuery, workflowsQuery } from "../api/queries.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { Hint } from "../ui/hint.tsx";
import { ChevronIcon, FlowIcon, HomeIcon, PlugIcon, PlusIcon, RunIcon, SearchIcon, SidebarIcon, SkillIcon } from "../ui/icons.tsx";
import { ariaShortcut, shortcutLabel } from "../ui/keys.ts";
import { keepFolded, keepGroupBy, lastPage, modeOf, readFolded, readGroupBy, type GroupBy, type Mode } from "./prefs.ts";
import { ageOf, foldKey, groupRuns, shortAge } from "./run-groups.ts";

// E's sidebar: the brand, the Search row, the Run and Build switch, and the list of the mode. Run mode lists Home,
// Start a run, and the runs by project or by status, as run-groups.ts groups them. Build mode lists
// the catalog: the workflows, the agents, the skills and the MCP servers, each with its count.
// Every group folds from its head: a project, a status group and a Build list. This browser keeps
// the folds. A Build list has no page of its own.

/** The folds of the sidebar's groups, and how to fold or open one, by its fold key (prefs.ts). */
interface Folds {
  folded: string[];
  fold: (key: string, shut: boolean) => void;
}

/** The sous mark, the small cut of docs/brand/mark-small.svg, in the two coppers of the theme. */
function Mark() {
  return (
    <svg className="logo" viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
      <path className="b" d="M11 5 L14 5 L14 6 L11 6 Z M5 2 L5 7 L2 7 L2 5 Z M11 7 L14 10 L14 12 L11 12 Z M5 15 L2 12 L2 11 L5 11 Z" />
      <path className="f" d="M5 2 L11 2 L14 5 L5 5 Z M2 7 L11 7 L11 10 L5 10 Z M11 12 L14 12 L11 15 L5 15 L5 12 Z" />
    </svg>
  );
}

/** A group's chevron, which points down while the group is open. */
const Chev = ({ shut }: { shut: boolean }) => (
  <span className={shut ? "chev shut" : "chev"}>
    <ChevronIcon />
  </span>
);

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

/**
 * A group that folds: its head is the trigger, and its panel holds its rows. The panel folds shut
 * over its height before Base UI hides it, so a folded group shows none of its rows.
 */
function FoldGroup({ shut, onFold, head, headClass, first, children }: { shut: boolean; onFold: (shut: boolean) => void; head: ReactNode; headClass: string; first?: boolean; children: ReactNode }) {
  return (
    <Collapsible.Root className="group" style={first ? { marginTop: 4 } : undefined} open={!shut} onOpenChange={(open) => onFold(!open)}>
      {/* The spaces between the parts keep the head's name readable, "web 1 run needs you 3". A
          flex box draws none of them. */}
      <Collapsible.Trigger className={headClass}>
        <Chev shut={shut} /> {head}
      </Collapsible.Trigger>
      <Collapsible.Panel className="fold">{children}</Collapsible.Panel>
    </Collapsible.Root>
  );
}

function RunMode({ folded, fold }: Folds) {
  const home = useQuery(homeQuery()).data;
  const runs = home?.runs ?? [];
  const needs = runs.filter((run) => run.needsYou).length;
  // This browser keeps the grouping. Without storage it lasts for the visit.
  const [by, setBy] = useState(readGroupBy);
  const label = useId();
  const pickBy = (value: unknown[]) => {
    const next = value[0] as GroupBy | undefined;
    if (!next || next === by) return;
    setBy(next);
    keepGroupBy(next);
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
      {groups.map((group) => {
        const { waiting } = group;
        // A project's head names it, says when a run needs the person, and counts its runs. A
        // status group's head names it and counts its runs.
        const head =
          by === "project" ? (
            <>
              <span className="pn">{group.title}</span>{" "}
              {waiting ? <span className="pdot" title={`${waiting} ${waiting === 1 ? "run needs" : "runs need"} you`} /> : null}{" "}
              <span className="n">{group.runs.length}</span>
            </>
          ) : (
            <>
              <span>{group.title}</span> <span className="n">{group.runs.length}</span>
            </>
          );
        const headClass = by === "project" ? "group-h proj" : group.key === "needs" ? "group-h status needs" : "group-h status";
        return (
          <FoldGroup key={group.key} shut={group.folded} onFold={(shut) => fold(foldKey(by, group.key), shut)} head={head} headClass={headClass}>
            {group.runs.map((run) => (
              <RunItem key={run.id} run={run} now={now} />
            ))}
          </FoldGroup>
        );
      })}
    </>
  );
}

/** The Build lists. */
type BuildKind = "workflows" | "agents" | "skills" | "mcp";

/** A Build list. Its head folds it, and counts its rows once the list has loaded. Its fold key is build:<kind>. */
function BuildGroup({ kind, label, count, folds, first, children }: { kind: BuildKind; label: string; count?: number; folds: Folds; first?: boolean; children: ReactNode }) {
  const key = `build:${kind}`;
  const head = (
    <>
      <span>{label}</span>
      {count === undefined ? null : (
        <>
          {" "}
          <span className="n">{count}</span>
        </>
      )}
    </>
  );
  return (
    <FoldGroup shut={folds.folded.includes(key)} onFold={(shut) => folds.fold(key, shut)} head={head} headClass="group-h build" first={first}>
      {children}
    </FoldGroup>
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

function BuildMode(folds: Folds) {
  const workflows = useQuery(workflowsQuery()).data;
  const agents = useQuery(agentsQuery()).data;
  const skills = useQuery(skillsQuery()).data;
  const servers = useQuery(mcpQuery()).data;
  const search = (thing: Thing) => ({ project: placeOf(thing.project) });
  const key = (thing: Thing) => `${thing.name}\n${placeOf(thing.project)}`;
  return (
    <>
      <BuildGroup kind="workflows" label="Workflows" count={workflows?.length} folds={folds} first>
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
      </BuildGroup>
      <BuildGroup kind="agents" label="Agents" count={agents?.length} folds={folds}>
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
      </BuildGroup>
      <BuildGroup kind="skills" label="Skills" count={skills?.length} folds={folds}>
        {skills?.map((row) => (
          <Link key={key(row)} className="nav-item" to="/skills/$name" params={{ name: row.name }} search={search(row)} activeProps={{ className: "on" }} activeOptions={exactly}>
            <SkillIcon />
            {nameOf(row)}
          </Link>
        ))}
      </BuildGroup>
      <BuildGroup kind="mcp" label="MCP servers" count={servers?.length} folds={folds}>
        {servers?.map((row) => (
          <Link key={row.name} className="nav-item" to="/mcp/$name" params={{ name: row.name }} activeProps={{ className: "on" }} activeOptions={exactly}>
            <PlugIcon />
            {nameOf(row)}
          </Link>
        ))}
      </BuildGroup>
    </>
  );
}

/**
 * The sidebar's content. The switch opens the last page of the other mode. Run's first page is
 * Home. Build has no page of its own, so with no Build page kept the switch opens the first
 * workflow, else the first agent, skill or MCP server, and with none at all it shows the Build
 * lists over the page that is open.
 * With onHide the top row has a Hide button, which hideRef points at. With onSearch the Search row
 * opens the search palette.
 */
export function Sidebar({ onHide, hideRef, onSearch }: { onHide?: () => void; hideRef?: Ref<HTMLButtonElement>; onSearch?: () => void } = {}) {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const queries = useQueryClient();
  // The mode the switch picked without opening a page. It lasts until the page changes.
  const [picked, setPicked] = useState<{ mode: Mode; at: string }>();
  if (picked && picked.at !== path) setPicked(undefined);
  const mode = picked?.at === path ? picked.mode : modeOf(path);
  /** Opens Build's first thing, and says whether Build had one. A list that fails to load counts as empty. */
  const openFirst = async (): Promise<boolean> => {
    const read = <Row,>(rows: Promise<Row[]>) => rows.catch((): Row[] => []);
    const [flow] = await read(queries.ensureQueryData(workflowsQuery()));
    if (flow) return navigate({ to: "/workflows/$name", params: { name: flow.name }, search: { project: placeOf(flow.project) } }).then(() => true);
    const [agent] = await read(queries.ensureQueryData(agentsQuery()));
    if (agent) return navigate({ to: "/agents/$name", params: { name: agent.name }, search: { project: placeOf(agent.project) } }).then(() => true);
    const [skill] = await read(queries.ensureQueryData(skillsQuery()));
    if (skill) return navigate({ to: "/skills/$name", params: { name: skill.name }, search: { project: placeOf(skill.project) } }).then(() => true);
    const [server] = await read(queries.ensureQueryData(mcpQuery()));
    if (server) return navigate({ to: "/mcp/$name", params: { name: server.name } }).then(() => true);
    return false;
  };
  const pick = (value: unknown[]) => {
    const next = value[0] as Mode | undefined;
    if (!next || next === mode) return;
    setPicked(undefined);
    const kept = lastPage(next);
    if (kept !== undefined) void navigate({ href: kept });
    else
      void openFirst().then((opened) => {
        if (!opened) setPicked({ mode: next, at: path });
      });
  };
  // This browser keeps the folds. Without storage they last for the visit.
  const [folded, setFolded] = useState(readFolded);
  const fold = (key: string, shut: boolean) => {
    const next = folded.filter((one) => one !== key);
    if (shut) next.push(key);
    setFolded(next);
    keepFolded(next);
  };
  return (
    <>
      <div className="side-top">
        <Link className="brand" to="/">
          <Mark />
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
      <div className="side-scroll">{mode === "run" ? <RunMode folded={folded} fold={fold} /> : <BuildMode folded={folded} fold={fold} />}</div>
    </>
  );
}
