// What sous prints of the API's answers: a run's line in the list, a run in full, what waits with
// the command that answers it, an event of the log, a line of a transcript and the end of a wait.
// It reads no file. Each function takes a view and gives text, and out, err and json print it.

import type { EventView, FrameView, RunRow, RunView, ShownStatus, TranscriptLine, WaitResult, Waits } from "@sous-run/sdk";

/** Prints a line to the output. */
export const out = (text: string): void => void process.stdout.write(`${text}\n`);
/** Prints a line to the errors. */
export const err = (text: string): void => void process.stderr.write(`${text}\n`);
/** Prints the API's answer as JSON on one line. */
export const json = (value: unknown): void => out(JSON.stringify(value));

/** The exit code of a wait, by the run's status when it returned. `running` and `queued` are a wait whose timeout passed. */
const EXIT: Record<ShownStatus, number> = { done: 0, failed: 1, interrupted: 1, waiting: 3, stopped: 4, running: 5, queued: 5, blocked: 6 };

/** How many events `status <run>` shows at its end. */
const LAST_EVENTS = 5;

/** The question sous asks about an entry, as the CLI shows it (decision 107). */
const sousAsks = (wait: Waits): string => `sous asks about ${wait.entry}: ${wait.text}`;

/** The line of what a run waits for: a question, or an approval with its exits. */
function waitLine(wait: Waits): string {
  if (wait.kind === "question") return wait.from === "sous" ? sousAsks(wait) : `${wait.entry} asks: ${wait.text}`;
  return `${wait.entry} needs approval: ${wait.text} Exits: ${(wait.exits ?? []).map((exit) => exit.name).join(", ")}.`;
}

/** The command that answers what waits. */
function answerLine(id: string, wait: Waits): string {
  if (wait.kind === "question") return `sous tell ${id} ${wait.entry} "<answer>"`;
  const exits = (wait.exits ?? []).map((exit) => exit.name).join("|");
  return `sous approve ${id} ${wait.entry}${exits ? ` [--exit ${exits}]` : ""} [--note "<text>"]`;
}

/** Whether a run needs the person: it waits for an answer or a choice, or it is blocked. */
const needsYou = (row: RunRow): boolean => row.waits.length > 0 || row.status === "blocked";

