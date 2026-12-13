// The connector runner's call layer, design 6.1. A call runs `node <entry> <verb>`, writes the
// request as JSON on stdin, and reads one JSON answer on stdout. Lanes keep one call at a time per
// key. Ticket 11b keys them by trigger and wires the calls into the triggers part.

import type { Answers, Requests, Verb } from "@sous-run/connector";

/** How long a call may take before sous kills it, in milliseconds. */
export const CALL_LIMIT_MS = 60_000;

/** The names of the server's environment a connector gets, besides the trigger's secrets. */
export const BASE_NAMES = ["PATH", "HOME", "TMPDIR", "LANG"] as const;

/**
 * The environment of a connector program: PATH, HOME, TMPDIR and LANG from the base, the ones it
 * has, and each of the trigger's named secrets. No other name of the base is kept.
 */
export function connectorEnv(base: Record<string, string | undefined>, secrets: Record<string, string>): Record<string, string> {
  void base;
  void secrets;
  throw new Error("connectorEnv is not built yet.");
}

export interface ConnectorCall<V extends Verb> {
  /** The absolute path of the connector's entry file. */
  entry: string;
  verb: V;
  request: Requests[V];
  /** The program's whole environment, as connectorEnv builds it. */
  env: Record<string, string>;
  /** The name the sentences give the connector. Defaults to the entry's path. */
  name?: string;
  /** Defaults to CALL_LIMIT_MS. */
  timeoutMs?: number;
}

/**
 * Runs one call of a connector program and gives its checked answer. The rules:
 *
 * - The program runs as `process.execPath <entry> <verb>`, in its own process group, with exactly
 *   `env` as its environment. The request goes on stdin as JSON. A program that exits before it
 *   reads stdin, as describe may, makes the write fail with EPIPE. The call then answers from what
 *   the program wrote, and nothing throws past it.
 * - At the limit the call kills the program's whole process group, so every process it started
 *   ends too, and fails with a sentence that names the connector, the verb and the limit.
 * - Exit code 0: stdout must be one JSON value that passes checkAnswer for the verb. Stdout that is
 *   not one JSON value fails with a sentence, and a wrong answer fails with checkAnswer's problems.
 * - Another exit code: an `{ error }` answer fails with the connector's sentence. Without one, the
 *   call fails with the exit code and the last 2 KB of stderr.
 * - The program's stderr reaches no failure other than the last one.
 *
 * Every failure is an Error whose message is a sentence that names the connector and the verb.
 */
export function callConnector<V extends Verb>(call: ConnectorCall<V>): Promise<Answers[V]> {
  void call;
  return Promise.reject(new Error("callConnector is not built yet."));
}

/**
 * One call at a time per key. `run(key, fn)` starts fn only once the key's call before it has
 * settled, whatever its result, and gives fn's result. Calls on different keys run together.
 */
export class Lanes {
  /** Whether a call on the key has started or waits to start and has not settled. */
  busy(key: string): boolean {
    void key;
    throw new Error("Lanes is not built yet.");
  }

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    void key;
    void fn;
    return Promise.reject(new Error("Lanes is not built yet."));
  }
}
