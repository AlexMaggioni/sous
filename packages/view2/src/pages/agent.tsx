import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { AgentView } from "../api/contract.ts";
import { agentQuery, placeOf, useShortPath } from "../api/queries.ts";
import { programName } from "../format.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { DISABLED_BTN, Hint } from "../ui/hint.tsx";
import { PlugIcon, RunIcon, SkillIcon } from "../ui/icons.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { AvatarBlock } from "./avatar-block.tsx";
import { isMissing, NoSuch, ReadFailed } from "./not-found.tsx";

// E's pageAgent (app.js:759-768): one agent, read as the user's or, with ?project, the project's.

/**
 * The Tools row (G13): the mono list of `allow`, or "all but" the mono list of `deny`, or "all"
 * when the file sets neither. With both, the allow list comes first and the deny list follows it.
 * The allow list leaves out mcp__<server> for each of `servers`, which the MCP servers row names:
 * sous adds those to the file's list, and E shows the file's list. An allow list of only those
 * shows as it is.
 */
function Tools({ tools, servers }: { tools: AgentView["tools"]; servers: readonly string[] }) {
  const own = tools?.allow?.filter((tool) => !servers.some((server) => tool === `mcp__${server}`));
  const listed = own?.length ? own : tools?.allow;
  const allow = listed?.length ? listed.join(", ") : undefined;
  const deny = tools?.deny?.length ? tools.deny.join(", ") : undefined;
  if (!allow && !deny) return <>all</>;
  return (
    <>
      {allow ? <span className="mono">{allow}</span> : "all"}
      {deny ? (
        <>
          {allow ? ", not " : " but "}
          <span className="mono">{deny}</span>
        </>
      ) : null}
    </>
  );
}

/**
 * The Skills row: a chip per skill of the file's skills line, linking to the skill of the agent's
 * project, or the user's with ?project=~. sous serve answers a project with no such skill with the
 * user's. With no line, every skill loads: "all" for Claude Code, and E's text for Codex (G13).
 */
function Skills({ agent }: { agent: AgentView }) {
  if (!agent.skills) return <>{agent.program === "codex" ? "all (Codex has no per-agent skill list)" : "all"}</>;
  if (agent.skills.length === 0) return <span className="muted">none</span>;
  return (
    <div className="chips">
      {agent.skills.map((skill) => (
        <Link key={skill} className="chip" to="/skills/$name" params={{ name: skill }} search={{ project: placeOf(agent.project) }}>
          <SkillIcon />
          {skill}
        </Link>
      ))}
    </div>
  );
}

/** The MCP servers row: a chip per server, linking to its one page, or "none". */
function Servers({ names }: { names: string[] }) {
  if (names.length === 0) return <span className="muted">none</span>;
  return (
    <div className="chips">
      {names.map((server) => (
        <Link key={server} className="chip" to="/mcp/$name" params={{ name: server }}>
          <PlugIcon />
          {server}
        </Link>
      ))}
    </div>
  );
}

/** Used by: each workflow with a member of this agent, linking to it with its ?project, or E's empty line. */
function UsedBy({ agent }: { agent: AgentView }) {
  return (
    <div className="sec">
      <h2>
        Used by <span className="n">{agent.usedBy.length}</span>
      </h2>
      <div className="rows">
        {agent.usedBy.length === 0 ? (
          <p className="muted">No workflow uses it yet. A team of agent names can still start it.</p>
        ) : (
          agent.usedBy.map((flow) => (
            <Link key={`${flow.name}\n${placeOf(flow.project)}`} className="row plain" to="/workflows/$name" params={{ name: flow.name }} search={{ project: placeOf(flow.project) }}>
              <span className="t">{flow.name}</span>
              <span className="r">{flow.description}</span>
            </Link>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * The agent's problems, as `sous check` names them, each with the failed icon. None shows no
 * section. A line's key is its place and its text, so two identical problems are two lines.
 */
function Check({ problems }: { problems: string[] }) {
  if (problems.length === 0) return null;
  return (
    <div className="sec">
      <h2>sous check</h2>
      {problems.map((problem, at) => (
        <div key={`${at}\n${problem}`} className="check-line">
          <RunIcon status="failed" />
          <span>{problem}</span>
        </div>
      ))}
    </div>
  );
}

/** E's agent page for a read agent: the head with a disabled Edit, the rows, Instructions, Used by and the check. */
function Agent({ agent, short }: { agent: AgentView; short: (path: string) => string }) {
  return (
    <div className="scroll">
      <div className="page narrow">
        <div className="head">
          <span className="h-av">
            <AvatarSvg spec={agent.avatar} letter={agent.name.charAt(0).toUpperCase()} size={36} />
          </span>
          <h1>{agent.name}</h1>
          <div className="actions">
            <Hint text="Editing from the page comes later">
              <button type="button" className="btn" aria-disabled="true" style={DISABLED_BTN} onClick={(event) => event.preventDefault()}>
                Edit
              </button>
            </Hint>
          </div>
        </div>
        {agent.description ? <p className="sub">{agent.description}</p> : null}
        <div className="sec">
          <dl className="kv wide">
            <dt>Avatar</dt>
            <dd>
              <AvatarBlock name={agent.name} avatar={agent.avatar} program={agent.program} line={agent.avatarLine} />
            </dd>
            <dt>Runs on</dt>
            <dd>{programName(agent.program)}</dd>
            <dt>Model</dt>
            <dd>{agent.model ?? "default"}</dd>
            <dt>Effort</dt>
            <dd>{agent.effort ?? "default"}</dd>
            <dt>Tools</dt>
            <dd>
              <Tools tools={agent.tools} servers={agent.mcpServers} />
            </dd>
            <dt>Skills</dt>
            <dd>
              <Skills agent={agent} />
            </dd>
            <dt>MCP servers</dt>
            <dd>
              <Servers names={agent.mcpServers} />
            </dd>
            <dt>File</dt>
            <dd className="mono">{short(agent.file)}</dd>
          </dl>
        </div>
        <div className="sec">
          <h2>Instructions</h2>
          <Markdown variant="doc" className="box">
            {agent.instructions ?? ""}
          </Markdown>
        </div>
        <UsedBy agent={agent} />
        <Check problems={agent.problems} />
      </div>
    </div>
  );
}

/** The page at /agents/$name[?project=<dir or ~>]. */
export function AgentPage({ name, project }: { name: string; project?: string }) {
  const read = useQuery(agentQuery(name, project));
  // The home folder loads beside the agent, so its File shows as ~/... from the first draw.
  const short = useShortPath();
  if (read.error) return isMissing(read.error) ? <NoSuch what="agent" /> : <ReadFailed error={read.error} />;
  if (!read.data) return null;
  return <Agent agent={read.data} short={short} />;
}
