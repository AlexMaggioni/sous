import { Dialog } from "@base-ui/react/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Command, defaultFilter } from "cmdk";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AgentRow, McpRow, Project, RunRow, SkillRow, WorkflowRow } from "../api/contract.ts";
import { agentsQuery, homeQuery, mcpQuery, placeOf, skillsQuery, workflowsQuery } from "../api/queries.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { FlowIcon, PlugIcon, RunIcon, SkillIcon } from "../ui/icons.tsx";
import { focusQuiet } from "../ui/panel.ts";

// The search palette: a Base UI Dialog that holds a cmdk Command, over runs, workflows, agents,
// skills and MCP servers. The palette ranks the rows with cmdk's score, and cmdk handles the arrow
// keys and Enter.
// The shell reads the Build lists once its first page shows, when the browser is idle
// (usePrefetchSearch), so the palette's first open shows them at once. A list that has not come
// when it opens keeps the list at its full height, so the palette does not grow under the pointer.
// It has no motion: it shows and goes at once.

/** The input's name, which also says what the palette searches. */
const SEARCH_LABEL = "Search runs, workflows, agents, skills and MCP servers";

/** How many rows each group shows while the query is empty. */
const EMPTY_CAP = 5;

/** A row of the palette. */
interface Found {
  key: string; // cmdk's value, unique in the palette
  words: string[]; // what else the query is matched against, after the name
  icon: ReactNode;
  name: string;
  more?: string; // the muted part: the project, or the project and a description
  open: () => void;
}

/** A group of rows under its heading. */
interface FoundGroup {
  heading: string;
  rows: Found[];
}

/**
 * The words of a run's status that a query finds it by: its status, and the sidebar's status group,
 * needs you, running or finished.
 */
function statusWords(run: RunRow): string[] {
  const group = run.needsYou ? "needs you" : run.status === "running" ? "running" : "finished";
  return [run.status, group];
}

/** Where a workflow, agent or skill lives, as the Build lists say it: its project, or every project for the user's. */
const placeName = (project?: Project) => project?.name ?? "every project";

/** The muted part of a Build row: its place, and its description after a dot. */
const moreOf = (project?: Project, description?: string) => (description ? `${placeName(project)} · ${description}` : placeName(project));

/** The words of a Build row after its name: its place and its description. */
const wordsOf = (thing: { project?: Project; description?: string }) => [placeName(thing.project), ...(thing.description ? [thing.description] : [])];

/** The places of an MCP server's configs, each once, in the order a program reads them. */
const serverPlaces = (row: McpRow) => [...new Set(row.configs.map((config) => placeName(config.project)))];

/**
 * The groups that match `query`, best first. cmdk's own ranking scores each row with its name as
 * the value and its other words as the keywords, so a query that starts the name ranks above one
 * that starts a later word. A row that scores 0 goes. The rows of a group go best first, and the
 * groups go by their best row, so ties keep the order Runs, Workflows, Agents, Skills, MCP servers.
 * The palette ranks them itself, as cmdk sorts the rows in a group but not the groups.
 */
function ranked(groups: FoundGroup[], query: string): FoundGroup[] {
  const scored = groups.map((group) => {
    const rows = group.rows
      .map((row) => ({ row, score: defaultFilter(row.name, query, row.words) }))
      .filter((one) => one.score > 0)
      .sort((a, b) => b.score - a.score);
    return { group: { ...group, rows: rows.map((one) => one.row) }, best: rows[0]?.score ?? 0 };
  });
  return scored
    .filter((one) => one.best > 0)
    .sort((a, b) => b.best - a.best)
    .map((one) => one.group);
}

/**
 * Reads the Build lists the palette shows into the page's cache, once `ready` turns true, as when
 * the first page has shown, and the browser is next idle. It reads them once, and never holds up a
 * page.
 */
export function usePrefetchSearch(ready: boolean): void {
  const queries = useQueryClient();
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    const read = () => {
      done.current = true;
      void queries.prefetchQuery(workflowsQuery());
      void queries.prefetchQuery(agentsQuery());
      void queries.prefetchQuery(skillsQuery());
      void queries.prefetchQuery(mcpQuery());
    };
    if (typeof requestIdleCallback === "function") {
      const idle = requestIdleCallback(read, { timeout: 2000 });
      return () => cancelIdleCallback(idle);
    }
    const timer = setTimeout(read, 0);
    return () => clearTimeout(timer);
  }, [ready, queries]);
}

/**
 * The palette's groups, from what has loaded: all of them for a query, ranked, else each group's
 * first rows. `loading` says a list has not come yet.
 */
