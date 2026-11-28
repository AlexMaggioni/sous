// sous trigger and sous item: the outside events that start a workflow, and the claims of their
// items. Only the person turns a trigger on or releases one. An agent's turn-on writes a request.

import { claimItem, daemonPid, dropRequests, listClaims, previewOn, readTriggerLog, Refusal, rememberProject, releaseTrigger, testTrigger, triggerStatus, triggerTerms, turnOff, turnOn, word, type Claim, type TriggerLogLine, type TriggerTerms, type TriggerTest } from "@sous-run/engine";
import { str, Usage, type Parsed } from "../args.js";
import { cut, reply, type Next, type Reply } from "../reply.js";
import { age, projectDir } from "./common.js";
import type { Ctx } from "./index.js";

/** How many items sous trigger items shows without --all. */
const ITEMS_MAX = 50;

/** The note of a read when a trigger is on and no service polls it. */
export const SERVICE_DOWN = "the service is not running, so no trigger polls. sous daemon start starts it, and sous daemon install starts it at login and after a crash.";

/** Each action of sous trigger, and its usage when it needs a workflow. */
const ACTIONS: Record<string, { run: (ctx: Ctx, args: Parsed, workflow: string) => Reply<object> | Promise<Reply<object>>; usage?: string }> = {
  test: { run: triggerTest, usage: "sous trigger test <workflow>" },
  on: { run: triggerOn, usage: "sous trigger on <workflow> [--terms <hash>] [--yes]" },
  off: { run: triggerOff, usage: "sous trigger off <workflow>" },
  drop: { run: triggerDrop, usage: "sous trigger drop <workflow or trigger>" },
  release: { run: triggerRelease, usage: "sous trigger release <workflow or trigger>" },
  list: { run: (ctx) => triggerList(ctx) },
  items: { run: (ctx, args) => triggerItems(ctx, args) },
};

export async function cmdTrigger(args: Parsed, ctx: Ctx): Promise<Reply<object>> {
  const [action = "list", workflow] = args.positional;
  const spec = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!spec) throw new Usage("sous trigger test|on|off|drop|list|items|release");
  if (spec.usage && !workflow) throw new Usage(spec.usage);
  return spec.run(ctx, args, workflow ?? "");
}

/** Every character a terminal acts on or shows as nothing, and the line and paragraph separators. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu;

/** The text with each hidden character as its code, such as \n or \u{1b}, so a workflow file or a
 *  request cannot move the cursor, recolor or rewrite the lines a person reads before a yes. */
export const visible = (text: string): string =>
  text.replace(HIDDEN, (char) => (char === "\n" ? "\\n" : char === "\t" ? "\\t" : `\\u{${char.codePointAt(0)!.toString(16)}}`));

const shown = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));
const pairs = (values: Record<string, unknown>) =>
  Object.entries(values)
    .map(([name, value]) => `${name} ${shown(value)}`)
    .join(", ");

/** The terms of a trigger, one line each, as the page shows them: what it watches, on which
 *  events, from whom, how often, and its limits. */
function termLines(terms: TriggerTerms): string[] {
  const { every, ...limits } = terms.limits;
  const from = terms.from === undefined ? "members" : Array.isArray(terms.from) ? terms.from.join(", ") : terms.from;
  const lines = [
    `watches ${terms.source}: ${pairs(terms.watch) || "everything it sees"}`,
    ...(terms.sourceFile ? [`source file ${terms.sourceFile}, which sous does not ship`] : []),
    `starts a run on ${terms.events?.length ? terms.events.join(", ") : "the kinds its source names, which sous trigger test shows"}, for the items of ${from === "anyone" ? "anyone who can write one" : from}`,
    ...(terms.inputs ? [`gives each run the inputs ${pairs(terms.inputs)}`] : []),
    `polls every ${every ?? "1m"}`,
    Object.keys(limits).length ? `limits: ${pairs(limits)}` : "no limits",
  ];
  return lines.map(visible);
}

/** What a turn-on does beyond its entries: the project its runs start in, and the texts it approves. */
const fileLines = (projectDir: string, approves?: string[]): string[] =>
  [`runs in the project ${projectDir}`, ...(approves?.length ? [`approves the text of ${approves.join(", ")}, as the files say now`] : [])].map(visible);

/** A request's lines under its title, indented, with the warning when its entry changed. The
 *  events line names the kinds that start a run, which the source's describe gave. A request
 *  whose entry or source is gone has no command. */
