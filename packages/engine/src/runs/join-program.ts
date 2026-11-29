// The program `sous join` opens: the step's own program, on the run's account, in the session's
// folder, with the step's model, effort, mode, system text and MCP servers. The cli runs it in the
// person's terminal. MCP servers that a script passed inline are not in the session's record, so
// the person's program opens without them.

import { sep } from "node:path";
import { createHarness, type Harness } from "@sous-run/harnesses";
import { runAccounts } from "../accounts.js";
import { envFor, harnessName, isHarness, lookupMcpServers, lookupSettings, stepModel } from "../agents.js";
import { programLookup } from "../programs.js";
import { toMcpServer } from "../steps/answer.js";
import { configName, loadConfig, loadSecrets, type HomePaths } from "./home.js";
import type { JoinTarget } from "./join.js";
import type { JoinProtocol } from "./join-endpoint.js";
import { loadRecord } from "./records.js";
import { Refusal } from "./refusal.js";

/** How to open a step's session by hand. */
export interface JoinProgram {
  /** The program's name, such as Claude Code. */
  name: string;
  path: string;
  args: string[];
  env: Record<string, string | undefined>;
  cwd: string;
  /** What the step had that the person's program opens without. */
  notes: string[];
  /** Whether the program shows the question its agent asked with its own tool when it opens the
   *  session. Codex shows only the prompt, then the turn interrupted. */
  showsAsked: boolean;
  /** The notes on what the person's own program config does to the session, which only the
   *  program can read, such as a configured MCP server named sous on Codex. A failed read is a note. */
  check(): Promise<string[]>;
}

/**
 * The program and its arguments for the person to step into `target`'s session. `write` saves a
 * text in a private file and gives its path, for an MCP config that holds secrets. `env` is the
 * person's environment, which the program opens with, on the run's account. A program sous cannot
 * find is refused with no_program. With `protocol`, the program gets sous's server at the
 * session's address and sous's lines, and the token goes in its environment alone.
 */
export function joinProgram(paths: HomePaths, target: JoinTarget, write: (name: string, text: string) => string, env: NodeJS.ProcessEnv, protocol?: JoinProtocol): JoinProgram {
  const { session } = target;
  const harness = session.backendId;
  if (!isHarness(harness)) {
    throw new Refusal("no_program", `the session of "${target.step}" runs on ${harness}, which sous cannot open by hand.`, "Join a step that runs on Claude Code or Codex.", null);
  }
  const config = loadConfig(paths);
  const program: Harness = createHarness(harness, programLookup(config, configName(paths))(harness));
  const found = program.find();
  if (!("path" in found)) {
    throw new Refusal("no_program", `sous found no ${harnessName(harness)} to open the session of "${target.step}" in: ${found.problem}`, `Install it, or set its path in ${configName(paths)}.`, "sous doctor");
  }
  const record = loadRecord(paths, target.runId);
  const account = record?.accounts ? runAccounts(paths, record.accounts)[harness] : undefined;
  const opened = envFor(harness, account, env);
  const notes: string[] = [];
  const mcpServers = [];
  if (session.mcp?.length && record) {
    const mcp = lookupMcpServers(lookupSettings(paths, record.projectDir, config, opened), { ...opened, ...loadSecrets(paths) });
    for (const name of session.mcp) {
      const server = mcp.find(name, harness)?.server;
      const converted = server && toMcpServer(server);
      if (converted && !("problem" in converted)) mcpServers.push(converted);
      else notes.push(`The MCP server "${name}" the step had is no longer in the config, so the session opens without it.`);
    }
  }
  const model = stepModel(target.model ?? session.model);
  const join = {
    sessionId: session.sessionId,
    cwd: session.cwd,
    ...(model ? { model } : {}),
    ...(session.effort ? { effort: session.effort } : {}),
    ...(session.mode ? { mode: session.mode } : {}),
    ...(session.instructions ? { instructions: session.instructions } : {}),
    ...(mcpServers.length ? { mcpServers } : {}),
    ...(protocol ? { protocol } : {}),
  };
  const args = program.joinArgs(join, write);
  // Each program asks whether to trust a folder it has not opened by hand. Claude Code's No closes
  // it. The run's scratch folder and its worktrees are folders sous made under its home.
  if (session.cwd.startsWith(`${paths.home}${sep}`)) {
    notes.push(
      harness === "claude"
        ? "Claude Code may ask whether you trust this folder. sous made it for the run, so answer yes. No closes Claude Code."
        : "Codex may ask whether you trust this folder. sous made it for the run, so trust it.",
    );
  }
  const programEnv = { ...opened, ...args.env };
  const check = async () => {
    try {
      return (await program.joinNotes?.(join, programEnv)) ?? [];
    } catch (error) {
      return [`sous could not read your ${harnessName(harness)} config to check it for a server named sous: ${error instanceof Error ? error.message : String(error)}`];
    }
  };
  return { name: harnessName(harness), path: found.path, args: args.args, env: programEnv, cwd: session.cwd, notes: [...notes, ...args.notes], showsAsked: harness === "claude", check };
}
