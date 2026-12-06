import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { AgentRow, McpRow, Project, SkillRow, WorkflowRow } from "../api/contract.ts";
import { agentsQuery, mcpQuery, placeOf, skillsQuery, workflowsQuery } from "../api/queries.ts";
import { programName } from "../format.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { DISABLED_BTN, Hint } from "../ui/hint.tsx";
import { PlusIcon } from "../ui/icons.tsx";

// The four Build lists, /workflows, /agents, /skills and /mcp, a port of E's pageList
// (app.js:769-777). Each reads its list and shows E's head and its rows in the catalog's order.
// A workflow, agent or skill row links to its page with ?project=<dir> for a project's thing and
// ?project=~ for the user's (G1), so two things of one name are two rows with their own hrefs
// (G16). An MCP row links to its server with no ?project: its page holds every config of the name.

/** The kinds of list, as their paths name them. */
export type ListKind = "workflows" | "agents" | "skills" | "mcp";

const TITLES: Record<ListKind, string> = { workflows: "Workflows", agents: "Agents", skills: "Skills", mcp: "MCP servers" };

/** E's head of a list with its h1 and its actions, the read's words when it failed, and the rows. */
function ListFrame({ kind, error, action, children }: { kind: ListKind; error: Error | null; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="scroll">
      <div className="page narrow">
        <div className="head">
          <h1>{TITLES[kind]}</h1>
          <div className="actions">{action}</div>
        </div>
        {error ? <p className="muted">{error.message}</p> : null}
        <div className="sec" style={{ marginTop: 20 }}>
          <div className="rows">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** The ?project of a row's link: its project's dir, or ~ for the user's. */
const searchOf = (thing: { project?: Project }) => ({ project: placeOf(thing.project) });

/** A key that tells a user's thing from a project's thing of the same name. */
const keyOf = (thing: { name: string; project?: Project }) => `${thing.name}\n${placeOf(thing.project)}`;

/** A row's second line, E's .s. */
const second = (text?: string) => <span className="s">{text}</span>;

function WorkflowList() {
  const { data, error } = useQuery(workflowsQuery());
  return (
    <ListFrame kind="workflows" error={error}>
      {data?.map((row: WorkflowRow) => (
        <Link key={keyOf(row)} className="row plain" to="/workflows/$name" params={{ name: row.name }} search={searchOf(row)}>
          <span className="t">{row.name}</span>
          <span className="r">{row.project?.name ?? "every project"}</span>
          {second(row.description)}
        </Link>
      ))}
    </ListFrame>
  );
}

/** An agent's program and model, as "Claude Code, opus", or only the program when it has no model. */
const runsOn = (row: AgentRow) => (row.model ? `${programName(row.program)}, ${row.model}` : programName(row.program));

// E's New agent is a disabled button with its title. Here it is aria-disabled in a Tooltip, so it
// takes focus and shows its hint (decision 28), a click does nothing, and it has E's disabled look.
const newAgent = (
  <Hint text="Creating agents from the page comes later">
    <button type="button" className="btn" aria-disabled="true" style={DISABLED_BTN} onClick={(event) => event.preventDefault()}>
      <PlusIcon />
      New agent
    </button>
  </Hint>
);

function AgentList() {
  const { data, error } = useQuery(agentsQuery());
  return (
    <ListFrame kind="agents" error={error} action={newAgent}>
      {data?.map((row: AgentRow) => (
        <Link key={keyOf(row)} className="row" to="/agents/$name" params={{ name: row.name }} search={searchOf(row)}>
          <AvatarSvg spec={row.avatar} letter={row.name.charAt(0).toUpperCase()} size={20} />
          <span className="t">{row.name}</span>
          <span className="r">{runsOn(row)}</span>
          {second(row.description)}
        </Link>
      ))}
    </ListFrame>
  );
}

/** "used by a, b" with the agents that list the skill, or "no agent lists it". */
const usersOf = (row: SkillRow) => (row.usedBy.length ? `used by ${row.usedBy.map((agent) => agent.name).join(", ")}` : "no agent lists it");

function SkillList() {
  const { data, error } = useQuery(skillsQuery());
  return (
    <ListFrame kind="skills" error={error}>
      {data?.map((row: SkillRow) => (
        <Link key={keyOf(row)} className="row plain" to="/skills/$name" params={{ name: row.name }} search={searchOf(row)}>
          <span className="t">{row.name}</span>
          <span className="r">{usersOf(row)}</span>
          {second(row.description)}
        </Link>
      ))}
    </ListFrame>
  );
}

/** The distinct kinds of a server's configs, in the order a program reads them, as "stdio, http". */
const kindsOf = (row: McpRow) => [...new Set(row.configs.map((config) => config.kind))].join(", ");

function McpList() {
  const { data, error } = useQuery(mcpQuery());
  return (
    <ListFrame kind="mcp" error={error}>
      {data?.map((row: McpRow) => (
        // Decision 12: the kind and the masked address, where E shows a tool count.
        <Link key={row.name} className="row plain" to="/mcp/$name" params={{ name: row.name }}>
          <span className="t">{row.name}</span>
          <span className="r">{kindsOf(row)}</span>
          <span className="s">
            <span className="mono">{row.configs[0]?.address}</span>
          </span>
        </Link>
      ))}
    </ListFrame>
  );
}

/** The Build list at /<kind>. */
export function CatalogList({ kind }: { kind: ListKind }) {
  if (kind === "workflows") return <WorkflowList />;
  if (kind === "agents") return <AgentList />;
  if (kind === "skills") return <SkillList />;
  return <McpList />;
}
