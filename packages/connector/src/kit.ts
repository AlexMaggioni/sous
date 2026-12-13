// The conformance kit of sous connectors, design section 6.4: `@sous-run/connector/kit`. It runs
// a connector program against its recorded cases, with no network, and answers a report of the
// seven checks. kit/folder.ts reads the folder, kit/program.ts runs the program, kit/replay.ts
// answers the program's requests from the recording, kit/cases.ts reads a case and kit/checks.ts
// judges what the program answered.

/** What runKit runs. */
export interface KitOptions {
  /** A connector folder: a package.json whose sousConnector field names the entry. */
  folder: string;
  /** The folder of the cases, one JSON file each. Defaults to `<folder>/recordings`. */
  recordings?: string;
  /** How long one call of the program may take before the kit kills it. Defaults to 60 seconds. */
  timeoutMs?: number;
}

/** passed, failed, or skipped when the connector lacks the verb the check is about. */
export type KitStatus = "passed" | "failed" | "skipped";

/** One of the seven checks of design 6.4. */
export interface KitCheck {
  /** Its number, 1 to 7. */
  check: number;
  /** The rule it checks, as a sentence. */
  rule: string;
  status: KitStatus;
  /** Each failure of the check, or why it was skipped. Empty when it passed. */
  sentences: string[];
}

/** One case of the recordings. */
export interface KitCase {
  /** The case's file name, such as `01-poll-first.json`. */
  file: string;
  /** The verb the case names, or "" when it names none. */
  verb: string;
  status: "passed" | "failed";
  /** Each failure of the case. Empty when it passed. */
  sentences: string[];
}

/** What runKit answers. */
export interface KitReport {
  /** True when nothing failed. */
  ok: boolean;
  /** The seven checks, in order. */
  checks: KitCheck[];
  /** The cases, in the order of their file names. */
  cases: KitCase[];
  /** Every failure, once each, as a sentence that starts with its case's file and its checks. */
  failures: string[];
}

/**
 * Runs the kit on a connector folder and its recordings, and answers the report. The rules:
 *
 * - It never throws for a connector's fault. A missing folder, package.json, entry or recordings
 *   folder is a failure with its sentence.
 * - It runs the program as the triggers part does: `node <entry> <verb>`, the request as JSON on
 *   stdin, one JSON answer on stdout, a time limit per call that kills the program's process
 *   group, and an environment of PATH, HOME, TMPDIR, LANG and the case's secrets. Each answer is
 *   checked with checkAnswer.
 * - Each case gets a replay server on 127.0.0.1, and settings.api is its address, over any value
 *   the case gives. The server answers each request with the first unused exchange of the same
 *   method and path (with its query), and a request the case lacks with 599. A request the case
 *   lacks, an exchange left unused, and a request body other than the exchange's fail the case.
 * - The cases run in the order of their file names. A case that is not valid fails with a
 *   sentence that names its file and its key, and does not run.
 * - The seven checks of design 6.4 run as their rules say. A case that fails as a whole, with an
 *   error answer, no answer, or a request the recording lacks, fails each check the case serves:
 *   a poll with no cursor checks 2 and 4, a poll from another case's cursor 2 and 5, a poll from
 *   a cursor text 2, a receive case that expects acceptance 2 and 6, one that expects refusal 6,
 *   and a report case 7.
 */
export async function runKit(options: KitOptions): Promise<KitReport> {
  throw new Error(`The kit is not built yet: ${options.folder}`);
}