export const requestLines = (request: TriggerTerms & { command?: string; changed?: string; starts?: string[]; projectDir: string; approves?: string[] }, indent: string): string[] => [
  ...(request.changed ? [`${indent}changed: ${visible(request.changed)}`] : []),
  ...termLines({ ...request, events: request.starts?.length ? request.starts : request.events }).map((line) => `${indent}${line}`),
  ...fileLines(request.projectDir, request.approves).map((line) => `${indent}${line}`),
  ...(request.command ? [`${indent}${visible(request.command)}`] : []),
];

/** The command the person types in their own terminal, with the project, since they may be elsewhere. */
const personCall = (action: string, workflow: string, dir: string, extra = ""): string => `sous trigger ${action} ${word(workflow)} --project ${word(dir)}${extra}`;

async function triggerTest(ctx: Ctx, args: Parsed, workflow: string): Promise<Reply<object>> {
  const dir = projectDir(args);
  const tests = await testTrigger(ctx.paths, { workflow, projectDir: dir, who: ctx.who, shipped: ctx.machine.sourcesDir });
  const exit = tests.some((test) => test.problems.length || test.error) ? 1 : 0;
  if (ctx.json) return reply({ tests }, { exit });
  return reply({}, { text: tests.flatMap(testLines).map(visible), exit });
}

function testLines(test: TriggerTest): string[] {
  const lines = [`${test.trigger}  ${test.on ? "on" : "off"}`];
  for (const problem of test.problems) lines.push(`  problem: ${problem}`);
  if (test.error) lines.push(`  the poll failed: ${test.error}`);
  for (const event of test.events) lines.push(`  ${event.kind}  ${event.key}${event.title ? `  ${event.title}` : ""}`, `    ${event.would}`);
  if (!test.error) lines.push(`  ${test.events.length} event${test.events.length === 1 ? "" : "s"}${test.more ? ", and the source has more than one poll gives" : ""}. This test wrote nothing.`);
  return lines;
}

async function triggerOn(ctx: Ctx, args: Parsed, workflow: string): Promise<Reply<object>> {
  const dir = projectDir(args);
  rememberProject(ctx.paths, dir);
  const terms = str(args.flags.terms);
  if (terms !== undefined && !/^[0-9a-f]{32}$/.test(terms)) throw new Usage(`--terms takes the 32 letters and digits the request shows, got "${terms}"`);
  // The command names the workflow's file, so it turns on the file the person read, not one that shadows it later.
  const command = (file: string) => personCall("on", file, dir);
  // In a terminal the person reads the terms and answers, also with --terms or --json, since a
  // command that an agent passed on proves only that the file did not change. The yes is to the
  // terms the prompt showed, so the turn-on checks the file against their hash.
  const asks = ctx.who.through.kind === "person" && (terms === undefined || ctx.machine.isTerminal);
  const shown = asks ? await readTerms(ctx, workflow, dir, args.flags.yes === true, terms) : undefined;
  if (shown === null) return reply({}, { text: ["turned nothing on"] });
  const read = shown ?? terms;
  const result = await turnOn(ctx.paths, { workflow, projectDir: dir, who: ctx.who, yes: args.flags.yes === true, shipped: ctx.machine.sourcesDir, command, ...(read !== undefined ? { terms: read } : {}) });
  const notes = [...result.notes, ...(daemonPid(ctx.paths) ? [] : [SERVICE_DOWN])];
  const triggers = result.triggers.map((trigger) => ({ id: trigger.id, workflow: trigger.name, ...triggerTerms(trigger.on, trigger.source), starts: trigger.starts, turnedOnAt: trigger.turnedOnAt }));
  const next: Next[] = [{ call: "sous trigger list --json", does: "shows each trigger and its last poll" }];
  if (ctx.json) return reply({ triggers }, { notes, next });
  // The events line names the kinds that start a run, which the source's describe gives when the entry names none.
  const text = triggers.flatMap((trigger) => [`on: ${trigger.id}  from now`, ...termLines({ ...trigger, events: trigger.starts }).map((line) => `  ${line}`)]);
  return reply({}, { text, notes });
}

/**
 * The terms a person's turn-on turns on. In a terminal sous shows them and asks, also when the
 * command carries --terms, and a no gives null. Anywhere else it refuses with the terms in its message and the command with
 * their hash, so nobody turns on an edit they have not seen.
 */
