// The arguments that open a step's Claude Code session by hand, in the program's own view.
// Claude Code finds a session by the folder it starts in, so the caller starts it in join.cwd.

import type { Harness } from "../types.js";
import { EFFORTS, MODES, mcpConfig } from "./run.js";

type JoinStep = Parameters<Harness["joinArgs"]>[0];

/** The note on a step's own server named sous, which sous's server replaces in a joined session. */
const SOUS_REPLACED = "sous runs its own MCP server named sous in this session, so the step's server sous does not run.";

/**
 * With a protocol, the session gets sous's server at the session's address, with its tools allowed
 * as on a step. The config file holds the header as `${SOUS_TOKEN}`, which Claude Code reads from
 * its environment, and the token goes in the env this returns, so no file or argument holds it.
 */
export function claudeJoinArgs(join: JoinStep, write: (name: string, text: string) => string): { args: string[]; notes: string[]; env?: Record<string, string> } {
  const args = ["--resume", join.sessionId];
  const notes: string[] = [];
  if (join.model) args.push("--model", join.model);
  if (join.effort) {
    if ((EFFORTS as string[]).includes(join.effort)) args.push("--effort", join.effort);
    else notes.push(`Claude Code has no effort ${join.effort}, so the model's default stays.`);
  }
  if (join.mode) {
    // The command line names the SDK's default mode manual.
    if ((MODES as string[]).includes(join.mode)) args.push("--permission-mode", join.mode === "default" ? "manual" : join.mode);
    else notes.push(`Claude Code has no permission mode ${join.mode}, so the user's default stays.`);
    if (join.mode === "bypassPermissions") args.push("--allow-dangerously-skip-permissions");
  }
  const { protocol } = join;
  const system = [join.instructions, protocol?.instructions].filter(Boolean).join("\n\n");
  if (system) args.push("--append-system-prompt", system);
  const servers: Record<string, unknown> = Object.fromEntries((join.mcpServers ?? []).map((server) => [server.name, mcpConfig(server)]));
  if (protocol) {
    if ("sous" in servers) notes.push(SOUS_REPLACED);
    servers.sous = { type: "http", url: protocol.url, headers: { Authorization: "Bearer ${SOUS_TOKEN}" }, alwaysLoad: true };
    args.push("--allowedTools", "mcp__sous");
  }
  // A file keeps the servers' env and headers out of the process list.
  if (Object.keys(servers).length) args.push("--mcp-config", write("mcp.json", JSON.stringify({ mcpServers: servers }, null, 2)));
  return protocol ? { args, notes, env: { SOUS_TOKEN: protocol.token } } : { args, notes };
}
