import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { McpConfig } from "../api/contract.ts";
import { mcpServerQuery } from "../api/queries.ts";
import { isMissing, NoSuch, ReadFailed } from "./not-found.tsx";
import { UsedByChips } from "./skill.tsx";

// E's pageMcp (app.js:784-789): one MCP server with every config of that name, without E's Tools
// row (decision 12). Each config has its own dl, in the order sous serve sends them, and the
// agents that list the server are the last row of the last config's dl, once, as E's Used by sits
// in the dl with Secrets.

/** Where a config is read from: "user", "project web" or "local to web" (G14). */
function scopeOf(config: McpConfig): string {
  if (config.scope === "user" || !config.project) return config.scope;
  return config.scope === "project" ? `project ${config.project.name}` : `local to ${config.project.name}`;
}

/** A config's secrets as served, masked: its env lines K=v, then its header lines, or "none". */
function Secrets({ config }: { config: McpConfig }) {
  const lines = [...Object.entries(config.env), ...Object.entries(config.headers)];
  if (lines.length === 0) return <span className="muted">none</span>;
  return (
    <>
      {lines.map(([key, value], at) => (
        <div key={`${at}\n${key}`} className="mono">{`${key}=${value}`}</div>
      ))}
    </>
  );
}

/** One config's block: Kind, Address, Scope and Secrets, then `children`, such as Used by. */
function ConfigBlock({ config, children }: { config: McpConfig; children?: ReactNode }) {
  return (
    <div className="sec">
      <dl className="kv wide">
        <dt>Kind</dt>
        <dd>{config.kind}</dd>
        <dt>Address</dt>
        <dd className="mono">{config.address}</dd>
        <dt>Scope</dt>
        <dd>{scopeOf(config)}</dd>
        <dt>Secrets</dt>
        <dd>
          <Secrets config={config} />
        </dd>
        {children}
      </dl>
    </div>
  );
}

/** The page at /mcp/$name. */
export function McpPage({ name }: { name: string }) {
  const read = useQuery(mcpServerQuery(name));
  if (read.error) return isMissing(read.error) ? <NoSuch what="server" /> : <ReadFailed error={read.error} />;
  const server = read.data;
  if (!server) return null;
  return (
    <div className="scroll">
      <div className="page narrow">
        <div className="head">
          <h1>{server.name}</h1>
        </div>
        {server.configs.map((config, at) => (
          // The configs are a fixed list in the order served, so a config's place is its key.
          <ConfigBlock key={at} config={config}>
            {at === server.configs.length - 1 ? (
              <>
                <dt>Used by</dt>
                <dd>
                  <UsedByChips chips={server.usedBy} none="No agent lists it." />
                </dd>
              </>
            ) : null}
          </ConfigBlock>
        ))}
      </div>
    </div>
  );
}
