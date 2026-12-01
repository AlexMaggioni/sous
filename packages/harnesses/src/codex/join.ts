// The arguments that open a step's Codex thread by hand, with `codex resume`, in the program's own
// view. Codex reads each -c value as TOML, and a value that does not parse becomes a plain string.

import type { JsonValue } from "./generated/serde_json/JsonValue.js";
import type { Harness } from "../types.js";
import { configuredServers, DEFAULT_MODE, serverConfig, serverName, sousClash, sousServer } from "./config.js";
import { openServer } from "./run.js";

type JoinStep = Parameters<Harness["joinArgs"]>[0];

/** The note on a step's own server named sous, which sous's server replaces in a joined session. */
const SOUS_REPLACED = "sous runs its own MCP server named sous in this session, so the step's server sous does not run.";

/** The flags for each mode a step can name, as runCodex sets them on the thread. */
const MODE_FLAGS: Record<string, string[]> = {
  "read-only": ["-s", "read-only", "-a", "on-request"],
  "workspace-write": ["-s", "workspace-write", "-a", "on-request"],
  agent: ["--approve-for-me"],
  "agent-full-access": ["-s", "danger-full-access", "-a", "never"],
};

/** A TOML basic string. JSON escapes every control character but DEL, which TOML also forbids. */
function tomlString(text: string): string {
  return JSON.stringify(text).replace(/\x7f/g, "\\u007f");
}

/** A TOML key: bare when it can be, quoted otherwise. */
function tomlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : tomlString(key);
}

/** A TOML value on one line, with inline tables and arrays. */
function tomlValue(value: JsonValue): string {
  if (typeof value === "string") return tomlString(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(", ")}]`;
  if (value === null) return '""';
  const entries = Object.entries(value).filter((entry): entry is [string, JsonValue] => entry[1] !== undefined);
  return entries.length ? `{ ${entries.map(([key, item]) => `${tomlKey(key)} = ${tomlValue(item)}`).join(", ")} }` : "{}";
}

/**
 * With a protocol, sous's server joins the one table at the session's address. Its token goes in the
 * env this returns, which bearer_token_env_var names, so the command line holds no token.
 */
export function codexJoinArgs(join: JoinStep): { args: string[]; notes: string[]; env?: Record<string, string> } {
  const args = ["resume", join.sessionId, "-C", join.cwd];
  const notes: string[] = [];
  if (join.model) args.push("-m", join.model);
  if (join.effort) args.push("-c", `model_reasoning_effort=${tomlString(join.effort)}`);
  // A step that named no mode, or one Codex does not have, ran in the default mode, so the session
  // opens in it too.
  const flags = MODE_FLAGS[join.mode ?? DEFAULT_MODE];
  if (flags) args.push(...flags);
  else {
    args.push(...MODE_FLAGS[DEFAULT_MODE]!);
    notes.push(`Codex has no mode ${join.mode}, so the session opens in ${DEFAULT_MODE} mode, as the step ran.`);
  }
  const { protocol } = join;
  const developer = [join.instructions, protocol?.instructions].filter(Boolean).join("\n\n");
  if (developer) args.push("-c", `developer_instructions=${tomlString(developer)}`);
  const own = (join.mcpServers ?? []).filter((server) => !protocol || serverName(server.name) !== "sous");
  if (own.length < (join.mcpServers?.length ?? 0)) notes.push(SOUS_REPLACED);
  // One table for every server, so a name with a dot stays one key. -c splits a key path on dots.
  const servers: Record<string, JsonValue> = Object.fromEntries(own.map((server) => [serverName(server.name), serverConfig(server)]));
  if (own.length) {
    const names = Object.keys(servers).join(", ");
    notes.push(`Codex merges each MCP server ${names} into a configured server of the same name, which keeps the keys the step's server does not set.`);
    if (own.some((server) => (server.type === "stdio" ? server.env : server.headers))) {
      notes.push("Codex takes these MCP servers only on its command line, so their env and headers show in the process list.");
    }
  }
  if (protocol) servers.sous = sousServer(protocol.url);
  if (Object.keys(servers).length) args.push("-c", `mcp_servers=${tomlValue(servers)}`);
  return protocol ? { args, notes, env: { SOUS_TOKEN: protocol.token } } : { args, notes };
}

/**
 * The check a step runs on the person's own Codex config, for a session opened by hand with sous's
 * server: config/read in the session's folder, then a note when a configured server named sous
 * sets keys sous's does not. The step fails at its start on it. The person's program still opens,
 * so here it is a note.
 */
export async function codexJoinNotes(path: string, join: JoinStep, env: Record<string, string | undefined>): Promise<string[]> {
  if (!join.protocol) return [];
  const server = await openServer(path, env, join.cwd);
  try {
    const read = await server.request("config/read", { includeLayers: true, cwd: join.cwd });
    const extra = sousClash(configuredServers(read), join.protocol.url);
    if (!extra.length) return [];
    const keys = extra.map((key) => `"${key}"`).join(", ");
    return [`Your Codex config has an MCP server named sous that sets ${keys}, which sous's own server sous does not set. Codex merges the two, so sous's tools may not work in this session. Rename your server sous in your Codex config.`];
  } finally {
    await server.close();
  }
}
