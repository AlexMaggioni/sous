// The commands that act on a run: tell, approve, stop, resume and discard (design 10.1). The API
// answers each of them with {}, so the sentence a person reads comes from the run as it was before
// the call and from the event the call wrote. The MCP server gives the same sentences.

import type { ApproveRequest, TellRequest } from "@sous-run/sdk";
import type { Client } from "@sous-run/sdk/node";
import { oneRun, parse, Usage, valueOf } from "./args.js";
import { agentEntry, client } from "./home.js";
import { out } from "./show.js";
import type { Command } from "./runs.js";

/** What a run that is not at work adds to a message or a choice: it waits for a resume. */
function later(id: string, status: string, what: "message" | "choice"): string {
  return status === "running" || status === "waiting" || status === "queued" ? "" : ` Run ${id} is ${status}, so the ${what} waits for sous resume ${id}.`;
}

/** Sends a message to an entry of the run and gives the sentence: which entry got it, and whether it waits for a resume. */
export async function told(sous: Client, id: string, request: TellRequest): Promise<string> {
  const before = await sous.runs.get(id);
  const after = before.events.at(-1)?.seq ?? 0;
  await sous.runs.tell(id, request);
  const text = request.text.trim();
  const messages = (await sous.runs.events(id, { after })).filter((event) => event.kind === "tell" || event.kind === "answer");
  const sent = messages.find((event) => event.text === text) ?? messages[0];
  const entry = sent && "entry" in sent ? sent.entry : request.entry;
  return `Sent${entry !== undefined ? ` to ${entry}` : ""}.${later(id, before.status, "message")}`;
}

/** Picks an exit of the approval that waits and gives the sentence: the exit, the entry, and whether it waits for a resume. */
export async function approved(sous: Client, id: string, request: ApproveRequest): Promise<string> {
  const before = await sous.runs.get(id);
  const after = before.events.at(-1)?.seq ?? 0;
  await sous.runs.approve(id, request);
  const chose = (await sous.runs.events(id, { after })).find((event) => event.kind === "approved");
  const what = chose?.kind === "approved" ? `Chose the exit ${chose.exit} at ${chose.helper ?? chose.entry}.` : "Chose an exit.";
  return `${what}${later(id, before.status, "choice")}`;
}

/** Stops the run and gives the sentence of where it is after. */
export async function stopped(sous: Client, id: string): Promise<string> {
  await sous.runs.stop(id);
  return `Run ${id} is ${(await sous.runs.get(id)).status}.`;
}

/** Starts a worker for the run again and gives the sentence. */
export async function resumed(sous: Client, id: string, set: string[] = []): Promise<string> {
  await sous.runs.resume(id, set.length ? { set } : {});
  return `Run ${id} goes on.`;
}

/** Answers a question or steers a turn: tell <run> [<entry>] "<text>". An agent's own tell names the entry it came from. */
export const tell: Command = async (args) => {
  const parsed = parse(args, {});
  const [id, ...rest] = parsed.positionals;
  if (id === undefined || (rest.length !== 1 && rest.length !== 2)) throw new Usage('tell takes a run, an entry if you name one, and the message: tell <run> [<entry>] "<text>".');
  const by = agentEntry(id);
  const request: TellRequest = { text: rest.at(-1)!, ...(rest.length === 2 ? { entry: rest[0]! } : {}), ...(by !== undefined ? { by } : {}) };
  out(await told(await client(), id, request));
  return 0;
};

/** Picks an exit of the approval that waits: approve <run> [<entry>] [--exit <name>] [--note "<text>"]. */
export const approve: Command = async (args) => {
  const parsed = parse(args, { exit: true, note: true });
  const [id, ...rest] = parsed.positionals;
  if (id === undefined || rest.length > 1) throw new Usage('approve takes a run, and an entry if you name one: approve <run> [<entry>] [--exit <name>] [--note "<text>"].');
  const exit = valueOf(parsed, "exit");
  const note = valueOf(parsed, "note");
  const request: ApproveRequest = { ...(rest.length ? { entry: rest[0]! } : {}), ...(exit !== undefined ? { exit } : {}), ...(note !== undefined ? { note } : {}) };
  out(await approved(await client(), id, request));
  return 0;
};

/** Stops a run and keeps its folder and its sessions. */
export const stop: Command = async (args) => {
  const id = oneRun(parse(args, {}), "stop");
  out(await stopped(await client(), id));
  return 0;
};

/** Starts a run again after a stop, a failure, a kill or a block. --set changes a step's model or effort. */
export const resume: Command = async (args) => {
  const parsed = parse(args, { set: "many" });
  const id = oneRun(parsed, "resume");
  out(await resumed(await client(), id, parsed.lists.set ?? []));
  return 0;
};

/**
 * Deletes a run that does not run, with its worktree and its branch, then prints the lines sous
 * adds, such as a teardown script that failed (decision 104). The run's view, read before the
 * call, says what went with it.
 */
export const discard: Command = async (args) => {
  const id = oneRun(parse(args, {}), "discard");
  const sous = await client();
  const view = await sous.runs.get(id);
  const { notes } = await sous.runs.discard(id);
  const gone = view.place !== "worktree" ? "" : view.branch ? `, with its worktree and its branch ${view.branch}` : ", with its worktree";
  out([`Run ${id} is gone${gone}.`, ...notes].join("\n"));
  return 0;
};
