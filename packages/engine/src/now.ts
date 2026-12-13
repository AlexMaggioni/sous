// What an agent at work does now, as one line for a run's row (decision 95), such as "reading
// src/app.ts": its latest tool call or text in the turn that runs. Carried from liveLine in
// sous 0.2.0's packages/cli/src/api.ts.

import type { TranscriptLine } from "@sous-run/sdk";
import { plain } from "./markdown.js";

/** The text on one line, cut to `width` characters. */
function flat(text: string, width: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > width ? `${line.slice(0, width - 3)}...` : line;
}

/** What an agent wrote, on one line of at most `width` characters, its Markdown marks out. */
const gist = (text: string, width: number) => flat(plain(text), width);

/** What a tool call does, in a few words: the tool's name and the input that says the most. */
function toolSummary(line: TranscriptLine): { tool: string; what: string } {
  const tool = (line.toolName ?? "tool").replace(/^mcp__[^_]+__/, "");
  let input: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(line.text) as unknown;
    if (parsed && typeof parsed === "object") input = parsed as Record<string, unknown>;
  } catch {
    return { tool, what: flat(line.text, 120) };
  }
  // A handoff says to whom and what, and a start names the step and its task.
  const pair = (a: string, b: string) => (typeof input[a] === "string" && typeof input[b] === "string" ? `${input[a]}: ${input[b]}` : undefined);
  const said = pair("to", "message") ?? pair("name", "prompt") ?? input.message;
  if (typeof said === "string") return { tool, what: gist(said, 120) };
  for (const key of ["command", "file_path", "pattern", "path", "url", "query", "description", "to", "name", "prompt"]) {
    if (typeof input[key] === "string") return { tool, what: flat(input[key], 120) };
  }
  return { tool, what: "" };
}

/**
 * The verb of the now line for the common tools, before the input that says the most. Bash is also
 * the name Codex's shell commands carry (harnesses codex/protocol.ts). Any other tool reads
 * "using <tool>: <input>".
 */
const DOING: Record<string, string> = {
  Read: "reading",
  Write: "writing",
  Edit: "editing",
  MultiEdit: "editing",
  Bash: "running",
  Grep: "searching",
  Glob: "searching",
  WebFetch: "fetching",
  WebSearch: "searching the web for",
};

/** What an agent does now in turn `turn`, from the last lines of its entry's transcript. */
export function nowLine(lines: Array<TranscriptLine & { turn?: number }>, turn: number): string {
  const latest = lines.filter((line) => line.turn === turn && line.role !== "user" && (line.kind === "toolCall" || line.kind === "text") && line.text.trim()).at(-1);
  if (latest?.kind === "toolCall") {
    const { tool, what } = toolSummary(latest);
    const verb = Object.hasOwn(DOING, tool) ? DOING[tool] : undefined;
    if (verb && what) return `${verb} ${what}`;
    return what ? `using ${tool}: ${what}` : `using ${tool}`;
  }
  if (latest) return `writing: ${gist(latest.text, 160)}`;
  return "starting its turn";
}
