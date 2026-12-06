import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { AgentChip as Chip } from "../api/contract.ts";
import { placeOf, skillQuery, useShortPath } from "../api/queries.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { isMissing, NoSuch, ReadFailed } from "./not-found.tsx";

// E's pageSkill (app.js:779-783): one skill, read as the user's or, with ?project, the project's.
// It shows the skill's description, its File as served (G15) and Used by. Unlike E (G10), the
// owner asked to see the body: SKILL.md's text after its front matter shows under Instructions,
// rendered as a Markdown document. The skill folder's other files do not show.

/**
 * E's agentChip: a link to the agent's page with its 18 px avatar and its name. The link carries
 * ?project=<dir> for a project's agent, or ~ for the user's, so it opens that agent's page.
 */
function AgentChip({ chip }: { chip: Chip }) {
  return (
    <Link className="chip" to="/agents/$name" params={{ name: chip.name }} search={{ project: placeOf(chip.project) }}>
      <AvatarSvg spec={chip.avatar} letter={chip.name.charAt(0).toUpperCase()} size={18} />
      {chip.name}
    </Link>
  );
}

/**
 * E's chips of the agents that list a skill or an MCP server, or `none` in muted text when no
 * agent does. The skill page and the MCP page share it.
 */
export function UsedByChips({ chips, none }: { chips: Chip[]; none: string }) {
  if (chips.length === 0) return <span className="muted">{none}</span>;
  return (
    <div className="chips">
      {chips.map((chip) => (
        <AgentChip key={`${chip.name}\n${placeOf(chip.project)}`} chip={chip} />
      ))}
    </div>
  );
}

/** The page at /skills/$name[?project=<dir or ~>]. */
export function SkillPage({ name, project }: { name: string; project?: string }) {
  const read = useQuery(skillQuery(name, project));
  const short = useShortPath();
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
            <dt>Used by</dt>
            <dd>
              <UsedByChips chips={skill.usedBy} none="No agent lists it. Agents with every skill, such as Codex ones, still load it." />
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
