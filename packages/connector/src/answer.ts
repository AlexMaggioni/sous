// The work of the helper, as a pure function: from the program's arguments, its stdin text and its
// environment to the answer it writes and its exit code. helper.ts reads them from the process.
// docs/features/triggers/DESIGN.md section 6.3 describes the helper.

import type { PollAnswer, ReceiveAnswer, ReportRequest, Settings } from "./protocol.js";

/** What every verb's function gets besides its request: each declared secret, by its name. */
interface WithSecrets {
  secrets: Record<string, string>;
}

export interface PollCall extends WithSecrets {
  settings: Settings;
  /** The cursor of the poll before, or null for a trigger's first poll. */
  cursor: string | null;
}

export interface ReceiveCall extends WithSecrets {
  settings: Settings;
  /** The webhook request's headers, with lower-case names. */
  headers: Record<string, string>;
  /** The raw body, as the sender sent it, to check its signature. */
  body: Buffer;
}

export interface ReportCall extends ReportRequest, WithSecrets {}

/** A connector, as its author writes it. Each verb it defines is a function. */
export interface ConnectorDefinition {
  name: string;
  version: string;
  /** The secrets it reads. Each must be in the environment for poll, receive and report. */
  secrets?: string[];
  poll?(call: PollCall): PollAnswer | Promise<PollAnswer>;
  receive?(call: ReceiveCall): ReceiveAnswer | Promise<ReceiveAnswer>;
  /** Sends the report. When it returns, the answer is `{ ok: true }`. */
  report?(call: ReportCall): unknown;
}

/** What the program was given. */
export interface ProgramInput {
  /** The program's arguments as process.argv gives them: the verb is the third. */
  argv: string[];
  /** The text the program read on stdin. */
  stdin: string;
  env: Record<string, string | undefined>;
}

/** What the program writes on stdout, as one JSON value, and its exit code. */
export interface ProgramOutput {
  answer: unknown;
  code: 0 | 1;
}

/**
 * Answers one call of a connector program. The rules:
 *
 * - The verb is argv[2]. describe is answered from the definition: its name, its version, its
 *   secrets and the verbs it defines, in the order poll, receive, report. describe reads no stdin
 *   and needs no secret.
 * - A verb that is not one of the protocol's, or one the definition lacks, is an error.
 * - The request is the stdin text as a JSON object. Text that is not JSON, or a request of the
 *   wrong shape for its verb, is an error. A request's settings default to `{}`, and a poll's
 *   cursor to null.
 * - Each declared secret comes from the environment. A secret missing or empty there is an error
 *   that names it, and the verb's function is not called.
 * - receive gets the headers with lower-case names and the body decoded from body64.
 * - The answer of poll and receive must pass checkAnswer, so each delivery has the shape of 4.1.
 *   report answers `{ ok: true }` once its function returns.
 * - An error, including one the verb's function throws, answers `{ error: "<sentence>" }` with
 *   exit code 1. Every other answer exits with 0.
 */
export async function answerCall(definition: ConnectorDefinition, input: ProgramInput): Promise<ProgramOutput> {
  void definition;
  void input;
  throw new Error("answerCall is not built yet.");
}
