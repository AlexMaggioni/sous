// sous trigger and sous connector check (triggers design 10), against a running server in a
// temporary home. The project has a .sous/triggers.yaml with a clock trigger and a webhook trigger,
// a workflow of one script step, and a bare remote origin, since a trigger's run starts from the
// remote. Each command calls the triggers part through the server, and --json prints the call's
// answer as the client gives it. sous mcp gives the same calls as tools.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { TriggerLogView, TriggerRow, TriggerTest } from "@sous-run/sdk";
import { COMMANDS, commandOf } from "../src/main.js";
import { git, world, type World } from "./helpers/world.js";

const TRIGGERS = `triggers:
  nightly:
    clock: "0 3 * * *"
    workflow: one
  deploy-hook:
    webhook: { bearer: HOOK_TOKEN }
    when:
      raw.environment: production
    workflow: one
    inputs:
      service: "{{ raw.service }}"
      owner: "{{ raw.owner.name }}"
    branch: "{{ fields.branch }}"
`;

/** A workflow of one script step, so no run needs an agent. */
const STEP = "steps:\n  - id: a\n    run: echo a\n";

/** A delivery to the deploy hook. */
const deploy = (id: string, service: string, more: Record<string, unknown> = {}) => ({
  id,
  source: "webhook",
  kind: "webhook",
  title: `Deploy of ${service}`,
  at: "2026-12-13T09:00:00.000Z",
  raw: { environment: "production", service },
  ...more,
});

/** A world whose project has the trigger file, the workflow one and a bare remote origin. */
async function triggerWorld(t: { after(fn: () => void): void }): Promise<World> {
  const w = await world(t);
  const bare = join(w.dir, "remote.git");
  git(w.dir, "init", "--quiet", "--bare", "--initial-branch=main", bare);
  git(w.projectDir, "remote", "add", "origin", bare);
  git(w.projectDir, "push", "--quiet", "origin", "main");
  w.write(".sous/triggers.yaml", TRIGGERS);
  w.write(".sous/workflows/one.yaml", STEP);
  return w;
}

/** The first 8 hex characters of the SHA-256 of the project's real path, which the home's trigger files and a webhook's address use. */
const hashOf = (w: World): string => createHash("sha256").update(w.projectDir).digest("hex").slice(0, 8);

/** The address a webhook trigger's sender posts to: the server's, then /hooks/<hash>/<trigger> (design 4.2). */
const addressOf = (w: World, name: string): string => `${w.server()!.url}/hooks/${hashOf(w)}/${name}`;

