// The program's sandbox for a step with a kept-out list. The SDK's sandbox wraps only the shell and
// its children: the shell writes anywhere but the list, with no retry outside the sandbox, and its
// network stays open. Write, Edit and NotebookEdit get an Edit deny rule for each path instead.

import type { SandboxSettings } from "@anthropic-ai/claude-agent-sdk";
import type { Step } from "../types.js";

/** The sandbox option and the deny rules that go after the step's own. */
export interface ClaudeSandbox {
  sandbox: SandboxSettings;
  deny: string[];
}

/** An entry with "*" or "?" is a file pattern. Any other may name a file or a folder. */
const GLOB = /[*?]/;

/**
 * The sandbox for Step.sandbox, or undefined for a step with none, which runs as before:
 * - sandbox: enabled, failIfUnavailable, no unsandboxed retry, filesystem.denyWrite the kept-out
 *   entries, filesystem.allowWrite ["/"] so the shell keeps a hand-opened session's reach (deny
 *   wins over it), and every network domain. autoAllowBashIfSandboxed stays unset, so the
 *   permission mode, canUseTool and the PreToolUse hook decide each shell call as they do today.
 * - deny: Edit(/<abs pattern>) for a file pattern, and Edit(/<abs>) with Edit(/<abs>/**) for any
 *   other entry, since it may name a file or a folder. An absolute path in a rule takes a second
 *   slash.
 * checkStep has already failed a step whose entry covers a path of allowWrite.
 */
export function claudeSandbox(kept: Step["sandbox"]): ClaudeSandbox | undefined {
  if (!kept) return undefined;
  return {
    sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, filesystem: { denyWrite: kept.denyWrite, allowWrite: ["/"] }, network: { allowedDomains: ["*"] } },
    deny: kept.denyWrite.flatMap((entry) => {
      if (GLOB.test(entry)) return [`Edit(/${entry})`];
      const path = entry.replace(/\/+$/, "");
      return [`Edit(/${path})`, `Edit(/${path}/**)`];
    }),
  };
}
