// The permission profile a step with a sandbox runs under on Codex (spike S3). A profile in the
// thread's config fails to load, so `codex app-server` gets it as -c flags, and the thread and
// turn then send no sandbox and no sandboxPolicy, which would override it.

import { dirname, sep } from "node:path";
import type { Step } from "../types.js";
import { DEFAULT_MODE, MODES, type Mode } from "./config.js";

/** What a step runs under: its mode's approvals, the sandbox when no profile runs, and the app-server's -c flags. */
export interface Permissions {
  mode: Mode;
  args: string[];
}

/**
 * Codex's approvals with sandbox_approval and request_permissions off, so Codex refuses an
 * escalation out of the profile itself. sous accepts every approval, so it would accept one.
 */
const GRANULAR: Mode["approvalPolicy"] = { granular: { sandbox_approval: false, rules: true, skill_approval: true, request_permissions: false, mcp_elicitations: true } };

/**
 * The step's mode, with a note for a mode Codex does not have, and the profile its sandbox gives.
 *
 * Without a sandbox, and in read-only, the step runs as before: no flags, and the mode's sandbox.
 * read-only writes nothing, requests included. Otherwise the profile sous names SOUS_HOME read and
 * each allowWrite path write. SOUS_HOME is the common parent of the denyWrite paths, which all
 * name sous's data folders and files in it. agent-full-access starts from :root write with the
 * network on, and its approvals stay never. workspace-write and agent extend :workspace, and take
 * the granular approvals.
 */
export function stepPermissions(step: Step, notes: string[]): Permissions {
  let name = DEFAULT_MODE;
  if (step.mode && MODES[step.mode]) name = step.mode;
  else if (step.mode) notes.push(`Codex has no mode ${step.mode}, so the step runs in ${DEFAULT_MODE} mode.`);
  const mode = MODES[name]!;
  if (!step.sandbox || name === "read-only") return { mode, args: [] };
  const filesystem: Record<string, string> = {};
  const home = commonParent(step.sandbox.denyWrite.map((path) => dirname(path)));
  if (home) filesystem[home] = "read";
  for (const path of step.sandbox.allowWrite) filesystem[path] = "write";
  const profile =
    name === "agent-full-access"
      ? { description: "sous step, full access but sous's data", filesystem: { ":root": "write", ...filesystem }, network: { enabled: true } }
      : { description: "sous step, workspace but sous's data", extends: ":workspace", filesystem };
  const args = ["-c", `default_permissions="sous"`, ...Object.entries(profile).flatMap(([key, value]) => ["-c", `permissions.sous.${key}=${toml(value)}`])];
  const approvalPolicy = name === "agent-full-access" ? mode.approvalPolicy : GRANULAR;
  return { mode: { approvalPolicy, approvalsReviewer: mode.approvalsReviewer }, args };
}

/** A string or a table of them as TOML, inline, with no spaces. */
function toml(value: string | boolean | object): string {
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  return `{${Object.entries(value).map(([key, inner]) => `${JSON.stringify(key)}=${toml(inner as string | boolean | object)}`).join(",")}}`;
}

/** The deepest folder that holds every one of the folders, or undefined for none. */
function commonParent(folders: string[]): string | undefined {
  const [first, ...rest] = folders.map((folder) => folder.split(sep));
  if (!first) return undefined;
  let length = first.length;
  for (const parts of rest) {
    let same = 0;
    while (same < length && parts[same] === first[same]) same++;
    length = same;
  }
  return first.slice(0, length).join(sep) || sep;
}