/** The runs in the order `status` lists them: what needs the person, then what runs, then the rest. */
export function listed(rows: RunRow[]): RunRow[] {
  const rank = (row: RunRow) => (needsYou(row) ? 0 : row.status === "running" ? 1 : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/** What `status` prints of the runs. */
export function listText(rows: RunRow[]): string {
  if (!rows.length) return "No runs yet. Start one with sous run.";
  return listed(rows)
    .flatMap((row) => [
      `${row.id}  ${row.status.padEnd(11)}  ${row.title}${row.at.length ? `  at ${row.at.join(", ")}` : ""}`,
      ...row.waits.map((wait) => `  ${waitLine(wait)}`),
      ...(row.limit ? [`  ${row.limit.entry} waits for the usage limit until ${row.limit.until}`] : []),
    ])
    .join("\n");
}

/**
 * The lines of a frame's steps: each step with its state and its entries. With `tree`, the child
 * frames of each entry follow it, two spaces further in. A helper's frame starts with a line that
 * names it and says why its starter started it, and its steps go two spaces further in again.
 */
function stepLines(frame: FrameView, tree: boolean, depth = 1): string[] {
  const indent = "  ".repeat(depth);
  return frame.steps.flatMap((step) => {
    const entries = step.entries.map((entry) => `${entry.path} ${entry.state}`).join(", ");
    const line = `${indent}${step.id}  ${step.state}${entries ? `  (${entries})` : ""}`;
    const children = tree ? step.entries.flatMap((entry) => entry.frames.flatMap((child) => frameLines(child, depth + 1))) : [];
    return [line, ...children];
  });
}

/** The lines of a child frame under `status --tree`: a helper's line first, then the frame's steps. */
function frameLines(frame: FrameView, depth: number): string[] {
  if (frame.kind !== "helper") return stepLines(frame, true, depth);
  const name = frame.path.slice(frame.path.lastIndexOf("/~") + 2);
  return [`${"  ".repeat(depth)}helper ${name}${frame.why ? `: ${frame.why}` : ""}`, ...stepLines(frame, true, depth + 1)];
}

/** What `status <run>` prints: the run, its folder, where each step is, what waits with its command, how it ended and its last events. */
export function runText(view: RunView, tree: boolean): string {
  const lines = [`${view.id}  ${view.status}  ${view.title}`, `folder: ${view.folder}${view.branch ? ` (branch ${view.branch})` : ""}`];
  if (view.limit) lines.push(`${view.limit.entry} waits for the usage limit until ${view.limit.until}`);
  lines.push("", ...stepLines(view.frame, tree));
  for (const wait of view.waits) lines.push("", waitLine(wait), `  ${answerLine(view.id, wait)}`);
  if (view.result !== undefined) lines.push("", `result: ${view.result}`);
  if (view.reason !== undefined) lines.push("", `${view.status}: ${view.reason}`);
  const last = view.events.slice(-LAST_EVENTS);
  if (last.length) lines.push("", "last events:", ...last.map((event) => `  #${event.seq}  ${eventHead(event)}`));
  return lines.join("\n");
}

/** An event's entry as a whole path: its frame's path, then its own, unless it holds the frame already. */
function pathOf(event: EventView, entry: string): string {
  return event.frame && !entry.startsWith(`${event.frame}/`) ? `${event.frame}/${entry}` : entry;
}

/** The name of the helper whose frame path is `path`, such as scout for implement.1/~scout. */
const helperOfPath = (path: string): string => path.slice(path.lastIndexOf("/~") + 2);

/** What an event says, on one line. */
function eventHead(event: EventView): string {
  switch (event.kind) {
    case "entered":
      return `entered ${pathOf(event, event.entry)}${event.from !== undefined ? ` from ${pathOf(event, event.from)}, exit ${event.exit ?? ""}` : ""}`;
    case "handoff":
      return `handoff from ${pathOf(event, event.entry)} to ${event.to}, exit ${event.exit}`;
    case "refused":
      return `refused the ${event.why} of ${pathOf(event, event.entry)}`;
    case "script":
      return `script ${event.phase} ${event.command}${event.entry ? ` of ${pathOf(event, event.entry)}` : ""}, exit ${event.code} in ${event.ms} ms${event.changed ? ", the agent changed it" : ""}`;
    case "question":
      return event.from === "sous" ? `question from sous about ${pathOf(event, event.entry)} to ${event.to}` : `question from ${pathOf(event, event.entry)} to ${event.to}`;
    case "answer":
      return `answer to ${pathOf(event, event.entry)} by ${event.by}`;
    case "approval":
      return `approval at ${pathOf(event, event.entry)}${event.helper !== undefined ? ` to start the helper ${helperOfPath(event.helper)}` : ""}, exits ${event.exits.join(", ")}`;
    case "approved":
      return `approved ${event.helper !== undefined ? `the helper ${event.helper}` : pathOf(event, event.entry)}, exit ${event.exit}`;
    case "tell":
      return `tell to ${pathOf(event, event.entry)}${event.by !== undefined ? ` by ${event.by}` : ""}`;
    case "helper":
      return `helper ${event.name} of ${pathOf(event, event.entry)} ${event.what}`;
    case "blocked":
      return `blocked at ${pathOf(event, event.entry)}`;
    case "status":
      return `status ${event.status}`;
    case "note":
      return "note";
  }
}

/** What an event carries beyond its head, such as a message or a reason. */
function eventBody(event: EventView): string {
  switch (event.kind) {
    case "handoff":
      return [event.message, ...(event.artifacts.length ? [`artifacts: ${event.artifacts.join(", ")}`] : [])].join("\n");
    case "refused":
    case "question":
    case "answer":
    case "approval":
    case "tell":
    case "note":
      return event.text;
    case "approved":
      return event.note ?? "";
    case "script":
      return (event.problems ?? []).join("\n");
    case "helper":
      return event.why ?? "";
    case "blocked":
      return event.reason;
    case "status":
      return event.reason ?? "";
    case "entered":
      return "";
  }
}

/** An event in full, as `log` prints it: its number, its time and its head, then its body four spaces in. */
export function eventText(event: EventView): string {
  const body = eventBody(event);
  const indented = body ? `\n${body.split("\n").map((line) => (line ? `    ${line}` : "")).join("\n")}` : "";
  return `#${event.seq}  ${event.at}  ${eventHead(event)}${indented}`;
}

/** A line of a transcript, as `log --entry` prints it. */
export function transcriptText(line: TranscriptLine): string {
  const tool = line.toolName ?? "";
  const label =
    line.kind === "toolCall" ? `tool call ${tool}` : line.kind === "toolResult" ? `tool ${line.isError ? "error" : "result"} ${tool}` : line.kind === "error" ? "error" : line.role;
  return `[${label}${line.subagent ? ` in subagent ${line.subagent}` : ""}] ${line.text}`;
}

/** What `wait --json` prints of a run's view (design 7.5). */
export const waitResult = (view: RunView): WaitResult => ({
  id: view.id,
  status: view.status,
  ...(view.result !== undefined ? { result: view.result } : {}),
  ...(view.reason !== undefined ? { reason: view.reason } : {}),
  waits: view.waits,
  artifacts: view.artifacts,
  scripts: view.scripts,
});

/**
 * Whether a wait returns now: the run no longer runs or waits in the queue, or something in it
 * waits for the person while another entry is at work. When something waits and nothing is at work, nothing else can
 * move, so the worker is about to mark the run waiting (design 6.7), and the wait reads on until
 * it has.
 */
export const settled = (view: RunView): boolean => (view.status !== "running" && view.status !== "queued") || (view.status === "running" && view.waits.length > 0 && view.at.length > 0);

/** The exit code of a wait, and what it prints to the output or to the errors. */
export function waitOutcome(view: RunView): { code: number; out?: string; err?: string } {
  const id = view.id;
  if (view.status === "waiting" || (view.status === "running" && view.waits.length)) return { code: EXIT.waiting, out: view.waits.map(waitLine).join("\n") };
  switch (view.status) {
    case "done":
      return { code: EXIT.done, out: view.result ?? "" };
    case "running":
      return { code: EXIT.running, err: `Run ${id} still runs. The timeout passed.` };
    case "queued":
      return { code: EXIT.queued, err: `Run ${id} still waits for a slot. The timeout passed.` };
    case "interrupted":
      return { code: EXIT.interrupted, err: `Run ${id} was interrupted: its worker ended without writing how the run ended. sous resume ${id} goes on from where it was.` };
    default:
      return { code: EXIT[view.status], err: `Run ${id} ${view.status}: ${view.reason ?? ""}` };
  }
}