async function readTerms(ctx: Ctx, workflow: string, dir: string, yes: boolean, given?: string): Promise<string | null> {
  const preview = previewOn(ctx.paths, { workflow, projectDir: dir, shipped: ctx.machine.sourcesDir });
  // A command whose hash names other terms than the file shows would turn on what nobody shows.
  if (given !== undefined && given !== preview.terms) {
    throw new Refusal("terms_changed", `the on entries of ${visible(preview.file)} changed since you read them, so sous turns nothing on`, "Read what the trigger watches now, then type the command shown there.", "sous trigger list");
  }
  const lines = [
    `${visible(preview.file)} turns on ${preview.entries.length === 1 ? "this trigger" : `these ${preview.entries.length} triggers`}:`,
    ...preview.entries.flatMap((entry) => termLines(entry).map((line, i) => `${i ? "    " : "  - "}${line}`)),
    ...fileLines(preview.projectDir, preview.approves).map((line) => `  ${line}`),
  ];
  if (ctx.machine.isTerminal) {
    const typed = await ctx.machine.ask(`\n${lines.join("\n")}\nTurn it on? (y/N) > `);
    return /^y(es)?$/i.test(typed.trim()) ? preview.terms : null;
  }
  const call = personCall("on", preview.file, dir, ` --terms ${preview.terms}${yes ? " --yes" : ""}`);
  throw new Refusal("terms_needed", `sous turns a trigger on only with the hash of the terms you read.\n${lines.join("\n")}`, "Read the terms, then type the command with --terms.", call);
}

async function triggerOff(ctx: Ctx, args: Parsed, workflow: string): Promise<Reply<object>> {
  const result = await turnOff(ctx.paths, { workflow, projectDir: projectDir(args), who: ctx.who });
  if (ctx.json) return reply(result);
  const text = [
    ...(result.off.length ? [`off: ${result.off.join(", ")}`] : []),
    ...(result.skipped.length ? [`skipped ${result.skipped.length} claim${result.skipped.length === 1 ? "" : "s"} that waited for a start: ${result.skipped.join(", ")}`] : []),
    ...(result.requests.length ? [`dropped the request${result.requests.length === 1 ? "" : "s"} for ${result.requests.join(", ")}`] : []),
  ];
  return reply({}, { text });
}

async function triggerDrop(ctx: Ctx, args: Parsed, workflow: string): Promise<Reply<object>> {
  const dropped = await dropRequests(ctx.paths, { workflow, projectDir: projectDir(args), who: ctx.who });
  if (ctx.json) return reply({ dropped });
  return reply({}, { text: [`dropped the request${dropped.length === 1 ? "" : "s"} for ${dropped.join(", ")}. A trigger that is on stays on.`] });
}

async function triggerRelease(ctx: Ctx, args: Parsed, workflow: string): Promise<Reply<object>> {
  const dir = projectDir(args);
  const released = await releaseTrigger(ctx.paths, { workflow, projectDir: dir, who: ctx.who, command: personCall("release", workflow, dir) });
  const notes = released.length ? [] : [`no trigger of ${workflow} is held, so nothing changed`];
  if (ctx.json) return reply({ released }, { notes });
  return reply({}, { text: released.length ? [`released: ${released.join(", ")}. Its claims start under its other limits.`] : [], notes });
}

function triggerList(ctx: Ctx): Reply<object> {
  const status = triggerStatus(ctx.paths);
  const running = daemonPid(ctx.paths) !== undefined;
  const notes = status.triggers?.length && !running ? [SERVICE_DOWN] : [];
  if (status.broken) notes.push(`no trigger polls, since the list of triggers does not read: ${status.broken}`);
  const data = { triggers: status.triggers ?? [], claims: status.claims ?? [], requests: status.requests ?? [], service: { running }, ...(status.broken ? { broken: status.broken } : {}) };
  const next: Next[] = data.triggers.flatMap((trigger) => (trigger.call ? [{ call: trigger.call, does: trigger.state === "held" ? "lets the held claims start" : "turns the trigger on again" }] : []));
  if (ctx.json) return reply(data, { notes, next });
  const now = ctx.now();
  const text: string[] = [];
  if (!data.triggers.length && !data.requests.length && !status.broken) text.push("no trigger is on");
  for (const trigger of data.triggers) {
    const polls = `${trigger.lastGood ? `last good poll ${age(trigger.lastGood, now)} ago` : "no good poll yet"}${trigger.nextAt ? `, next ${new Date(trigger.nextAt).toLocaleTimeString()}` : ""}`;
    text.push(`${trigger.id}  ${trigger.workflow}  ${trigger.source}  ${trigger.state}  ${polls}`);
    if (trigger.why) text.push(`  ${trigger.why}`);
    if (trigger.call) text.push(`  ${trigger.call}`);
  }
  if (data.claims.length) text.push("claims that wait", ...data.claims.map((claim) => `  ${claim.key}  ${claim.trigger}  ${claim.held}`));
  if (data.requests.length) text.push("an agent asks to turn on", ...data.requests.flatMap((request) => [`  ${request.workflow}  ${request.source}  ${age(request.at, now)} ago`, ...requestLines(request, "    ")]));
  // Names, reasons and calls come from workflow files and sources an agent may have written.
  return reply({}, { text: text.map(visible), notes });
}

