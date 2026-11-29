// The program's sandbox for a step with a kept-out list. The SDK's sandbox wraps only the shell and
// its children: the shell writes anywhere but the list, with no retry outside the sandbox, and its
// network stays open. Write, Edit and NotebookEdit get an Edit deny rule for each path instead.

import type { SandboxSettings } from "@anthropic-ai/claude-agent-sdk";
import type { Step } from "../types.js";

/** The sandbox option, the deny rules that go after the step's own, and the notes on entries left out. */
export interface ClaudeSandbox {
  sandbox: SandboxSettings;
  deny: string[];
  notes: string[];
}

/** An entry with "*" or "?" is a file pattern. Any other names a folder. */
const GLOB = /[*?]/;

/** One segment of an entry as a regular expression, "*" and "?" matching within the segment. */
function segment(part: string): RegExp {
  return new RegExp(`^${part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")}$`);
}

/** Whether the entry, a folder or a pattern, matches the path or a folder above it. */
function covers(entry: string, path: string): boolean {
  const parts = entry.split("/").filter(Boolean);
  const under = path.split("/").filter(Boolean);
  return parts.length <= under.length && parts.every((part, at) => segment(part).test(under[at]!));
}

/**
 * The sandbox for Step.sandbox, or undefined for a step with none, which runs as before:
 * - sandbox: enabled, failIfUnavailable, no unsandboxed retry, filesystem.denyWrite the kept-out
 *   entries, filesystem.allowWrite ["/"] so the shell keeps a hand-opened session's reach (deny
 *   wins over it), and every network domain. autoAllowBashIfSandboxed stays unset, so the
 *   permission mode, canUseTool and the PreToolUse hook decide each shell call as they do today.
 * - deny: Edit(/<abs>/**) for a folder and Edit(/<abs pattern>) for a file pattern. An absolute
 *   path in a rule takes a second slash.
 * - An entry that matches a path of allowWrite, or a folder above one, such as the home folder
 *   itself or "<home>/*" above the step's own folder, gets no rule and leaves denyWrite, since deny
 *   wins and the step must write that path. Each such entry gets a note.
 */
export function claudeSandbox(kept: Step["sandbox"]): ClaudeSandbox | undefined {
  if (!kept) return undefined;
  const notes: string[] = [];
  const denyWrite = kept.denyWrite.filter((entry) => {
    const held = kept.allowWrite.find((path) => covers(entry, path));
    if (held !== undefined) notes.push(`The kept-out entry ${entry} holds ${held}, which the step must write, so the sandbox leaves it writable.`);
    return held === undefined;
  });
  return {
    sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, filesystem: { denyWrite, allowWrite: ["/"] }, network: { allowedDomains: ["*"] } },
    deny: denyWrite.map((entry) => (GLOB.test(entry) ? `Edit(/${entry})` : `Edit(/${entry.replace(/\/+$/, "")}/**)`)),
    notes,
  };
}