/** Saves deliveries of a trigger in the home, as the part keeps the ones a source gave (design 4.6). */
function saveDeliveries(w: World, name: string, deliveries: unknown[]): void {
  const hash = hashOf(w);
  const folder = join(w.home, "triggers", "saved");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${hash}-${name}.jsonl`), deliveries.map((one) => `${JSON.stringify(one)}\n`).join(""));
}

/** What a command printed, after a check that it exited 0 with nothing on stderr. */
async function ok(w: World, ...args: string[]): Promise<string> {
  const ran = await w.sous(...args);
  assert.deepEqual([ran.code, ran.err], [0, ""], `sous ${args.join(" ")}\nstdout:\n${ran.out}`);
  return ran.out;
}

/**
 * Runs a call between two reads of the project's triggers. The clock row's next minute moves on
 * at 03:00, so a call's answer must match the read before it or the read after it.
 */
async function between<T>(w: World, call: () => Promise<T>): Promise<{ got: T; reads: TriggerRow[][] }> {
  const before = await w.client().triggers.list({ project: w.projectDir });
  const got = await call();
  const after = await w.client().triggers.list({ project: w.projectDir });
  return { got, reads: [before, after] };
}

/** What trigger list prints when nightly is on and deploy-hook, at that address, is off. */
const nightlyOn = (address: string) => (rows: TriggerRow[]) => `nightly  on  clock 0 3 * * *  workflow one\n  next: ${rows[0]!.next}\ndeploy-hook  off  webhook  workflow one\n  address: ${address}\n`;

test("trigger list shows each trigger on or off with its source and workflow, on and off switch them, and --project names another folder", async (t) => {
  const w = await triggerWorld(t);
  const first = await ok(w, "trigger", "list");
  const address = addressOf(w, "deploy-hook");
  assert.equal(first, `nightly  off  clock 0 3 * * *  workflow one\ndeploy-hook  off  webhook  workflow one\n  address: ${address}\n`);

  assert.equal(await ok(w, "trigger", "on", "nightly"), "nightly is on.\n");
  const plain = await between(w, () => ok(w, "trigger", "list"));
  for (const rows of plain.reads) {
    const next = new Date(rows[0]!.next!);
    assert.deepEqual([next.getHours(), next.getMinutes(), next.getSeconds(), next.getMilliseconds()], [3, 0, 0, 0], "a clock that is on has its next minute, 03:00 local time");
  }
  assert.ok(plain.reads.map(nightlyOn(address)).includes(plain.got), plain.got);
  const listed = await between(w, () => ok(w, "trigger", "list", "--json"));
  assert.ok(
    listed.reads.some((rows) => isDeepStrictEqual(rows, JSON.parse(listed.got))),
    listed.got,
  );
  assert.deepEqual(
    (JSON.parse(listed.got) as TriggerRow[]).map((row) => [row.name, row.address]),
    [
      ["nightly", undefined],
      ["deploy-hook", address],
    ],
  );

  assert.equal(await ok(w, "trigger", "on", "--all"), "nightly is on.\ndeploy-hook is on.\n");
  assert.equal(await ok(w, "trigger", "off", "deploy-hook"), "deploy-hook is off.\n");
  assert.deepEqual(
    (await w.client().triggers.list({ project: w.projectDir })).map((row) => [row.name, row.on]),
    [
      ["nightly", true],
      ["deploy-hook", false],
    ],
  );
  const elsewhere = await between(w, () => w.sousWith({ cwd: w.dir }, "trigger", "list", "--project", "project"));
  assert.deepEqual([elsewhere.got.code, elsewhere.got.err], [0, ""]);
  assert.ok(elsewhere.reads.map(nightlyOn(address)).includes(elsewhere.got.out), elsewhere.got.out);
  assert.equal(await ok(w, "trigger", "off", "--all"), "nightly is off.\n");
  assert.equal(await ok(w, "trigger", "off", "--all"), "No trigger was on.\n");

  const unknown = await w.sous("trigger", "on", "weekly");
  assert.deepEqual([unknown.code, unknown.out, unknown.err], [2, "", `sous: ${w.projectDir}/.sous/triggers.yaml has no trigger weekly.\n`]);
});

test("trigger test shows what a saved delivery or a delivery from --file would do, and starts nothing", async (t) => {
  const w = await triggerWorld(t);
  saveDeliveries(w, "deploy-hook", [deploy("d-1", "api"), deploy("d-2", "web", { fields: { branch: "release" } })]);

  assert.equal(
    await ok(w, "trigger", "test", "deploy-hook", "--delivery", "d-1"),
    [
      "deploy-hook  started: a fire would ask for a run. A test starts nothing.",
      "delivery: d-1",
      "workflow: one",
      "inputs:",
      "  service: api",
      "  owner:",
      "from: origin at its default branch",
      "title: deploy-hook: Deploy of api",
      "empty: raw.owner.name, fields.branch",
      "",
    ].join("\n"),
  );
  // Left out, the delivery is the trigger's latest saved one.
  assert.equal(
    await ok(w, "trigger", "test", "deploy-hook"),
    [
      "deploy-hook  started: a fire would ask for a run. A test starts nothing.",
      "delivery: d-2",
      "workflow: one",
      "inputs:",
      "  service: web",
      "  owner:",
      "from: origin at release",
      "title: deploy-hook: Deploy of web",
      "empty: raw.owner.name",
      "",
    ].join("\n"),
  );
  const asked = await w.client().triggers.test({ project: w.projectDir, name: "deploy-hook", delivery: "d-2" });
  assert.deepEqual(JSON.parse(await ok(w, "trigger", "test", "deploy-hook", "--delivery", "d-2", "--json")) as TriggerTest, asked);

  // --file sends the delivery whole, with every field it has.
  const staging = deploy("s-1", "api", { raw: { environment: "staging", service: "api", owner: { name: "Ada" } }, body: "Deploy api to staging.", link: "https://example.com/deploys/1" });
  writeFileSync(join(w.dir, "staging.json"), JSON.stringify(staging));
  const file = join(w.dir, "staging.json");
  assert.equal(
    await ok(w, "trigger", "test", "deploy-hook", "--file", file),
    [
      "deploy-hook  filtered: when raw.environment does not hold.",
      "delivery: s-1",
      "workflow: one",
      "inputs:",
      "  service: api",
      "  owner: Ada",
      "from: origin at its default branch",
      "title: deploy-hook: Deploy of api",
      "empty: fields.branch",
      "",
    ].join("\n"),
  );
  const shown = JSON.parse(await ok(w, "trigger", "test", "deploy-hook", "--file", file, "--json")) as TriggerTest;
  assert.deepEqual(shown.delivery, staging);

  writeFileSync(join(w.dir, "bad.json"), "{ not json");
  const bad = await w.sous("trigger", "test", "deploy-hook", "--file", join(w.dir, "bad.json"));
  assert.equal(bad.code, 2);
  assert.match(bad.err, new RegExp(`^sous: ${join(w.dir, "bad.json")} is not a JSON delivery: `));
  const missing = await w.sous("trigger", "test", "deploy-hook", "--delivery", "d-9");
  assert.deepEqual([missing.code, missing.out, missing.err], [2, "", "sous: deploy-hook has no saved delivery d-9.\n"]);

  assert.deepEqual(await w.client().runs.list(), [], "a test starts no run");
});

test("trigger fire on the clock trigger starts a run, and trigger log prints the run's status now", async (t) => {
  const w = await triggerWorld(t);
  assert.equal(await ok(w, "trigger", "log"), "No deliveries yet.\n");

  const fired = await ok(w, "trigger", "fire", "nightly");
  const id = /^nightly {2}started {2}run (\S+)\n$/.exec(fired)?.[1];
  assert.ok(id, fired);
  assert.equal((await w.sous("wait", id)).code, 0);
  assert.equal(w.record(id).title, "nightly");

  const [line] = await w.client().triggers.log({ project: w.projectDir });
  assert.equal(line!.status, "done");
  assert.match(line!.delivery!, /^nightly@.+~fire-\d+$/);
  assert.equal(await ok(w, "trigger", "log"), `${line!.at}  nightly  ${line!.delivery}  started  run ${id}  done\n`);
  assert.deepEqual(JSON.parse(await ok(w, "trigger", "log", "nightly", "--json")) as TriggerLogView[], await w.client().triggers.log({ project: w.projectDir, trigger: "nightly" }));

  // A filtered fire logs why, and --limit keeps the newest lines.
  saveDeliveries(w, "deploy-hook", [deploy("d-1", "api", { raw: { environment: "staging" } })]);
  assert.equal(await ok(w, "trigger", "fire", "deploy-hook"), "deploy-hook  filtered: when raw.environment does not hold.\n");
  const lines = await w.client().triggers.log({ project: w.projectDir });
  assert.equal(lines.length, 2);
  assert.equal(await ok(w, "trigger", "log", "--limit", "1"), `${lines[1]!.at}  deploy-hook  ${lines[1]!.delivery}  filtered\n  when raw.environment does not hold.\n`);
  assert.equal(await ok(w, "trigger", "log", "nightly"), `${line!.at}  nightly  ${line!.delivery}  started  run ${id}  done\n`);

  // The status is the run's now: a run discarded since is gone.
  assert.equal((await w.sous("discard", id)).code, 0);
  assert.equal(await ok(w, "trigger", "log", "nightly"), `${line!.at}  nightly  ${line!.delivery}  started  run ${id}  gone\n`);
});

test("trigger fire exits 1 when the run's request fails, with the server's reason", async (t) => {
  const w = await triggerWorld(t);
  w.write(".sous/triggers.yaml", 'triggers:\n  nightly:\n    clock: "0 3 * * *"\n    workflow: missing\n');
  const fired = await w.sous("trigger", "fire", "nightly");
  assert.deepEqual([fired.code, fired.err], [1, ""], fired.out);
  const [line] = await w.client().triggers.log({ project: w.projectDir });
  assert.equal(line!.outcome, "failed");
  assert.equal(fired.out, `nightly  failed: ${line!.why}\n`);
});

test("trigger list on a file that does not read exits 2 with the file's problem, and an empty file names no trigger", async (t) => {
  const w = await triggerWorld(t);
  w.write(".sous/triggers.yaml", "triggers: [nightly\n");
  const broken = await w.sous("trigger", "list");
  assert.deepEqual([broken.code, broken.out], [2, ""]);
  assert.ok(broken.err.startsWith(`sous: ${w.projectDir}/.sous/triggers.yaml has a problem: .sous/triggers.yaml does not read as YAML: `), broken.err);
  const listed = await w.client().triggers.list({ project: w.projectDir }).then(
    () => "listed",
    (error: Error) => error.message,
  );
  assert.equal(`sous: ${listed}\n`, broken.err);

  w.write(".sous/triggers.yaml", "triggers: {}\n");
  assert.equal(await ok(w, "trigger", "list"), `${w.projectDir}/.sous/triggers.yaml names no trigger.\n`);
});

test("trigger list prints the address of a connector trigger without poll, and none for one with poll", async (t) => {
  // Design 4.2: a connector without poll receives webhooks at the same address. The list reads
  // the file only, so the connector folder need not exist.
  const w = await world(t);
  w.write(".sous/triggers.yaml", "triggers:\n  received:\n    connector: ./connectors/tracker\n    workflow: one\n  polled:\n    connector: ./connectors/tracker\n    poll: 5m\n    workflow: one\n");
  assert.equal(await ok(w, "trigger", "list"), `received  off  connector  workflow one\n  address: ${addressOf(w, "received")}\npolled  off  connector  workflow one\n`);
});

test("trigger test and fire refuse a --file over 1 MB in the cli, and name the file", async (t) => {
  const w = await triggerWorld(t);
  const big = join(w.dir, "big.json");
  writeFileSync(big, JSON.stringify({ ...deploy("b-1", "api"), body: "a".repeat(1024 * 1024) }));
  for (const command of ["test", "fire"]) {
    const ran = await w.sous("trigger", command, "deploy-hook", "--file", big);
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${big} is over 1 MB, the most a delivery may be.\n`], command);
  }
  assert.equal(w.server(), undefined, "a refused file started a server");
});