function useGroups(close: () => void, query: string): { groups: FoundGroup[]; loading: boolean } {
  const empty = !query;
  const navigate = useNavigate();
  const reads = [useQuery(homeQuery()), useQuery(workflowsQuery()), useQuery(agentsQuery()), useQuery(skillsQuery()), useQuery(mcpQuery())] as const;
  const loading = reads.some((read) => read.isPending);
  const runs = reads[0].data?.runs ?? [];
  const workflows = reads[1].data ?? [];
  const agents = reads[2].data ?? [];
  const skills = reads[3].data ?? [];
  const servers = reads[4].data ?? [];
  const go = (to: () => Promise<void>) => () => {
    close();
    void to();
  };
  const keyOf = (kind: string, thing: { name: string; project?: Project }) => `${kind}\n${placeOf(thing.project)}\n${thing.name}`;

  // The runs that need the person first, then the rest, each newest first as /api/home lists them.
  const ordered = empty ? [...runs.filter((run) => run.needsYou), ...runs.filter((run) => !run.needsYou)] : runs;
  const runRows = ordered.map(
    (run): Found => ({
      key: `run\n${run.id}`,
      words: [run.id, run.project.name, ...statusWords(run)],
      icon: <RunIcon status={run.status} />,
      name: run.title,
      more: run.project.name,
      open: go(() => navigate({ to: "/runs/$id", params: { id: run.id } })),
    }),
  );
  const flowRows = workflows.map(
    (row: WorkflowRow): Found => ({
      key: keyOf("workflow", row),
      words: wordsOf(row),
      icon: <FlowIcon />,
      name: row.name,
      more: moreOf(row.project, row.description),
      open: go(() => navigate({ to: "/workflows/$name", params: { name: row.name }, search: { project: placeOf(row.project) } })),
    }),
  );
  const agentRows = agents.map(
    (row: AgentRow): Found => ({
      key: keyOf("agent", row),
      words: wordsOf(row),
      icon: <AvatarSvg spec={row.avatar} letter={row.name.charAt(0).toUpperCase()} size={18} />,
      name: row.name,
      more: moreOf(row.project, row.description),
      open: go(() => navigate({ to: "/agents/$name", params: { name: row.name }, search: { project: placeOf(row.project) } })),
    }),
  );
  const skillRows = skills.map(
    (row: SkillRow): Found => ({
      key: keyOf("skill", row),
      words: wordsOf(row),
      icon: <SkillIcon />,
      name: row.name,
      more: moreOf(row.project, row.description),
      open: go(() => navigate({ to: "/skills/$name", params: { name: row.name }, search: { project: placeOf(row.project) } })),
    }),
  );
  const serverRows = servers.map(
    (row: McpRow): Found => ({
      key: `mcp\n${row.name}`,
      words: serverPlaces(row),
      icon: <PlugIcon />,
      name: row.name,
      more: serverPlaces(row).join(", "),
      open: go(() => navigate({ to: "/mcp/$name", params: { name: row.name } })),
    }),
  );
  const groups: FoundGroup[] = [
    { heading: "Runs", rows: runRows },
    { heading: "Workflows", rows: flowRows },
    { heading: "Agents", rows: agentRows },
    { heading: "Skills", rows: skillRows },
    { heading: "MCP servers", rows: serverRows },
  ];
  if (!empty) return { groups: ranked(groups, query), loading };
  return { groups: groups.map((group) => ({ ...group, rows: group.rows.slice(0, EMPTY_CAP) })).filter((group) => group.rows.length > 0), loading };
}

/**
 * The palette's field and list. It mounts while the palette is open, and reads each list the cache
 * lacks. Once a list was on its way during this open, the list keeps its full height (style.css)
 * until the palette closes, so it neither grows nor shrinks as the lists come, even empty. The
 * highlight goes to the first row whenever the query or the first row changes, as when a list loads
 * after the person typed.
 */
function Results({ close, input }: { close: () => void; input: React.RefObject<HTMLInputElement | null> }) {
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const { groups, loading } = useGroups(close, typed);
  const [held, setHeld] = useState(loading);
  if (loading && !held) setHeld(true);
  const first = groups[0]?.rows[0]?.key ?? "";
  const [highlight, setHighlight] = useState(first);
  useLayoutEffect(() => setHighlight(first), [first, typed]);
  return (
    <Command label={SEARCH_LABEL} shouldFilter={false} value={highlight} onValueChange={setHighlight} vimBindings={false} loop>
      <div className="palette-field">
        <Command.Input ref={input} value={query} onValueChange={setQuery} placeholder={SEARCH_LABEL} />
      </div>
      {/* A polite status region, there from the start so a screen reader hears its line, and outside
          the list, as a listbox holds options and their groups alone. */}
      <div role="status" className="palette-empty">
        {typed && groups.length === 0 ? `Nothing matches "${typed}".` : null}
      </div>
      <Command.List label="Results" className="palette-list" data-held={held ? "" : undefined}>
        {groups.map((group) => (
          <Command.Group key={group.heading} heading={group.heading}>
            {group.rows.map((row) => (
              <Command.Item key={row.key} value={row.key} onSelect={row.open}>
                {row.icon}
                <span className="t">{row.name}</span>
                {row.more ? <span className="r">{row.more}</span> : null}
              </Command.Item>
            ))}
          </Command.Group>
        ))}
      </Command.List>
    </Command>
  );
}

/**
 * The search palette, open while `open` is. Escape, a press outside it, or picking a row calls
 * onOpenChange(false). On close the focus goes to what `returnFocus` gives, such as the element
 * that had it before the palette opened.
 */
export function SearchPalette({
  open,
  onOpenChange,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => HTMLElement | null | undefined;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim palette-scrim" />
        <Dialog.Popup className="menu palette" aria-label="Search" initialFocus={focusQuiet(() => input.current)} finalFocus={focusQuiet(returnFocus)}>
          <Results close={() => onOpenChange(false)} input={input} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