/** A claim as sous trigger items shows it. */
const itemView = (claim: Claim) => ({
  key: claim.key,
  state: claim.state,
  ...(claim.runId ? { runId: claim.runId } : {}),
  by: claim.by.kind === "trigger" ? claim.by.trigger : claim.by.kind,
  claimedAt: claim.claimedAt,
  ...(claim.url ? { url: claim.url } : {}),
  ...(claim.held ? { held: claim.held } : {}),
  ...(claim.why ? { why: claim.why } : {}),
  ...(claim.again.length ? { again: claim.again.map((entry) => entry.runId) } : {}),
});

function triggerItems(ctx: Ctx, args: Parsed): Reply<object> {
  if (args.flags.held && args.flags.ignored) throw new Usage("give --held or --ignored, not both");
  if (args.flags.ignored) return ignoredItems(ctx, args);
  const claims = listClaims(ctx.paths)
    .filter((claim) => !claim.broken && (!args.flags.held || (claim.state === "claimed" && claim.held)))
    .sort((a, b) => b.claimedAt.localeCompare(a.claimedAt));
  const shown = args.flags.all ? { items: claims } : cut(claims, ITEMS_MAX, "--all", "claimed items");
  const notes = shown.note ? [shown.note] : [];
  const items = shown.items.map(itemView);
  if (ctx.json) return reply({ items }, { notes });
  if (!items.length) return reply({}, { text: [args.flags.held ? "no claim waits" : "no item is claimed"] });
  const now = ctx.now();
  const text = items.flatMap((item) => [
    `${item.key}  ${item.state}${item.runId ? `  ${item.runId}` : ""}  by ${item.by}  ${age(item.claimedAt, now)} ago`,
    ...(item.url ? [`  ${item.url}`] : []),
    ...(item.held ? [`  waits: ${item.held}`] : []),
    ...(item.why ? [`  ${item.why}`] : []),
    ...(item.again ? [`  started again by hand: ${item.again.join(", ")}`] : []),
  ]);
  return reply({}, { text: text.map(visible), notes });
}

/** The events a trigger ignored, newest first, one per item. The log keeps them for people. */
function ignoredItems(ctx: Ctx, args: Parsed): Reply<object> {
  const latest = new Map<string, TriggerLogLine>();
  for (const line of readTriggerLog(ctx.paths)) if (line.decision === "ignored" && line.key) latest.set(`${line.trigger}\n${line.key}`, line);
  const lines = [...latest.values()].sort((a, b) => b.at.localeCompare(a.at));
  const shown = args.flags.all ? { items: lines } : cut(lines, ITEMS_MAX, "--all", "ignored items");
  const notes = shown.note ? [shown.note] : [];
  const ignored = shown.items.map((line) => ({ key: line.key!, trigger: line.trigger ?? "", at: line.at, ...(line.kind ? { kind: line.kind } : {}), ...(line.url ? { url: line.url } : {}), why: line.why ?? "" }));
  if (ctx.json) return reply({ ignored }, { notes });
  if (!ignored.length) return reply({}, { text: ["no trigger ignored an item"] });
  const now = ctx.now();
  const text = ignored.flatMap((item) => [`${item.key}  ${item.trigger}  ${age(item.at, now)} ago`, `  ${item.why}`, ...(item.url ? [`  ${item.url}`] : [])]);
  return reply({}, { text: text.map(visible), notes });
}

/** `sous item claim <key> [url]`: a run that finds items by itself claims one before it works on it. */
export function cmdItem(args: Parsed, ctx: Ctx): Reply<object> {
  const [action, key, url] = args.positional;
  if (action !== "claim" || !key) throw new Usage("sous item claim <key> [url]");
  if (url !== undefined && !url.startsWith("https://")) throw new Usage(`the item's url starts with https://, got "${url}"`);
  const claim = claimItem(ctx.paths, key, ctx.who, url);
  const view = itemView(claim);
  if (ctx.json) return reply({ claim: view });
  const mine = claim.runId ? `for run ${claim.runId}` : "by the person, with no run, so no trigger starts it";
  return reply({}, { text: [`claimed ${key} ${mine}`] });
}