test("trigger test and fire refuse a --file under 1 MB whose call, with the project and the name, is over 1 MB, and name the file", async (t) => {
  const w = await triggerWorld(t);
  const near = join(w.dir, "near.json");
  const delivery = deploy("n-1", "api");
  const fill = 1024 * 1024 - 8 - Buffer.byteLength(JSON.stringify({ ...delivery, body: "" }));
  writeFileSync(near, JSON.stringify({ ...delivery, body: "a".repeat(fill) }));
  assert.equal(statSync(near).size, 1024 * 1024 - 8, "the file is under 1 MB");
  for (const command of ["test", "fire"]) {
    const ran = await w.sous("trigger", command, "deploy-hook", "--file", near);
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${near} is too large: with the project and the trigger's name, the call would be over 1 MB, the most the server takes.\n`], command);
  }
  assert.equal(w.server(), undefined, "a refused file started a server");
});

test("a trigger command with wrong words exits 2 with what is wrong, and starts no server", async (t) => {
  const w = await triggerWorld(t);
  const wrong: Array<[string[], string]> = [
    [["trigger"], "trigger takes list, on, off, test, fire or log."],
    [["trigger", "nope"], "trigger takes list, on, off, test, fire or log."],
    [["trigger", "list", "x"], "trigger list takes no arguments."],
    [["trigger", "on"], "trigger on takes a trigger's name or --all."],
    [["trigger", "on", "nightly", "--all"], "trigger on takes a trigger's name or --all."],
    [["trigger", "off"], "trigger off takes a trigger's name or --all."],
    [["trigger", "test"], "trigger test takes one trigger's name."],
    [["trigger", "fire", "a", "b"], "trigger fire takes one trigger's name."],
    [["trigger", "test", "nightly", "--delivery", "d-1", "--file", "d.json"], "trigger test takes --delivery or --file, not both."],
    [["trigger", "fire", "nightly", "--json"], "Unknown option --json."],
    [["trigger", "on", "nightly", "--json"], "Unknown option --json."],
    [["trigger", "log", "a", "b"], "trigger log takes at most one trigger's name."],
    [["trigger", "log", "--limit", "0"], "--limit takes a whole number of at least 1."],
    [["trigger", "log", "--limit", "few"], "--limit takes a whole number of at least 1."],
    [["trigger", "list", "--project"], "--project needs a value."],
  ];
  for (const [args, message] of wrong) {
    const ran = await w.sous(...args);
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${message}\n`], args.join(" "));
  }
  assert.equal(w.server(), undefined, "a wrong call started a server");
});

test("the help names each trigger command and its flags, and sous connector check is a listed command", async (t) => {
  const w = await world(t);
  assert.ok(commandOf("connector") !== undefined && COMMANDS.includes("connector"), "connector is a command of the list of commands");
  const help = await ok(w, "help");
  assert.ok(help.includes("sous connector check <path> [--json]"), help);
  for (const line of ["sous trigger list [--json]", "sous trigger on <name>... | --all", "sous trigger off <name>... | --all", "sous trigger test <name>", "sous trigger fire <name>", "sous trigger log [<name>]"]) {
    assert.ok(help.includes(line), line);
  }
  for (const flag of ["--project", "--all", "--delivery", "--file", "--limit"]) assert.match(help, new RegExp(`^ {2}${flag} .*trigger`, "m"), `Options has a line for ${flag}`);
});

test("sous mcp gives the trigger calls as tools: list_triggers lists the project's triggers as the client does", async (t) => {
  const w = await triggerWorld(t);
  const child = w.start({}, "mcp");
  const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  const call = async (id: number, method: string, params: Record<string, unknown>) => {
    child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const answer = JSON.parse((await lines.next()).value as string) as { id: number; result: Record<string, unknown> };
    assert.equal(answer.id, id);
    return answer.result;
  };
  const tools = (await call(1, "tools/list", {})).tools as Array<{ name: string }>;
  assert.deepEqual(
    tools.map((one) => one.name).filter((name) => name.includes("trigger")),
    ["list_triggers", "turn_on_triggers", "turn_off_triggers", "test_trigger", "fire_trigger", "read_trigger_log"],
  );
  const on = (await call(2, "tools/call", { name: "turn_on_triggers", arguments: { project: w.projectDir, names: ["nightly"] } })) as { content: Array<{ text: string }> };
  assert.deepEqual(JSON.parse(on.content[0]!.text), { names: ["nightly"] });
  const listed = (await call(3, "tools/call", { name: "list_triggers", arguments: { project: w.projectDir } })) as { content: Array<{ text: string }>; isError?: boolean };
  assert.equal(listed.isError, undefined, listed.content[0]!.text);
  assert.deepEqual(JSON.parse(listed.content[0]!.text), await w.client().triggers.list({ project: w.projectDir }));
  assert.deepEqual(
    (JSON.parse(listed.content[0]!.text) as TriggerRow[]).map((row) => [row.name, row.on]),
    [
      ["nightly", true],
      ["deploy-hook", false],
    ],
  );
  const both = (await call(5, "tools/call", { name: "turn_on_triggers", arguments: { project: w.projectDir, names: ["nightly"], all: true } })) as { content: Array<{ text: string }>; isError?: boolean };
  assert.deepEqual([both.isError, both.content[0]!.text], [true, "turn_on_triggers takes `names` or `all`, not both."]);
  w.write(".sous/triggers.yaml", "triggers: [nightly\n");
  const unread = (await call(6, "tools/call", { name: "list_triggers", arguments: { project: w.projectDir } })) as { content: Array<{ text: string }>; isError?: boolean };
  assert.equal(unread.isError, true);
  assert.ok(unread.content[0]!.text.startsWith(`${w.projectDir}/.sous/triggers.yaml has a problem: .sous/triggers.yaml does not read as YAML: `), unread.content[0]!.text);
  const refused = (await call(4, "tools/call", { name: "test_trigger", arguments: { project: w.projectDir } })) as { content: Array<{ text: string }>; isError?: boolean };
  assert.deepEqual([refused.isError, refused.content[0]!.text], [true, "test_trigger needs `trigger`, the trigger's name."]);
  child.stdin!.end();
});
