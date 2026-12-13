// sous trigger and sous connector (triggers design 10). Each trigger command calls the triggers
// part through the server, with the SDK's client, for the project folder: the folder sous runs
// in, or --project. It prints the answer in short lines, the trigger's name first, or with --json
// as the call gave it. It never reads the home's triggers folder. --file reads a delivery from a
// JSON file here and sends it whole. sous connector check runs the conformance kit through the
// same part, on a folder it resolves from the folder sous runs in.

import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { ConnectorReport, DeliveryJson, TriggerLogLine, TriggerLogView, TriggerRow, TriggerTest, TriggerTestRequest } from "@sous-run/sdk";
import { parse, Usage, valueOf, type Parsed } from "./args.js";
import { client } from "./home.js";
import { json, out } from "./show.js";
import type { Command } from "./runs.js";

/** The project folder of a call: --project, read from the folder sous runs in, else that folder. */
const projectOf = (parsed: Parsed): string => resolve(valueOf(parsed, "project") ?? ".");

/** What `trigger list` prints of a row: its line, then the address of a trigger that takes webhooks, a clock's next minute, the problem and the last log line. */
function rowText(row: TriggerRow): string[] {
  const source = row.clock !== undefined ? `${row.source} ${row.clock}` : row.source;
  const lines = [`${row.name}  ${row.on ? "on" : "off"}  ${source}${row.workflow !== undefined ? `  workflow ${row.workflow}` : ""}`];
  if (row.address !== undefined) lines.push(`  address: ${row.address}`);
  if (row.next !== undefined) lines.push(`  next: ${row.next}`);
  if (row.problem !== undefined) lines.push(`  problem: ${row.problem}`);
  if (row.last) lines.push(`  last: ${row.last.at}  ${row.last.outcome}${row.last.run !== undefined ? `  run ${row.last.run}` : ""}`);
  return lines;
}

/** What `trigger test` prints: the outcome, the delivery, the workflow, the inputs, where the run would start, its title and each empty path. */
function testText(name: string, shown: TriggerTest): string {
  const outcome = shown.why !== undefined ? `${shown.outcome}: ${shown.why}` : `${shown.outcome}: a fire would ask for a run. A test starts nothing.`;
  const inputs = Object.entries(shown.inputs);
  const lines = [`${name}  ${outcome}`, `delivery: ${shown.delivery.id}`, `workflow: ${shown.workflow}`];
  lines.push(...(inputs.length ? ["inputs:", ...inputs.map(([key, value]) => (value ? `  ${key}: ${value}` : `  ${key}:`))] : ["inputs: none"]));
  lines.push(`from: ${shown.remote} at ${shown.branch ?? "its default branch"}`, `title: ${shown.title}`);
  if (shown.empty.length) lines.push(`empty: ${shown.empty.join(", ")}`);
  return lines.join("\n");
}

/** What `trigger fire` prints of the log line it made. */
function firedText(line: TriggerLogLine): string {
  return `${line.trigger}  ${line.outcome}${line.run !== undefined ? `  run ${line.run}` : ""}${line.why !== undefined ? `: ${line.why}` : ""}`;
}

/** What `trigger log` prints of a line: the time, the trigger, the delivery, the outcome, the run and its status now, then why. */
function logText(line: TriggerLogView): string[] {
  const parts = [line.at, line.trigger, line.delivery, line.outcome, line.run !== undefined ? `run ${line.run}` : undefined, line.run !== undefined ? line.status : undefined];
  const head = parts.filter((part) => part !== undefined).join("  ");
  return line.why !== undefined ? [head, `  ${line.why}`] : [head];
}

/** The one trigger's name of a command that takes one. */
function oneTrigger(parsed: Parsed, command: string): string {
  if (parsed.positionals.length !== 1) throw new Usage(`trigger ${command} takes one trigger's name.`);
  return parsed.positionals[0]!;
}

/** The most bytes the server takes in a call's body, and so the most a delivery file may hold. */
const FILE_LIMIT = 1024 * 1024;

/**
 * The call of test or fire, for the trigger and its delivery. A delivery from --file must fit in
 * the call's body with the project and the name, which the server would refuse without naming
 * the file.
 */
function replayOf(parsed: Parsed, command: string, name: string): TriggerTestRequest {
  const delivery = deliveryOf(parsed, command);
  const request: TriggerTestRequest = { project: projectOf(parsed), name, ...(delivery !== undefined ? { delivery } : {}) };
  const path = valueOf(parsed, "file");
  if (path !== undefined && Buffer.byteLength(JSON.stringify(request)) > FILE_LIMIT) {
    throw new Usage(`${path} is too large: with the project and the trigger's name, the call would be over 1 MB, the most the server takes.`);
  }
  return request;
}

