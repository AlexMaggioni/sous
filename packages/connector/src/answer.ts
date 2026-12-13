// The work of the helper, as a pure function: from the program's arguments, its stdin text and its
// environment to the answer it writes and its exit code. helper.ts reads them from the process.
// docs/features/triggers/DESIGN.md section 6.3 describes the helper.

import { REPORT_STATUSES, VERBS, checkAnswer, checkDelivery } from "./protocol.js";
import type { DescribeAnswer, PollAnswer, ReceiveAnswer, ReportRequest, Settings } from "./protocol.js";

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
  try {
    return { answer: await answerVerb(definition, input), code: 0 };
  } catch (error) {
    return { answer: { error: sentenceOf(error) }, code: 1 };
  }
}

/** An error the helper raises, whose message is the sentence the program answers. */
class Refusal extends Error {}

/** The sentence of a thrown value. */
export function sentenceOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  const text = String(error);
  return text && text !== "[object Object]" ? text : "The connector failed with no message.";
}

const DEFINED = ["poll", "receive", "report"] as const;

/** The answer of one call. Throws a Refusal, or what the verb's function throws. */
async function answerVerb(definition: ConnectorDefinition, { argv, stdin, env }: ProgramInput): Promise<unknown> {
  const verb = argv[2];
  if (!verb) throw new Refusal(`Give a verb after the program: ${VERBS.join(", ")}.`);
  if (!(VERBS as readonly string[]).includes(verb)) throw new Refusal(`"${verb}" is not a verb of the protocol. The verbs are ${VERBS.join(", ")}.`);
  if (verb === "describe") {
    const answer: DescribeAnswer = {
      name: definition.name,
      version: definition.version,
      verbs: DEFINED.filter((name) => typeof definition[name] === "function"),
      secrets: [...(definition.secrets ?? [])],
    };
    return answer;
  }
  const defined = verb as (typeof DEFINED)[number];
  if (typeof definition[defined] !== "function") throw new Refusal(`The connector ${definition.name} has no verb ${verb}.`);
  const request = readRequest(stdin);
  const settings = request.settings ?? {};
  if (!isObject(settings)) throw new Refusal("The request's settings must be an object.");
  if (verb === "poll") {
    const cursor = request.cursor ?? null;
    if (cursor !== null && typeof cursor !== "string") throw new Refusal("The request's cursor must be text, or null for the first poll.");
    const secrets = readSecrets(definition, env);
    return checked("poll", await definition.poll!({ settings, cursor, secrets }));
  }
  if (verb === "receive") {
    const { headers, body } = readWebhook(request);
    const secrets = readSecrets(definition, env);
    return checked("receive", await definition.receive!({ settings, headers, body, secrets }));
  }
  const report = readReport(request, settings);
  const secrets = readSecrets(definition, env);
  await definition.report!({ ...report, secrets });
  return { ok: true };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The request, from the stdin text. */
function readRequest(stdin: string): Record<string, unknown> {
  let request: unknown;
  try {
    request = JSON.parse(stdin);
  } catch (error) {
    throw new Refusal(`The request on stdin is not JSON: ${sentenceOf(error)}`);
  }
  if (!isObject(request)) throw new Refusal("The request on stdin must be a JSON object.");
  return request;
}

/** Each declared secret, from the environment. A missing or empty one is named. */
function readSecrets(definition: ConnectorDefinition, env: ProgramInput["env"]): Record<string, string> {
  const names = definition.secrets ?? [];
  const missing = names.filter((name) => !env[name]);
  if (missing.length === 1) throw new Refusal(`The secret ${missing[0]} is not in the environment. Add it to the trigger's secrets.`);
  if (missing.length) throw new Refusal(`The secrets ${missing.join(", ")} are not in the environment. Add them to the trigger's secrets.`);
  return Object.fromEntries(names.map((name) => [name, env[name] as string]));
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** The headers, with lower-case names, and the raw body of a receive request. */
function readWebhook(request: Record<string, unknown>): { headers: Record<string, string>; body: Buffer } {
  const headers = request.headers ?? {};
  if (!isObject(headers) || Object.values(headers).some((value) => typeof value !== "string")) {
    throw new Refusal("The request's headers must be an object of text values.");
  }
  if (typeof request.body64 !== "string" || !BASE64.test(request.body64)) throw new Refusal("The request's body64 must be the body in base64.");
  return {
    headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value as string])),
    body: Buffer.from(request.body64, "base64"),
  };
}

/** The report request, checked. */
function readReport(request: Record<string, unknown>, settings: Settings): ReportRequest {
  const { item, delivery, status, text, run, link, results = {} } = request;
  const problems = checkDelivery(delivery);
  if (problems.length) throw new Refusal(`The request's delivery is wrong. ${problems.join(" ")}`);
  if (!(REPORT_STATUSES as readonly unknown[]).includes(status)) throw new Refusal(`The request's status must be one of ${REPORT_STATUSES.join(", ")}.`);
  if (typeof text !== "string") throw new Refusal("The request's text must be text.");
  if (typeof run !== "string" || !run) throw new Refusal("The request's run must be the run's id.");
  if (item !== undefined && typeof item !== "string") throw new Refusal("The request's item, when it has one, must be text.");
  if (link !== undefined && typeof link !== "string") throw new Refusal("The request's link, when it has one, must be text.");
  if (!isObject(results) || Object.values(results).some((value) => typeof value !== "string")) {
    throw new Refusal("The request's results must be an object of text values.");
  }
  return {
    settings,
    ...(item === undefined ? {} : { item }),
    delivery: delivery as ReportRequest["delivery"],
    status: status as ReportRequest["status"],
    text,
    run,
    ...(link === undefined ? {} : { link }),
    results: results as Record<string, string>,
  };
}

/** The answer of a verb, once it passes checkAnswer. */
function checked(verb: "poll" | "receive", answer: unknown): unknown {
  const problems = checkAnswer(verb, answer);
  if (problems.length) throw new Refusal(`The connector's ${verb} gave a wrong answer. ${problems.join(" ")}`);
  return answer;
}
