// The conformance kit of sous connectors, design section 6.4: `@sous-run/connector/kit`. It runs
// a connector program against its recorded cases, with no network, and answers a report of the
// seven checks. kit/folder.ts reads the folder, kit/program.ts runs the program, kit/replay.ts
// answers the program's requests from the recording, kit/cases.ts reads a case and kit/checks.ts
// judges what the program answered.

import { join } from "node:path";
import { checkAnswer } from "./protocol.js";
import { fromProblem, readCase } from "./kit/cases.js";
import type { Case, PollCase, ReceiveCase } from "./kit/cases.js";
import { deliveryProblems, firstDifference, withProof } from "./kit/checks.js";
import { readFolder, readRecordings } from "./kit/folder.js";
import { runProgram } from "./kit/program.js";
import { startReplay } from "./kit/replay.js";
import type { Replay } from "./kit/replay.js";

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
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const folder = readFolder(options.folder);
  if ("failure" in folder) return setupReport(folder.failure);
  const findings = new Findings();
  const run: Runner = (verb, request, secrets) => runProgram({ folder: options.folder, entry: folder.entry, verb, request, secrets }, timeoutMs);

  const described = await describeVerbs(run, findings);
  const listed = described?.verbs;
  const recordings = readRecordings(options.recordings ?? join(options.folder, "recordings"));
  if ("failure" in recordings) findings.add({ checks: [], text: recordings.failure });
  const files = "files" in recordings ? recordings.files : [];

  const cases: { file: string; verb: string }[] = [];
  const valid = new Map<string, Case>();
  for (const { file, text } of files) {
    const read = readCase(file, text);
    cases.push({ file, verb: read.verb });
    const problems = read.kase ? [fromProblem(read.kase, valid)].filter((one): one is string => one !== undefined) : read.problems;
    for (const problem of problems) findings.add({ file, checks: [], text: problem });
    if (read.kase && !problems.length) valid.set(file, read.kase);
  }
  const verbs = listed ?? [...new Set([...valid.values()].map((kase) => kase.verb))];

  const answered = new Map<string, Record<string, unknown>>();
  for (const kase of valid.values()) {
    if (listed && !listed.includes(kase.verb)) {
      findings.add({ file: kase.file, checks: [1], text: `The case uses ${kase.verb}, which describe does not list.` });
      continue;
    }
    for (const secret of Object.keys(kase.secrets)) {
      if (described && !described.secrets.includes(secret)) {
        findings.add({ file: kase.file, checks: [1], text: `The case gives the secret ${secret}, which describe does not list.` });
      }
    }
    await runCase(kase, { run, findings, answered });
  }
  needCases(verbs, [...valid.values()], findings);
  return report(findings, cases, verbs);
}

/** How long one call of the program may take, by default. */
const DEFAULT_TIMEOUT_MS = 60_000;

/** The rule of each check, design 6.4. */
const RULES: Record<number, string> = {
  1: "describe answers, and lists every verb the recordings use and every secret a case gives.",
  2: "Each delivery has the protocol's shape, and the deliveries match those expect lists by id, kind, item and each other key expect gives, in order and count.",
  3: "Each case run twice gives the same answer.",
  4: "A poll with no cursor answers a cursor, the one expect gives when it gives one.",
  5: "A poll from the cursor of an earlier case gives no delivery id that case gave.",
  6: "A receive case that expects acceptance is accepted with its proof and refused with one byte of the proof changed, and again with the proof left out, and each receive case gets the accept it expects.",
  7: "A report makes every exchange of its case, with the body the exchange gives, and answers ok.",
};

/** The verbs a check is about. A connector that lists none of them skips the check. */
const CHECK_VERBS: Record<number, string[]> = { 2: ["poll", "receive"], 4: ["poll"], 5: ["poll"], 6: ["receive"], 7: ["report"] };

/** One failure, with the case and the checks it belongs to. */
interface Finding {
  file?: string;
  checks: number[];
  text: string;
}

