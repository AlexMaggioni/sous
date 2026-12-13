import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { AgentView } from "@sous-run/sdk";
import { agentQuery, projectCatalogQuery, useShortPath } from "../api/queries.ts";
import { programName } from "../format.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { DISABLED_BTN, Hint } from "../ui/hint.tsx";
import { FailedIcon, PlugIcon, SkillIcon } from "../ui/icons.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { AvatarBlock } from "./avatar-block.tsx";
import { isMissing, NoSuch, ReadFailed } from "./not-found.tsx";

// E's pageAgent (app.js:759-768): one agent of GET /agents/<name>, read as the user's or, with
// ?project, as a run in that project finds it: its own folders first, then the sous, Claude Code
// and Codex folders of the user. The page shows its avatar, where its file is, its harness, model,
// effort, tools, skills and MCP servers, its instructions, and the workflows that use it.

/**
 * The Tools row (G13): the mono list of `allow`, or "all but" the mono list of `deny`, or "all"
 * when the file sets neither. With both, the allow list comes first and the deny list follows it.
 * The allow list leaves out mcp__<server> for each of `servers`, which the MCP servers row names:
 * sous adds those to the file's list, and E shows the file's list. An allow list of only those
 * shows as it is.
 */
function Tools({ tools, servers }: { tools: AgentView["tools"]; servers: readonly string[] }) {
  const own = tools.allow.filter((tool) => !servers.some((server) => tool === `mcp__${server}`));
  const listed = own.length ? own : tools.allow;
  const allow = listed.length ? listed.join(", ") : undefined;
  const deny = tools.deny.length ? tools.deny.join(", ") : undefined;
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
 * The Skills row: a chip per skill of the file's skills line, linking to the skill as the page's
 * `place` finds it, its project's dir or ~ for the user's. The server answers a project with no
 * such skill with the user's. With no line, every skill loads: "all" for Claude Code, and E's text
 * for Codex (G13).
 */
function Skills({ agent, place }: { agent: AgentView; place: string }) {
  if (agent.skills.length === 0) return <>{agent.harness === "codex" ? "all (Codex has no per-agent skill list)" : "all"}</>;
  return (
    <div className="chips">
      {agent.skills.map((skill) => (
        <Link key={skill} className="chip" to="/skills/$name" params={{ name: skill }} search={{ project: place }}>
          <SkillIcon />
          {skill}
        </Link>
      ))}
    </div>
  );
}

/**
 * The MCP servers row: a chip per server, or "none". A server the catalog of `place` lists links to
 * its page there. Any other, such as one written in the agent's own file, is a name with no link,
 * since only a configured server has a page (decision 96).
 */
function Servers({ names, place, listed }: { names: string[]; place: string; listed: ReadonlySet<string> }) {
  if (names.length === 0) return <span className="muted">none</span>;
  return (
    <div className="chips">
      {names.map((server) =>
        listed.has(server) ? (
          <Link key={server} className="chip" to="/mcp/$name" params={{ name: server }} search={{ project: place }}>
            <PlugIcon />
            {server}
          </Link>
        ) : (
          <span key={server} className="chip">
            <PlugIcon />
            {server}
          </span>
        ),
      )}
    </div>
  );
}

/** Used by: each workflow of `usedBy` with its description, linking to it as `place` finds it, or the empty line. */
function UsedBy({ agent, place }: { agent: AgentView; place: string }) {
  return (
    <div className="sec">
      <h2>
        Used by <span className="n">{agent.usedBy.length}</span>
      </h2>
      <div className="rows">
        {agent.usedBy.length === 0 ? (
          <p className="muted">No workflow uses it yet.</p>
        ) : (
          agent.usedBy.map((flow) => (
            <Link key={flow.name} className="row plain" to="/workflows/$name" params={{ name: flow.name }} search={{ project: place }}>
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
          <FailedIcon />
          <span>{problem}</span>
        </div>
      ))}
    </div>
  );
}

/** E's agent page for a read agent: the head with a disabled Edit, the rows, Instructions, Used by and the check. */
function Agent({ agent, place, servers, short }: { agent: AgentView; place: string; servers: ReadonlySet<string>; short: (path: string) => string }) {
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
              <AvatarBlock name={agent.name} avatar={agent.avatar} harness={agent.harness} />
            </dd>
            <dt>File</dt>
            <dd className="mono">{short(agent.file)}</dd>
            <dt>Harness</dt>
            <dd>{programName(agent.harness)}</dd>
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
              <Skills agent={agent} place={place} />
            </dd>
            <dt>MCP servers</dt>
            <dd>
              <Servers names={agent.mcpServers} place={place} listed={servers} />
            </dd>
          </dl>
        </div>
        <div className="sec">
          <h2>Instructions</h2>
          <Markdown variant="doc" className="box">
            {agent.instructions}
          </Markdown>
        </div>
        <UsedBy agent={agent} place={place} />
        <Check problems={agent.problems} />
      </div>
    </div>
  );
}

/** The page at /agents/$name[?project=<dir or ~>]. */
export function AgentPage({ name, project }: { name: string; project?: string }) {
  const place = project ?? "~";
  const read = useQuery(agentQuery(name, project));
  // The catalog of the place says which MCP servers have a page. The page waits for it, so a chip
  // shows as a link or a name from the first draw. A failed read leaves every chip a name.
  const catalog = useQuery(projectCatalogQuery(place === "~" ? undefined : place));
  // The home folder loads beside the agent, so its File shows as ~/... from the first draw.
  const short = useShortPath();
  if (read.error) return isMissing(read.error) ? <NoSuch what="agent" /> : <ReadFailed error={read.error} />;
  if (!read.data || catalog.isPending) return null;
  const servers = new Set((catalog.data?.mcp ?? []).map((row) => row.name));
  return <Agent agent={read.data} place={place} servers={servers} short={short} />;
}
