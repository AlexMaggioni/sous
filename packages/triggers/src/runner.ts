// The connector runner's call layer, design 6.1. A call runs the connector program through
// runConnector of @sous-run/connector, which starts it by the protocol's process rules, and turns
// what it answers into sous's sentences, with the trigger's secrets masked. Lanes keep one call
// at a time per key. Ticket 11b keys them by trigger and wires the calls into the triggers part.

import { connectorEnv, runConnector, type Answers, type ProgramRun, type Requests, type Verb } from "@sous-run/connector";

export { connectorEnv };

/** How long the doctor and the reports wait for a connector's describe, in milliseconds. */
export const DESCRIBE_LIMIT_MS = 10_000;

export interface ConnectorCall<V extends Verb> {
  /** The absolute path of the connector's entry file. */
  entry: string;
  verb: V;
  request: Requests[V];
  /** The program's whole environment, as connectorEnv builds it. */
  env: Record<string, string>;
  /** The name the sentences give the connector. Defaults to the entry's path. */
  name?: string;
  /** Left out, runConnector's own limit of 60 seconds. */
  timeoutMs?: number;
  /** Values no failure's sentence may hold, such as the trigger's secrets. Each reads ***. */
  mask?: string[];
}

/**
 * Runs one call of a connector program and gives its checked answer. runConnector starts the
 * program, stops it at the limit or past 8 MB of stdout, and judges its exit and its answer, by
 * the rules of design 6.1. The rules of this layer:
 *
 * - Exit code 0: stdout must be one JSON value that passes checkAnswer for the verb. Stdout that is
 *   not one JSON value fails with a sentence, and a wrong answer fails with checkAnswer's problems.
 * - Another exit code, or a signal: an `{ error }` answer fails with the connector's sentence.
 *   Without one, the call fails with the exit code or the signal and the last 2 KB of stderr,
 *   where each value of `mask` reads ***. The call masks before it cuts, so no part of a value
 *   the cut falls inside is kept.
 * - The program's stderr reaches no failure other than the last one.
 *
 * Every failure is an Error whose message is a sentence that names the connector and the verb, in
 * which each value of `mask` reads ***: the connector's own error, checkAnswer's problems and stderr.
 */
export async function callConnector<V extends Verb>(call: ConnectorCall<V>): Promise<Answers[V]> {
  const mask = call.mask ?? [];
  const ran = await runConnector({
    entry: call.entry,
    verb: call.verb,
    request: call.request,
    env: call.env,
    ...(call.timeoutMs === undefined ? {} : { timeoutMs: call.timeoutMs }),
    stderrChars: STDERR_TAIL + Math.max(0, ...mask.map((value) => value.length)),
  });
  if (ran.outcome === "answer") return ran.answer as Answers[V];
  throw new Error(masked(sentenceOf(`The connector ${call.name ?? call.entry}`, call.verb, ran, mask), mask));
}

/** The text with each of the values replaced by ***, the longest first. */
export function masked(text: string, values: string[]): string {
  let out = text;
  for (const value of values.filter(Boolean).sort((a, b) => b.length - a.length)) out = out.split(value).join("***");
  return out;
}

/** The sentence of a call that gave no good answer, before it is masked as a whole. */
function sentenceOf(who: string, verb: Verb, ran: Exclude<ProgramRun, { outcome: "answer" }>, mask: string[]): string {
  switch (ran.outcome) {
    case "no-start":
      return `${who} could not start for its ${verb}: ${ran.why}`;
    case "time":
      return `${who} did not answer its ${verb} within ${duration(ran.limitMs)}, so sous stopped it.`;
    case "cap":
      return `${who} wrote more than ${ran.capBytes / MB} MB on stdout for its ${verb}, so sous stopped it.`;
    case "not-json":
      return `${who} answered its ${verb} with stdout that is not one JSON value.`;
    case "wrong":
      return `${who} gave a wrong answer to its ${verb}. ${ran.problems.join(" ")}`;
    case "error":
      return `${who} failed its ${verb}: ${ran.error}`;
    case "exit": {
      const ended = ran.code === null ? `was stopped by ${ran.signal}` : `exited with code ${ran.code}`;
      const tail = maskedTail(ran.stderr.text, ran.stderr.cut, mask).trim();
      return tail ? `${who} ${ended} on its ${verb}, with no error answer. Its stderr ends with: ${tail}` : `${who} ${ended} on its ${verb}, with no error answer and nothing on stderr.`;
    }
  }
}

/** How much of the end of stderr a failure keeps. */
const STDERR_TAIL = 2048;

/**
 * The last STDERR_TAIL characters of stderr, with each value of `mask` as ***. `read` is the end of
 * stderr the call kept, STDERR_TAIL characters plus the longest value, and `cut` tells whether
 * stderr was longer. Every value whose last character lies in the last STDERR_TAIL characters is
 * then whole in `read`. Only a value cut at the start of `read` is not, and it lies in the
 * characters before the last STDERR_TAIL + 1, which the tail leaves out.
 */
function maskedTail(read: string, cut: boolean, mask: string[]): string {
  const values = mask.filter(Boolean).sort((a, b) => b.length - a.length);
  const skip = cut && values.length ? values[0]!.length - 1 : 0;
  let text = "";
  for (let at = 0; at < read.length; ) {
    const value = values.find((one) => read.startsWith(one, at));
    if (at >= skip) text += value ? "***" : read[at];
    at += value ? value.length : 1;
  }
  return text.slice(-STDERR_TAIL);
}

const MB = 1024 * 1024;

/** A limit in milliseconds, in words. */
function duration(ms: number): string {
  const seconds = ms / 1000;
  return seconds === 1 ? "1 second" : `${seconds} seconds`;
}

/**
 * One call at a time per key. `run(key, fn)` starts fn only once the key's call before it has
 * settled, whatever its result, and gives fn's result. Calls on different keys run together.
 */
export class Lanes {
  /** Per key, a promise that settles, never rejecting, once the key's last call settles. */
  readonly #tails = new Map<string, Promise<void>>();

  /** Whether a call on the key has started or waits to start and has not settled. */
  busy(key: string): boolean {
    return this.#tails.has(key);
  }

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const before = this.#tails.get(key) ?? Promise.resolve();
    const result = before.then(() => fn());
    const tail = result.then(
      () => {},
      () => {},
    );
    this.#tails.set(key, tail);
    void tail.then(() => {
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    });
    return result;
  }
}