/** A list of numbers as words: "2", "2 and 4", "2, 4 and 6". */
function numbers(list: number[]): string {
  return list.length === 1 ? String(list[0]) : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/** A finding as its sentence, which starts with its case's file and its checks. */
function sentenceOf(finding: Finding): string {
  const { file, checks, text } = finding;
  const where = checks.length ? `check${checks.length > 1 ? "s" : ""} ${numbers(checks)}` : "";
  if (file) return where ? `${file}, ${where}: ${text}` : `${file}: ${text}`;
  return where ? `C${where.slice(1)}: ${text}` : text;
}

/** The failures of a run of the kit, each once, in the order they were found. */
class Findings {
  readonly list: (Finding & { sentence: string })[] = [];
  add(finding: Finding): void {
    const sentence = sentenceOf(finding);
    if (!this.list.some((one) => one.sentence === sentence)) this.list.push({ ...finding, sentence });
  }
}

/** One call of the program: a verb, its request and the secrets of its environment. */
type Runner = (verb: string, request: unknown, secrets: Record<string, string>) => ReturnType<typeof runProgram>;

/** What describe lists, or undefined when describe fails, with its failure in check 1. */
async function describeVerbs(run: Runner, findings: Findings): Promise<{ verbs: string[]; secrets: string[] } | undefined> {
  const result = await run("describe", {}, {});
  if ("failure" in result) {
    findings.add({ checks: [1], text: result.failure });
    return undefined;
  }
  const problems = checkAnswer("describe", result.answer);
  for (const problem of problems) findings.add({ checks: [1], text: `The connector's describe gave a wrong answer: ${problem}` });
  return problems.length ? undefined : (result.answer as { verbs: string[]; secrets: string[] });
}

/** The checks a case serves, which a failure of the whole case fails. */
function roleOf(kase: Case): number[] {
  if (kase.verb === "report") return [7];
  if (kase.verb === "receive") return kase.expect.accept ? [2, 6] : [6];
  if (kase.cursor === null) return [2, 4];
  return typeof kase.cursor === "string" ? [2] : [2, 5];
}

/** What runCase needs besides its case. */
interface Context {
  run: Runner;
  findings: Findings;
  /** The first answer of each poll case that gave one, by file name, for a case that starts from its cursor. */
  answered: Map<string, Record<string, unknown>>;
}

/** The request of a case, or undefined when it starts from a case that answered no cursor. */
function requestOf(kase: Case, api: string, context: Context): unknown {
  const settings = { ...kase.settings, api };
  if (kase.verb === "report") return { settings, ...kase.request };
  if (kase.verb === "receive") return { settings, ...withProof(kase, "good"), body64: Buffer.from(kase.body, "utf8").toString("base64") };
  if (kase.cursor === null || typeof kase.cursor === "string") return { settings, cursor: kase.cursor };
  const from = context.answered.get(kase.cursor.from);
  if (typeof from?.cursor !== "string") {
    context.findings.add({ file: kase.file, checks: [5], text: `The case starts from the cursor of ${kase.cursor.from}, which answered none.` });
    return undefined;
  }
  return { settings, cursor: from.cursor };
}

/** One run of a case on its replay server: the answer when it is good, after its failures. */
async function runOnce(kase: Case, request: unknown, replay: Replay, context: Context): Promise<Record<string, unknown> | undefined> {
  const role = roleOf(kase);
  const add = (text: string) => context.findings.add({ file: kase.file, checks: role, text });
  replay.load(kase.exchanges);
  const result = await context.run(kase.verb, request, kase.secrets);
  let answer: Record<string, unknown> | undefined;
  if ("failure" in result) add(result.failure);
  else {
    const problems = checkAnswer(kase.verb, result.answer);
    problems.forEach(add);
    if (!problems.length) answer = result.answer as Record<string, unknown>;
  }
  replay.problems().forEach(add);
  return answer;
}

/**
 * Runs a case twice on its own replay server, and judges it: check 3 compares the two answers,
 * and the first answer goes to its verb's checks. A receive case that expects acceptance runs a
 * third time with one byte of its proof changed.
 */
async function runCase(kase: Case, context: Context): Promise<void> {
  const replay = await startReplay();
  try {
    const request = requestOf(kase, replay.url, context);
    if (request === undefined) return;
    const first = await runOnce(kase, request, replay, context);
    const second = await runOnce(kase, request, replay, context);
    const add = (checks: number[], text: string) => context.findings.add({ file: kase.file, checks, text });
    if (first && second) {
      const difference = firstDifference(first, second);
      if (difference) add([3], `The case gave two different answers when run twice. They differ at ${difference}.`);
    } else if (first || second) {
      add([3], `The case gave an answer when run ${first ? "first" : "second"} and none when run ${first ? "second" : "first"}.`);
    }
    if (!first) return;
    if (kase.verb === "poll") judgePoll(kase, first, context);
    if (kase.verb === "receive") await judgeReceive(kase, first, replay, context);
  } finally {
    await replay.close();
  }
}

/** Checks 2, 4 and 5 on a poll's first answer. */
function judgePoll(kase: PollCase, answer: Record<string, unknown>, context: Context): void {
  const add = (checks: number[], text: string) => context.findings.add({ file: kase.file, checks, text });
  context.answered.set(kase.file, answer);
  const deliveries = answer.deliveries as Record<string, unknown>[];
  for (const problem of deliveryProblems(kase.expect.deliveries, deliveries)) add([2], problem);
  if (kase.expect.cursor !== undefined && kase.expect.cursor !== answer.cursor) {
    add([4], `expect gives the cursor ${JSON.stringify(kase.expect.cursor)}, and the connector answered ${JSON.stringify(answer.cursor)}.`);
  }
  if (typeof kase.cursor !== "object" || kase.cursor === null) return;
  const from = kase.cursor.from;
  const before = new Set((context.answered.get(from)?.deliveries as { id: string }[]).map((delivery) => delivery.id));
  for (const { id } of deliveries) {
    if (before.has(id as string)) add([5], `The poll from the cursor of ${from} gave the id ${JSON.stringify(id)} again, which that case gave before.`);
  }
}

/** Checks 2 and 6 on a receive case's first answer, and the run with its proof changed. */
async function judgeReceive(kase: ReceiveCase, answer: Record<string, unknown>, replay: Replay, context: Context): Promise<void> {
  const add = (checks: number[], text: string) => context.findings.add({ file: kase.file, checks, text });
  if (!kase.expect.accept) {
    if (answer.accept) add([6], "expect gives accept false, and the connector accepted the case.");
    return;
  }
  if (!answer.accept) {
    add([2, 6], `expect gives accept true, and the connector refused the case: ${String(answer.why)}`);
    return;
  }
  for (const problem of deliveryProblems(kase.expect.deliveries ?? [], answer.deliveries as unknown[])) add([2], problem);
  if (!kase.prove) {
    add([6], "The case expects accept true and gives no prove, so the kit cannot check that a changed proof is refused.");
    return;
  }
  for (const [form, words] of [["changed", "with one byte of its proof changed"], ["missing", "with its proof left out"]] as const) {
    const request = { settings: { ...kase.settings, api: replay.url }, ...withProof(kase, form), body64: Buffer.from(kase.body, "utf8").toString("base64") };
    replay.load([]);
    const result = await context.run("receive", request, kase.secrets);
    const said = `${words[0].toUpperCase()}${words.slice(1)}`;
    for (const problem of replay.problems()) add([6], `${said}: ${problem}`);
    if ("failure" in result) {
      add([6], `${said}: ${result.failure}`);
      continue;
    }
    const problems = checkAnswer("receive", result.answer);
    for (const problem of problems) add([6], `${said}: ${problem}`);
    if (!problems.length && (result.answer as { accept: boolean }).accept) add([6], `The connector accepted the case ${words}.`);
  }
}

/** The rules that a connector's recordings hold a case for each verb it lists that needs one. */
function needCases(verbs: string[], cases: Case[], findings: Findings): void {
  const need = (check: number, text: string) => findings.add({ checks: [check], text });
  const polls = cases.filter((kase): kase is PollCase => kase.verb === "poll");
  if (verbs.includes("poll")) {
    if (!polls.some((kase) => kase.cursor === null)) need(4, "The connector polls, and no poll case of the recordings starts with no cursor.");
    if (!polls.some((kase) => typeof kase.cursor === "object" && kase.cursor !== null)) {
      need(5, "The connector polls, and no poll case starts from the cursor of an earlier case.");
    }
  }
  if (verbs.includes("receive") && !cases.some((kase) => kase.verb === "receive" && kase.expect.accept)) {
    need(6, "The connector receives, and no receive case expects accept true.");
  }
  if (verbs.includes("report") && !cases.some((kase) => kase.verb === "report")) need(7, "The connector reports, and no case of the recordings is a report case.");
}

/** The report of a run of the kit, from its findings. */
function report(findings: Findings, cases: { file: string; verb: string }[], verbs: string[]): KitReport {
  const checks: KitCheck[] = Object.entries(RULES).map(([key, rule]) => {
    const check = Number(key);
    const sentences = findings.list.filter((one) => one.checks.includes(check)).map((one) => one.sentence);
    const about = CHECK_VERBS[check];
    if (sentences.length || !about || about.some((verb) => verbs.includes(verb))) {
      return { check, rule, status: sentences.length ? "failed" : "passed", sentences };
    }
    return { check, rule, status: "skipped", sentences: [`The connector does not list ${about.join(" or ")}, so the check does not apply.`] };
  });
  return {
    ok: findings.list.length === 0,
    checks,
    cases: cases.map(({ file, verb }) => {
      const sentences = findings.list.filter((one) => one.file === file).map((one) => one.sentence);
      return { file, verb, status: sentences.length ? "failed" : "passed", sentences };
    }),
    failures: findings.list.map((one) => one.sentence),
  };
}

/** The report when the kit cannot run the connector at all. */
function setupReport(failure: string): KitReport {
  return {
    ok: false,
    checks: Object.entries(RULES).map(([key, rule]) => ({ check: Number(key), rule, status: "skipped", sentences: ["The kit could not run the connector."] })),
    cases: [],
    failures: [failure],
  };
}