/** The delivery of --delivery <id> or --file <path>, or none. A file holds a delivery as a JSON object of at most 1 MB. */
function deliveryOf(parsed: Parsed, command: string): TriggerTestRequest["delivery"] {
  const id = valueOf(parsed, "delivery");
  const path = valueOf(parsed, "file");
  if (id !== undefined && path !== undefined) throw new Usage(`trigger ${command} takes --delivery or --file, not both.`);
  if (path === undefined) return id;
  let given: unknown;
  try {
    if (statSync(resolve(path)).size > FILE_LIMIT) throw new Usage(`${path} is over 1 MB, the most a delivery may be.`);
    given = JSON.parse(readFileSync(resolve(path), "utf8"));
  } catch (error) {
    if (error instanceof Usage) throw error;
    throw new Usage(`${path} is not a JSON delivery: ${(error as Error).message}`);
  }
  if (typeof given !== "object" || given === null || Array.isArray(given)) throw new Usage(`${path} is not a JSON delivery: it holds no JSON object.`);
  return given as DeliveryJson;
}

/** The --limit of `trigger log`, a whole number of at least 1, or none. */
function limitOf(parsed: Parsed): number | undefined {
  const value = valueOf(parsed, "limit");
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) < 1) throw new Usage("--limit takes a whole number of at least 1.");
  return Number(value);
}

/** on and off: the names, or every trigger with --all. */
function switchOf(parsed: Parsed, command: "on" | "off"): { project: string; names?: string[]; all?: boolean } {
  const all = parsed.options.all === true;
  if (all === parsed.positionals.length > 0) throw new Usage(`trigger ${command} takes a trigger's name or --all.`);
  return { project: projectOf(parsed), ...(all ? { all } : { names: parsed.positionals }) };
}

type Action = (parsed: Parsed) => Promise<number>;

/** Each action of `trigger`, with the options it knows. */
const ACTIONS: Record<string, { known: Record<string, boolean>; run: Action }> = {
  list: {
    known: { json: false },
    async run(parsed) {
      if (parsed.positionals.length) throw new Usage("trigger list takes no arguments.");
      const project = projectOf(parsed);
      const rows = await (await client()).triggers.list({ project });
      if (parsed.options.json) json(rows);
      else out(rows.length ? rows.flatMap(rowText).join("\n") : `${project}/.sous/triggers.yaml names no trigger.`);
      return 0;
    },
  },
  on: {
    known: { all: false },
    async run(parsed) {
      const request = switchOf(parsed, "on");
      const { names } = await (await client()).triggers.on(request);
      out(names.map((name) => `${name} is on.`).join("\n"));
      return 0;
    },
  },
  off: {
    known: { all: false },
    async run(parsed) {
      const request = switchOf(parsed, "off");
      const { names } = await (await client()).triggers.off(request);
      out(names.length ? names.map((name) => `${name} is off.`).join("\n") : "No trigger was on.");
      return 0;
    },
  },
  test: {
    known: { delivery: true, file: true, json: false },
    async run(parsed) {
      const name = oneTrigger(parsed, "test");
      const request = replayOf(parsed, "test", name);
      const shown = await (await client()).triggers.test(request);
      if (parsed.options.json) json(shown);
      else out(testText(name, shown));
      return 0;
    },
  },
  fire: {
    known: { delivery: true, file: true },
    async run(parsed) {
      const name = oneTrigger(parsed, "fire");
      const request = replayOf(parsed, "fire", name);
      const line = await (await client()).triggers.fire(request);
      out(firedText(line));
      return line.outcome === "failed" ? 1 : 0;
    },
  },
  log: {
    known: { limit: true, json: false },
    async run(parsed) {
      if (parsed.positionals.length > 1) throw new Usage("trigger log takes at most one trigger's name.");
      const [trigger] = parsed.positionals;
      const limit = limitOf(parsed);
      const lines = await (await client()).triggers.log({ project: projectOf(parsed), ...(trigger !== undefined ? { trigger } : {}), ...(limit !== undefined ? { limit } : {}) });
      if (parsed.options.json) json(lines);
      else out(lines.length ? lines.flatMap(logText).join("\n") : "No deliveries yet.");
      return 0;
    },
  },
};

/** trigger list|on|off|test|fire|log: the project's triggers, through the triggers part. */
export const trigger: Command = async (args) => {
  const [action, ...rest] = args;
  const one = action !== undefined && Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!one) throw new Usage("trigger takes list, on, off, test, fire or log.");
  return one.run(parse(rest, { ...one.known, project: true }));
};

/** What `connector check` prints: each check with its number, status and rule, each case with its status, then each failure. */
function reportText(report: ConnectorReport): string {
  return [
    ...report.checks.map((check) => `check ${check.check}  ${check.status}  ${check.rule}`),
    ...report.cases.map((one) => `case ${one.file}  ${one.status}`),
    ...report.failures.map((failure) => `failure: ${failure}`),
  ].join("\n");
}

/**
 * connector check <path>: runs the conformance kit on a connector folder through the triggers
 * part, and exits 0 when the report is ok, else 1. The kit's run of a slow connector can take
 * minutes, and the client waits for it.
 */
export const connector: Command = async (args) => {
  const [action, ...rest] = args;
  if (action !== "check") throw new Usage("connector takes check.");
  const parsed = parse(rest, { json: false });
  if (parsed.positionals.length !== 1) throw new Usage("connector check takes one connector folder.");
  const report = await (await client()).triggers.checkConnector({ path: resolve(parsed.positionals[0]!) });
  if (parsed.options.json) json(report);
  else out(reportText(report));
  return report.ok ? 0 : 1;
};
