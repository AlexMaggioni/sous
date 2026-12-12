import type { AgentRow, AgentView } from "@sous-run/sdk";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { agentQuery, projectCatalogQuery, skillQuery, useShortPath } from "../api/queries.ts";
import { programName } from "../format.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { isMissing, NoSuch, ReadFailed } from "./not-found.tsx";

// E's pageSkill (app.js:779-783): one skill of GET /skills/<name>, read as the user's or, with
// ?project, as a run in that project finds it. It shows the skill's description, its File as
// served (G15), the program whose folder holds it, and Used by. Unlike E (G10), the owner asked to
// see the body: SKILL.md's text after its front matter shows under Instructions, rendered as a
// Markdown document. The skill folder's other files do not show.

/**
 * The agents a run at `place`, a project's dir or ~, finds that `uses` says use the thing, such as
 * a skill their file lists. It reads the agents of GET /catalog, then each agent's GET
 * /agents/<name>, and answers undefined until they have all come. An agent whose read failed
 * counts as not using it. The skill page and the MCP page share it.
 */
export function useUsedBy(place: string, uses: (agent: AgentView) => boolean): AgentRow[] | undefined {
  const rows = useQuery(projectCatalogQuery(place)).data?.agents;
  const views = useQueries({ queries: (rows ?? []).map((row) => agentQuery(row.name, place)) });
  if (!rows || views.some((view) => view.isPending)) return undefined;
  return rows.filter((_, at) => {
    const view = views[at]?.data;
    return view !== undefined && uses(view);
  });
}

/**
 * E's chips of the agents that list a skill or an MCP server, each a link to the agent's page at
 * `place` with its 18 px avatar and its name, or `none` in muted text when no agent does. Until the
 * agents have come, it shows nothing.
 */
export function UsedByChips({ agents, place, none }: { agents: AgentRow[] | undefined; place: string; none: string }) {
  if (!agents) return null;
  if (agents.length === 0) return <span className="muted">{none}</span>;
  return (
    <div className="chips">
      {agents.map((agent) => (
        <Link key={agent.name} className="chip" to="/agents/$name" params={{ name: agent.name }} search={{ project: place }}>
          <AvatarSvg spec={agent.avatar} letter={agent.name.charAt(0).toUpperCase()} size={18} />
          {agent.name}
        </Link>
      ))}
    </div>
  );
}

/** The page at /skills/$name[?project=<dir or ~>]. */
export function SkillPage({ name, project }: { name: string; project?: string }) {
  const place = project ?? "~";
  const read = useQuery(skillQuery(name, project));
  const short = useShortPath();
  const usedBy = useUsedBy(place, (agent) => agent.skills.includes(name));
  if (read.error) return isMissing(read.error) ? <NoSuch what="skill" /> : <ReadFailed error={read.error} />;
  const skill = read.data;
  if (!skill) return null;
  return (
    <div className="scroll">
      <div className="page narrow">
        <div className="head">
          <h1>{skill.name}</h1>
        </div>
        {skill.description ? <p className="sub">{skill.description}</p> : null}
        <div className="sec">
          <dl className="kv wide">
            <dt>File</dt>
            <dd className="mono">{short(skill.file)}</dd>
            <dt>Harness</dt>
            <dd>{programName(skill.harness)}</dd>
            <dt>Used by</dt>
            <dd>
              <UsedByChips agents={usedBy} place={place} none="No agent lists it. Agents with every skill, such as Codex ones, still load it." />
            </dd>
          </dl>
        </div>
        {skill.body.trim() ? (
          <div className="sec">
            <h2>Instructions</h2>
            <Markdown variant="doc" className="box">
              {skill.body}
            </Markdown>
          </div>
        ) : null}
      </div>
    </div>
  );
}
