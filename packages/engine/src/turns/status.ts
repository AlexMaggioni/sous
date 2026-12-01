// What a turn's status is. A step that runs until "done" gets one flat object per turn, from the
// session's report to sous: its status, its result and its message. Nothing here does I/O.

/** The turn sous sends after "working", and after the person leaves a session they stepped into. */
export const CONTINUE_PROMPT = "Continue the task.";

/** The row of a turn the person stepped into with `sous join`: the agent is still working, so the
 *  step sends its next turn once the person leaves the session. */
export const JOINED = { status: "working", result: null, message: "The person stepped in." } as const;

/** True for a turn after which the session was the person's: one that asked, or that the person
 *  stepped into. The next turn may then end on the person's report and send nothing. */
export function handedOver(value: unknown): boolean {
  const { status, message } = (value ?? {}) as { status?: unknown; message?: unknown };
  return status === "question" || (status === JOINED.status && message === JOINED.message);
}

/** What a turn says of its task. */
export type TurnStatusName = "done" | "working" | "question";

/** A turn's answer, read. */
export interface TurnStatus {
  status: TurnStatusName;
  /** The answer when the status is "done". The steps module checks it against the step's schema. */
  result: unknown;
  /** What is left, or the question for the person. */
  message: string | null;
}

/**
 * A turn's value as `{ status, result, message }`, or undefined when it is not one: not an
 * object, a field missing, a status not one of the three, or a message neither a string nor null.
 * It does not check `result` against the step's schema. Other fields are dropped.
 */
export function readStatus(value: unknown): TurnStatus | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const fields = value as Record<string, unknown>;
  if (!("result" in fields)) return undefined;
  const { status, result, message } = fields;
  if (!STATUSES.has(status)) return undefined;
  if (message !== null && typeof message !== "string") return undefined;
  return { status: status as TurnStatusName, result, message };
}

const STATUSES = new Set<unknown>(["done", "working", "question"]);

/**
 * A turn's answer as a person reads it, or undefined for any other value. A status answer gives
 * its status, then its result when done or its message otherwise: "done: 42", "working: the
 * tests are left". A room turn's report gives its status, then the decider's decision and who
 * speaks next when it has them. An older sous's room turn gives one line per message, then "done",
 * its decision and who speaks next when it has them. A JSON text is read first, as a saved run's
 * turn may have given the answer as its text.
 */
export function answerWords(value: unknown): string | undefined {
  const answer = typeof value === "string" ? parsed(value) : value;
  const room = roomReport(answer);
  if (room !== undefined) return room;
  const status = readStatus(answer);
  if (status) {
    const said = status.status === "done" ? status.result : status.message;
    return said === null || said === undefined || said === "" ? status.status : `${status.status}: ${inWords(said)}`;
  }
  if (answer === null || typeof answer !== "object") return undefined;
  const { messages, done, decision, next } = answer as Record<string, unknown>;
  if (!Array.isArray(messages) || typeof done !== "boolean") return undefined;
  const lines = messages.map((message) => {
    const { to, text } = (message ?? {}) as { to?: unknown; text?: unknown };
    return `to ${typeof to === "string" ? to : "all"}: ${inWords(text)}`;
  });
  if (!lines.length) lines.push("says nothing");
  if (done) lines.push("done");
  if (decision !== null && decision !== undefined) lines.push(`decision: ${inWords(decision)}`);
  if (typeof next === "string") lines.push(`next: ${next}`);
  return lines.join("\n");
}

const inWords = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

/** The value of a text that is one JSON object, else undefined. */
function parsed(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/**
 * A room turn's value in words (room/room.ts): a member's `{ status }`, or the decider's
 * `{ status, result: { decision, next } }`, done or working. Undefined for any other value.
 */
function roomReport(answer: unknown): string | undefined {
  if (answer === null || typeof answer !== "object" || Array.isArray(answer)) return undefined;
  const { status, ...rest } = answer as Record<string, unknown>;
  if (status !== "done" && status !== "working") return undefined;
  const keys = Object.keys(rest);
  if (keys.length === 0) return status;
  if (keys.length !== 1 || keys[0] !== "result") return undefined;
  const result = rest["result"];
  if (result === null || typeof result !== "object" || Array.isArray(result)) return undefined;
  const fields = result as Record<string, unknown>;
  if (Object.keys(fields).sort().join(",") !== "decision,next") return undefined;
  const { decision, next } = fields;
  return [status, ...(decision === null || decision === undefined ? [] : [`decision: ${inWords(decision)}`]), ...(typeof next === "string" ? [`next: ${next}`] : [])].join("\n");
}

/**
 * A say call's arguments in words: whom the message goes to, "all" or the labels it names, then
 * its text, as "to gpt, mediator: And you?". Takes the arguments or their JSON text. Undefined
 * when they hold no text.
 */
export function sayWords(value: unknown): string | undefined {
  const args = typeof value === "string" ? parsed(value) : value;
  if (args === null || typeof args !== "object") return undefined;
  const { to, text } = args as { to?: unknown; text?: unknown };
  if (typeof text !== "string") return undefined;
  const named = Array.isArray(to) ? to.filter((label): label is string => typeof label === "string").join(", ") : "all";
  return `to ${named}: ${text}`;
}
