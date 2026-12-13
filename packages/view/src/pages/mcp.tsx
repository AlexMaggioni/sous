import { useQuery } from "@tanstack/react-query";
import { mcpServerQuery, useShortPath } from "../api/queries.ts";
import { programName } from "../format.ts";
import { isMissing, NoSuch, ReadFailed } from "./not-found.tsx";
import { UsedByChips, useUsedBy } from "./skill.tsx";

// E's pageMcp (app.js:784-789): one MCP server of GET /mcp/<name>, read as the user's or, with
// ?project, as a run in that project finds it, without E's Tools row (decision 12). It shows its
// kind, its address with known credentials hidden, the file that names it, the program that reads
// that file, and the agents that list it.

/** The page at /mcp/$name[?project=<dir or ~>]. */
export function McpPage({ name, project }: { name: string; project?: string }) {
  const place = project ?? "~";
  const read = useQuery(mcpServerQuery(name, project));
  const short = useShortPath();
  const usedBy = useUsedBy(place, (agent) => agent.mcpServers.includes(name));
  if (read.error) return isMissing(read.error) ? <NoSuch what="server" /> : <ReadFailed error={read.error} />;
  const server = read.data;
  if (!server) return null;
  return (
    <div className="scroll">
      <div className="page narrow">
        <div className="head">
          <h1>{server.name}</h1>
        </div>
        <div className="sec">
          <dl className="kv wide">
            <dt>Kind</dt>
            <dd>{server.kind}</dd>
            <dt>Address</dt>
            <dd className="mono">{server.address}</dd>
            <dt>File</dt>
            <dd className="mono">{short(server.file)}</dd>
            <dt>Harness</dt>
            <dd>{programName(server.harness)}</dd>
            <dt>Used by</dt>
            <dd>
              <UsedByChips agents={usedBy} place={place} none="No agent lists it." />
            </dd>
          </dl>
        </div>
      </div>
    </div>
  );
}
