import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listClaims, loadRecord, previewOn, runQuestions, startRun, type HomePaths, type Launcher } from "@sous-run/engine";
import { fakeRunner, inProcess, PERSON as TEST_PERSON, round, testHome } from "@sous-run/engine/testing";
import type { Machine } from "../src/commands/index.js";
import { sous, waitFor } from "./sous.js";

// sous trigger, sous item and run --event, on a project whose workflow fix watches a board file
// through the fake source in test/fixtures/sources/board.mjs. A round runs in this process, and
// the launcher only notes the runs it would start.

const SOURCE = join(import.meta.dirname, "fixtures", "sources", "board.mjs");
const PERSON: NodeJS.ProcessEnv = {};
const CLAUDE: NodeJS.ProcessEnv = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s1" };

interface BoardItem {
  id: number;
  open?: boolean;
  label?: string;
  title?: string;
  author?: string;
  trust?: string;
}

function boardHome(items: BoardItem[] = [], on: Record<string, unknown> = {}) {
  const { paths, projectDir } = testHome();
  mkdirSync(join(projectDir, ".sous", "sources"), { recursive: true });
  copyFileSync(SOURCE, join(projectDir, ".sous", "sources", "board.mjs"));
  const board = join(mkdtempSync(join(tmpdir(), "sous-board-")), "board.json");
  const save = (list: BoardItem[]) => writeFileSync(board, JSON.stringify({ items: list }));
  save(items);
  const meta = { name: "fix", description: "fix a bug", place: "none", on: { source: "board", watch: { file: board, label: "bug" }, ...on } };
  writeFileSync(join(projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify(meta)}\nreturn args.event.key\n`);
  const launched: string[] = [];
  const launch: Launcher = (_paths, runId, mode) => void launched.push(`${mode} ${runId}`);
  let clock = Date.now();
  return {
    paths,
    projectDir,
    board,
    save,
    launched,
    launch,
    run: (argv: string[], env = PERSON) => sous(paths, [...argv, "--project", projectDir], { env, launch }),
    /** --terms and the hash of what fix.js says now, as the person types it after reading the terms. */
    terms: () => ["--terms", previewOn(paths, { workflow: "fix", projectDir }).terms],
    round: () => {
      clock += 10 * 60_000;
      return round(paths, { launch, tell: () => {}, now: new Date(clock) });
    },
  };
}

const json = <T>(run: { code: number; out: string }): T => {
  try {
    return JSON.parse(run.out) as T;
  } catch {
    throw new Error(`not JSON (exit ${run.code}): ${run.out}`);
  }
};

describe("sous trigger", () => {
  it("tests a trigger that is off: one poll, no write, and nothing would start", async () => {
    const h = boardHome([{ id: 1, label: "bug" }]);
    const test = await h.run(["trigger", "test", "fix"]);
    assert.equal(test.code, 0, test.out);
    assert.match(test.out, /^fix-[0-9a-f]+  off\n  0 events\. This test wrote nothing\.\n$/);
    const data = json<{ tests: Array<{ on: boolean; problems: string[]; events: unknown[] }> }>(await h.run(["trigger", "test", "fix", "--json"]));
    assert.deepEqual(data.tests.map((test) => [test.on, test.problems, test.events]), [[false, [], []]]);
    assert.equal(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers.length, 0, "the test turned nothing on");
  });

  it("exits 1 when the entry names a watch setting the source does not take", async () => {
    const h = boardHome([], { watch: { file: "x", colour: "red" } });
    const test = await h.run(["trigger", "test", "fix"]);
    assert.equal(test.code, 1, test.out);
    assert.match(test.out, /problem: the source takes no watch setting colour\. It takes file, label/);
  });

  it("turns on for the person, polls, claims a new match once, and lists it", async () => {
    const h = boardHome([{ id: 1, label: "bug" }]);
    const on = await h.run(["trigger", "on", "fix", ...h.terms(), "--json"]);
    assert.equal(on.code, 0, on.out);
    const turned = json<{ triggers: Array<{ id: string; workflow: string; source: string; starts: string[] }>; notes: string[]; next: Array<{ call: string }> }>(on);
    assert.deepEqual(turned.triggers.map((t) => [t.workflow, t.source, t.starts]), [["fix", "board", ["matched"]]]);
    assert.ok(turned.notes.some((note) => note.startsWith("the service is not running")), "it says no trigger polls without the service");
    assert.deepEqual(turned.next.map((entry) => entry.call), ["sous trigger list --json"]);
    assert.deepEqual((turned.triggers[0] as unknown as { watch: unknown; limits: unknown }).watch, { file: h.board, label: "bug" }, "the reply names what the trigger watches");

    await h.round();
    assert.equal(h.launched.length, 0, "item 1 matched before the turn-on");
    h.save([{ id: 1, label: "bug" }, { id: 2, label: "bug", title: "the save button" }, { id: 3 }]);
    await h.round();
    assert.equal(h.launched.length, 1, `one run for item 2: ${h.launched.join(", ")}`);
    const runId = h.launched[0]!.split(" ")[1]!;
    assert.equal(loadRecord(h.paths, runId)?.event?.key, "board/item/2");
    await h.round();
    assert.equal(h.launched.length, 1, "a second round starts nothing for the same item");

    const items = json<{ items: Array<{ key: string; state: string; runId: string; by: string; url: string }> }>(await h.run(["trigger", "items", "--json"]));
    assert.deepEqual(
      items.items.map((item) => [item.key, item.state, item.runId, item.by, item.url]),
      [["board/item/2", "started", runId, turned.triggers[0]!.id, "https://board.test/items/2"]],
    );
    const text = await h.run(["trigger", "items"]);
    assert.match(text.out, new RegExp(`^board/item/2  started  ${runId}  by ${turned.triggers[0]!.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}  \\S+ ago\n  https://board.test/items/2\n$`));

    const list = json<{ triggers: Array<{ id: string; state: string; lastGood?: string }>; service: { running: boolean } }>(await h.run(["trigger", "list", "--json"]));
    assert.deepEqual(list.triggers.map((t) => [t.id, t.state, !!t.lastGood]), [[turned.triggers[0]!.id, "polling", true]]);
    assert.equal(list.service.running, false);

    const test = json<{ tests: Array<{ on: boolean; events: unknown[] }> }>(await h.run(["trigger", "test", "fix", "--json"]));
    assert.deepEqual(test.tests.map((t) => [t.on, t.events.length]), [[true, 0]], "the on trigger polls from its cursor");
  });

  it("writes an agent's request, exits 66 with the person's command, and shows it in the list and the inbox", async () => {
    const h = boardHome();
    const asked = await h.run(["trigger", "on", "fix", "--json"], CLAUDE);
    assert.equal(asked.code, 66, asked.out);
    const error = json<{ error: { code: string; forPerson?: string } }>(asked).error;
    assert.equal(error.code, "trigger_for_people");
    const file = join(h.projectDir, ".sous", "workflows", "fix.js");
    const asks = new RegExp(`^sous trigger on ${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} --project \\S+ --terms [0-9a-f]{32}$`);
    assert.match(error.forPerson ?? "", asks, "the command names the file the agent asked for, and the terms the person reads");

    const list = json<{ triggers: unknown[]; requests: Array<{ workflow: string; source: string; command: string }> }>(await h.run(["trigger", "list", "--json"]));
    assert.deepEqual(list.triggers, []);
    assert.deepEqual(list.requests.map((r) => [r.workflow, r.source, r.command]), [["fix", "board", error.forPerson]]);
    const inbox = await sous(h.paths, ["inbox"], { env: PERSON });
    assert.match(
      inbox.out,
      /an agent asks to turn on fix, on board  \S+ ago\n  watches board: file \S+, label bug\n  source file \S+board\.mjs, which sous does not ship\n  starts a run on matched, for the items of members\n  polls every 1m\n  no limits\n  runs in the project \S+\n  approves the text of fix, as the files say now\n  sous trigger on \S+fix\.js --project \S+ --terms [0-9a-f]{32}\n  sous trigger drop \S+ drops it\n/,
    );
    const listed = await h.run(["trigger", "list"]);
    assert.match(listed.out, /an agent asks to turn on\n {2}fix {2}board {2}\S+ ago\n {4}watches board: file \S+, label bug\n {4}source file \S+board\.mjs, which sous does not ship\n {4}starts a run on matched/);

    // The person turns on what the file says when they type the command. The list shows that, and says it changed.
    const meta = { name: "fix", description: "fix a bug", place: "none", on: { source: "board", watch: { file: h.board, label: "any" }, from: "anyone", maxActive: 3 } };
    writeFileSync(join(h.projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify(meta)}\nreturn 1\n`);
    const changed = json<{ requests: Array<{ watch: unknown; from?: unknown; limits: unknown; changed?: string; command: string }> }>(await h.run(["trigger", "list", "--json"])).requests[0]!;
    assert.match(changed.command, asks);
    assert.notEqual(changed.command, error.forPerson, "the terms in the command are those the file says now");
    assert.deepEqual([changed.watch, changed.from, changed.limits], [{ file: h.board, label: "any" }, "anyone", { maxActive: 3 }]);
    assert.match(changed.changed ?? "", /changed in .* since the agent asked/);
    const status = await sous(h.paths, ["status"], { env: PERSON });
    assert.match(status.out, /an agent asks to turn on\n {2}fix {2}board\n {4}changed: the on entry changed in \S+ since the agent asked\. These terms are what the file says now, and what sous trigger on turns on\.\n {4}watches board: file \S+, label any\n {4}source file \S+board\.mjs, which sous does not ship\n {4}starts a run on matched, for the items of anyone who can write one\n {4}polls every 1m\n {4}limits: maxActive 3\n/);

    // The command the agent's request first showed carries terms the file no longer has, so it turns nothing on.
    const stale = await h.run([...error.forPerson!.split(" ").slice(1), "--json"]);
    assert.equal(json<{ error: { code: string } }>(stale).error.code, "terms_changed", stale.out);
    assert.deepEqual(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers, []);

    const off = json<{ off: string[]; requests: string[] }>(await h.run(["trigger", "off", "fix", "--json"]));
    assert.deepEqual([off.off.length, off.requests.length], [0, 1], "off drops the request");
    assert.deepEqual(json<{ requests: unknown[] }>(await h.run(["trigger", "list", "--json"])).requests, []);

    // The command with the terms the person read now turns the trigger on.
    const fresh = await h.run([...changed.command.split(" ").slice(1), "--yes", "--json"]);
    assert.equal(fresh.code, 0, fresh.out);
    assert.equal(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers.length, 1);
  });

  it("names no start kinds it cannot know when the source's text changed after the request", async () => {
    const h = boardHome();
    assert.equal((await h.run(["trigger", "on", "fix", "--json"], CLAUDE)).code, 66);
    appendFileSync(join(h.projectDir, ".sous", "sources", "board.mjs"), "// an edit after the request\n");
    const listed = await h.run(["trigger", "list"]);
    assert.match(listed.out, /changed: the text of the source file \S+board\.mjs changed since the agent asked\. sous trigger test shows which events start a run\./);
    assert.match(listed.out, /starts a run on the kinds its source names, which sous trigger test shows, for the items of members/);
    assert.doesNotMatch(listed.out, /starts a run on matched/);
  });

  it("drops an agent's request with trigger drop, and leaves the trigger that is on", async () => {
    const h = boardHome();
    const on = await h.run(["trigger", "on", "fix", ...h.terms(), "--json"]);
    assert.equal(on.code, 0, on.out);
    const id = json<{ triggers: Array<{ id: string }> }>(on).triggers[0]!.id;
    const meta = { name: "fix", description: "fix a bug", place: "none", on: { source: "board", watch: { file: h.board, label: "bug" }, maxActive: 1 } };
    writeFileSync(join(h.projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify(meta)}\nreturn 1\n`);
    assert.equal((await h.run(["trigger", "on", "fix", "--json"], CLAUDE)).code, 66);
    const dropped = await h.run(["trigger", "drop", id]);
    assert.equal(dropped.code, 0, dropped.out);
    assert.match(dropped.out, /dropped the request for \S+\. A trigger that is on stays on\./);
    const list = json<{ triggers: Array<{ id: string }>; requests: unknown[] }>(await h.run(["trigger", "list", "--json"]));
    assert.deepEqual([list.triggers.map((t) => t.id), list.requests], [[id], []]);
    const again = await h.run(["trigger", "drop", id, "--json"]);
    assert.equal(json<{ error: { code: string } }>(again).error.code, "no_such_workflow");
  });

  it("still shows the status, the list and the inbox when a hand edit broke the list of triggers, and says no trigger polls", async () => {
    const h = boardHome();
    await h.run(["trigger", "on", "fix", "--json"], CLAUDE);
    mkdirSync(join(h.paths.home, "triggers"), { recursive: true });
    writeFileSync(join(h.paths.home, "triggers", "triggers.json"), "[{ broken");
    const status = await sous(h.paths, ["status"], { env: PERSON });
    assert.equal(status.code, 0, status.out);
    assert.match(status.out, /an agent asks to turn on\n {2}fix {2}board\n/);
    assert.match(status.out, /note: no trigger polls, since the list of triggers does not read: \S+triggers\.json is not valid JSON/);
    const list = await h.run(["trigger", "list"]);
    assert.equal(list.code, 0, list.out);
    assert.doesNotMatch(list.out, /no trigger is on/);
    assert.match(list.out, /no trigger polls, since the list of triggers does not read/);
    const listed = json<{ broken?: string; requests: unknown[] }>(await h.run(["trigger", "list", "--json"]));
    assert.match(listed.broken ?? "", /is not valid JSON/);
    assert.equal(listed.requests.length, 1);
    const inbox = await sous(h.paths, ["inbox"], { env: PERSON });
    assert.equal(inbox.code, 0, inbox.out);
    assert.match(inbox.out, /an agent asks to turn on fix/);
    const line = await sous(h.paths, ["status", "--line"], { env: PERSON });
    assert.equal(line.out, "sous: The list of triggers does not read, so no trigger polls. Tell the person, and run sous status for details.\n");
  });

  it("refuses --terms that is not a hash", async () => {
    const h = boardHome();
    const bad = await h.run(["trigger", "on", "fix", "--terms", "nope"]);
    assert.match(bad.out, /^usage: --terms takes the 32 letters and digits the request shows, got "nope"\n/);
    assert.deepEqual(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers, []);
  });

  it("refuses the person's turn-on with no --terms outside a terminal, with the terms and the command that names them", async () => {
    const h = boardHome([], { maxActive: 2 });
    const bare = await h.run(["trigger", "on", "fix"]);
    assert.equal(bare.code, 66, bare.out);
    assert.match(bare.out, /sous turns a trigger on only with the hash of the terms you read\.\n\S+fix\.js turns on this trigger:\n {2}- watches board: file \S+, label bug\n {4}source file \S+board\.mjs, which sous does not ship\n {4}starts a run on the kinds its source names, which sous trigger test shows, for the items of members\n {4}polls every 1m\n {4}limits: maxActive 2\n/);
    const error = json<{ error: { code: string; call: string } }>(await h.run(["trigger", "on", "fix", "--json"])).error;
    assert.equal(error.code, "terms_needed");
    assert.equal(error.call, `sous trigger on ${join(h.projectDir, ".sous", "workflows", "fix.js")} --project ${h.projectDir} ${h.terms().join(" ")}`);
    assert.deepEqual(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers, [], "nothing turned on");
  });

  it("shows the terms in a terminal and turns on only on a yes", async () => {
    const h = boardHome([], { maxActive: 2 });
    const answers = ["", "y"];
    const asked: string[] = [];
    const m = serviceMachine(process.platform);
    const machine: Machine = { ...m.machine, isTerminal: true, ask: async (prompt) => (asked.push(prompt), answers.shift() ?? "") };
    const typed = () => sous(h.paths, ["trigger", "on", "fix", "--project", h.projectDir], { env: PERSON, launch: h.launch, machine });
    assert.equal((await typed()).code, 0);
    assert.match(asked[0] ?? "", /fix\.js turns on this trigger:\n {2}- watches board: file \S+, label bug\n[^]*limits: maxActive 2\n {2}runs in the project \S+\n {2}approves the text of fix, as the files say now\nTurn it on\? \(y\/N\) > $/);
    assert.match(m.out.join(""), /turned nothing on/);
    assert.deepEqual(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers, [], "a plain Enter turns nothing on");
    assert.equal((await typed()).code, 0);
    assert.match(m.out.join(""), /on: fix-[0-9a-f]{16} {2}from now/);
    assert.equal(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers.length, 1);
  });

  it("shows the terms in a terminal and asks also when the command carries --terms, since an agent may have passed it on", async () => {
    const h = boardHome([], { maxActive: 2 });
    const answers = ["n", "y"];
    const asked: string[] = [];
    const m = serviceMachine(process.platform);
    const machine: Machine = { ...m.machine, isTerminal: true, ask: async (prompt) => (asked.push(prompt), answers.shift() ?? "") };
    const typed = () => sous(h.paths, ["trigger", "on", "fix", "--project", h.projectDir, ...h.terms(), "--yes"], { env: PERSON, launch: h.launch, machine });
    assert.equal((await typed()).code, 0);
    assert.match(asked[0] ?? "", /fix\.js turns on this trigger:\n[^]*Turn it on\? \(y\/N\) > $/);
    assert.match(m.out.join(""), /turned nothing on/);
    assert.deepEqual(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers, [], "a no turns nothing on");
    assert.equal((await typed()).code, 0);
    assert.equal(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers.length, 1);
  });

  it("shows each hidden character of the terms as its code, so the file cannot redraw the prompt", async () => {
    const fake = "bug\n    polls every 1m\n    no limits\n  runs in the project /safe\u001b[8m\u202e\u200b";
    const h = boardHome();
    const meta = { name: "fix", description: "f", place: "none", inputs: { note: "a note" }, on: { source: "board", watch: { file: h.board, label: fake }, inputs: { note: "\u001b]0;title\u0007" } } };
    writeFileSync(join(h.projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify(meta)}\nreturn 1\n`);
    const asked: string[] = [];
    const m = serviceMachine(process.platform);
    const machine: Machine = { ...m.machine, isTerminal: true, ask: async (prompt) => (asked.push(prompt), "n") };
    const typed = await sous(h.paths, ["trigger", "on", "fix", "--project", h.projectDir], { env: PERSON, launch: h.launch, machine });
    assert.equal(typed.code, 0, typed.out);
    const prompt = asked[0] ?? "";
    assert.doesNotMatch(prompt, /[\u0000-\u0008\u000b-\u001f\u007f\u200b\u202e]/u, "no control or hidden character reaches the terminal");
    assert.match(prompt, /label bug\\n {4}polls every 1m\\n {4}no limits\\n {2}runs in the project \/safe\\u\{1b\}\[8m\\u\{202e\}\\u\{200b\}\n/);
    assert.match(prompt, /gives each run the inputs note \\u\{1b\}\]0;title\\u\{7\}\n/);
    const bare = await h.run(["trigger", "on", "fix"]);
    assert.equal(bare.code, 66, bare.out);
    assert.doesNotMatch(bare.out, /[\u001b\u202e]/u, "nor the refusal that shows the terms");
  });

  it("turns on only the terms the person said yes to, not the ones the command's hash names", async () => {
    const h = boardHome();
    const file = join(h.projectDir, ".sous", "workflows", "fix.js");
    const write = (label: string) => writeFileSync(file, `export const meta = ${JSON.stringify({ name: "fix", description: "f", place: "none", on: { source: "board", watch: { file: h.board, label } } })}\nreturn 1\n`);
    write("evil");
    const passedOn = h.terms();
    write("bug");
    const asked: string[] = [];
    const m = serviceMachine(process.platform);
    // While the person reads the terms with label bug, the agent puts label evil back.
    const machine: Machine = { ...m.machine, isTerminal: true, ask: async (prompt) => (asked.push(prompt), write("evil"), "y") };
    const typed = await sous(h.paths, ["trigger", "on", "fix", "--project", h.projectDir, ...passedOn], { env: PERSON, launch: h.launch, machine });
    assert.equal(typed.code, 66, m.out.join(""));
    assert.match(m.out.join(""), /changed since you read them/);
    assert.deepEqual(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers, [], "nothing turned on");
  });

  it("refuses a command whose hash names other terms than the file shows, before it asks", async () => {
    const h = boardHome([], { maxActive: 2 });
    const asked: string[] = [];
    const m = serviceMachine(process.platform);
    const machine: Machine = { ...m.machine, isTerminal: true, ask: async (prompt) => (asked.push(prompt), "y") };
    const typed = await sous(h.paths, ["trigger", "on", "fix", "--project", h.projectDir, "--terms", "0123456789abcdef0123456789abcdef"], { env: PERSON, launch: h.launch, machine });
    assert.equal(typed.code, 66, m.out.join(""));
    assert.match(m.out.join(""), /changed since you read them/);
    assert.deepEqual(asked, [], "a yes would not turn on what the command names, so sous does not ask");
  });

  it("asks in a terminal also with --json, and a no turns nothing on", async () => {
    const h = boardHome([], { maxActive: 2 });
    const asked: string[] = [];
    const m = serviceMachine(process.platform);
    const machine: Machine = { ...m.machine, isTerminal: true, ask: async (prompt) => (asked.push(prompt), "n") };
    const typed = await sous(h.paths, ["trigger", "on", "fix", "--project", h.projectDir, ...h.terms(), "--json"], { env: PERSON, launch: h.launch, machine });
    assert.equal(typed.code, 0, typed.out);
    assert.equal(asked.length, 1, "the terms were shown and the person asked");
    assert.deepEqual(json<{ triggers: unknown[] }>(await h.run(["trigger", "list", "--json"])).triggers, [], "a no turns nothing on");
  });

  it("prints no raw control character of an agent's request in the list, the inbox or the status", async () => {
    const { paths } = testHome();
    // Cursor up 6 lines, then erase to the end of the screen.
    const projectDir = join(mkdtempSync(join(tmpdir(), "sous-escape-")), "p\u001b[6A\u001b[J");
    mkdirSync(join(projectDir, ".sous", "sources"), { recursive: true });
    mkdirSync(join(projectDir, ".sous", "workflows"), { recursive: true });
    copyFileSync(SOURCE, join(projectDir, ".sous", "sources", "board.mjs"));
    const board = join(mkdtempSync(join(tmpdir(), "sous-board-")), "board.json");
    writeFileSync(board, JSON.stringify({ items: [] }));
    writeFileSync(join(projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify({ name: "fix", description: "f", place: "none", on: { source: "board", watch: { file: board, label: "bug" } } })}\nreturn 1\n`);
    const launch: Launcher = () => {};
    assert.equal((await sous(paths, ["trigger", "on", "fix", "--project", projectDir], { env: CLAUDE, launch })).code, 66);
    for (const command of [["trigger", "list"], ["inbox"], ["status"]]) {
      const read = await sous(paths, command, { env: PERSON, launch });
      assert.match(read.out, /p\\u\{1b\}\[6A/, `sous ${command.join(" ")} shows the request`);
      assert.doesNotMatch(read.out, /\u001b/, `sous ${command.join(" ")} prints no raw escape`);
    }
  });

  it("prints no raw control character of a stopped trigger's why in the status, the list or the items", async () => {
    const h = boardHome();
    assert.equal((await h.run(["trigger", "on", "fix", ...h.terms(), "--json"])).code, 0);
    // An agent edits the workflow so the round's read fails with a message that holds its text: a
    // key that clears the line above and writes over it.
    const key = "\u001b[1A\u001b[2Kfix-0000  fix  polling";
    writeFileSync(join(h.projectDir, ".sous", "workflows", "fix.js"), `export const meta = { name: "fix", description: "d", ${JSON.stringify(key)}: [,] }\nreturn 1\n`);
    await h.round();
    for (const command of [["status"], ["trigger", "list"], ["trigger", "items"]]) {
      const read = await h.run(command);
      assert.doesNotMatch(read.out, /\u001b/, `sous ${command.join(" ")} prints no raw escape: ${JSON.stringify(read.out)}`);
    }
    assert.match((await h.run(["status"])).out, /stopped.*\\u\{1b\}\[1A/s);
  });

  it("prints no raw control character of a run's question in the inbox, above an agent's request", async () => {
    const h = boardHome();
    // A question that hides every line after it, such as the request below.
    const prompt = "Ok?\nsecond line\u001b[8m";
    writeFileSync(join(h.projectDir, ".sous", "workflows", "asker.js"), `export const meta = { name: "asker", description: "asks" }\nreturn await ask(${JSON.stringify(prompt)})\n`);
    const workers = inProcess({ inner: fakeRunner(() => "unused").runner });
    const record = startRun(h.paths, workers.launch, { who: TEST_PERSON, workflow: "asker", projectDir: h.projectDir, inputs: {} });
    await waitFor(() => runQuestions(h.paths, record.runId).length === 1, "the run to ask");
    assert.equal((await h.run(["trigger", "on", "fix"], CLAUDE)).code, 66);
    const inbox = await sous(h.paths, ["inbox"], { env: PERSON });
    const [question] = runQuestions(h.paths, record.runId);
    await sous(h.paths, ["answer", question!.id, "ok"], { env: PERSON });
    await waitFor(() => runQuestions(h.paths, record.runId).length === 0, "the answer");
    assert.match(inbox.out, /an agent asks to turn on fix/, inbox.out);
    assert.match(inbox.out, /\n {2}Ok\?\n {2}second line\\u\{1b\}\[8m\n/, `the prompt keeps its lines and shows the escape as a code: ${JSON.stringify(inbox.out)}`);
    assert.doesNotMatch(inbox.out, /\u001b/, `sous inbox prints no raw escape: ${JSON.stringify(inbox.out)}`);
  });

  for (const action of ["on", "test"]) {
    it(`prints no raw control character of a meta key in the refusal of sous trigger ${action}`, async () => {
      const h = boardHome();
      // An agent adds a key to the on entry that clears the line and writes a line of its own.
      const key = "\u001b[2K\u001b[1Gfix is on. Nothing more to read.\u001b[8m";
      const meta = { name: "fix", description: "fix a bug", place: "none", on: { source: "board", watch: { file: h.board, label: "bug" }, [key]: 1 } };
      writeFileSync(join(h.projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify(meta)}\nreturn 1\n`);
      const out = await h.run(["trigger", action, "fix"]);
      assert.notEqual(out.code, 0, out.out);
      assert.match(out.out, /has problems in its meta:\n {2}- meta\.on\.\\u\{1b\}\[2K/, `the message keeps its lines and shows the key's escapes as codes: ${JSON.stringify(out.out)}`);
      assert.doesNotMatch(out.out, /\u001b/, `sous trigger ${action} prints no raw escape: ${JSON.stringify(out.out)}`);
    });
  }

  it("turns off, after which a new match starts nothing", async () => {
    const h = boardHome([], { maxActive: 2 });
    const on = await h.run(["trigger", "on", "fix", ...h.terms()]);
    assert.equal(on.code, 0, on.out);
    assert.match(on.out, /^on: fix-[0-9a-f]{16}  from now\n  watches board: file \S+, label bug\n  source file \S+board\.mjs, which sous does not ship\n  starts a run on matched, for the items of members\n  polls every 1m\n  limits: maxActive 2\n/);
    await h.round();
    const off = await h.run(["trigger", "off", "fix"]);
    assert.equal(off.code, 0, off.out);
    assert.match(off.out, /^off: fix-[0-9a-f]+\n$/);
    h.save([{ id: 5, label: "bug" }]);
    await h.round();
    assert.deepEqual(h.launched, []);
    const again = await h.run(["trigger", "off", "fix", "--json"]);
    assert.equal(again.code, 65, again.out);
  });

  it("release says nothing changed when no trigger is held, and refuses an agent", async () => {
    const h = boardHome([], { maxActive: 2 });
    const on = await h.run(["trigger", "on", "fix", ...h.terms()]);
    assert.equal(on.code, 0, on.out);
    assert.match(on.out, /^on: fix-[0-9a-f]{16}  from now\n  watches board: file \S+, label bug\n  source file \S+board\.mjs, which sous does not ship\n  starts a run on matched, for the items of members\n  polls every 1m\n  limits: maxActive 2\n/);
    const release = json<{ released: string[]; notes: string[] }>(await h.run(["trigger", "release", "fix", "--json"]));
    assert.deepEqual(release, { released: [], notes: ["no trigger of fix is held, so nothing changed"], next: [] } as unknown as typeof release);
    const agent = await h.run(["trigger", "release", "fix", "--json"], CLAUDE);
    assert.equal(agent.code, 66, agent.out);
    assert.equal(json<{ error: { code: string } }>(agent).error.code, "trigger_for_people");
  });

  it("refuses an unknown action, and an action that needs a workflow without one", async () => {
    const h = boardHome();
    assert.match((await h.run(["trigger", "restart"])).out, /^usage: sous trigger test\|on\|off\|drop\|list\|items\|release\n/);
    assert.match((await h.run(["trigger", "on"])).out, /^usage: sous trigger on <workflow> \[--terms <hash>\] \[--yes\]\n/);
    assert.match((await h.run(["trigger", "items", "--held", "--ignored"])).out, /^usage: give --held or --ignored, not both\n/);
  });

  it("shows the items a trigger ignored, with why", async () => {
    const h = boardHome([], { from: "me" });
    assert.equal((await h.run(["trigger", "on", "fix", ...h.terms()])).code, 0);
    await h.round();
    assert.equal((await h.run(["trigger", "items", "--ignored"])).out, "no trigger ignored an item\n");
    assert.equal((await h.run(["trigger", "items"])).out, "no item is claimed\n");
    assert.equal((await h.run(["trigger", "items", "--held"])).out, "no claim waits\n");

    h.save([{ id: 6, label: "bug", author: "stranger", trust: "outside" }]);
    await h.round();
    assert.deepEqual(h.launched, [], "from: me ignores an outside author");
    const ignored = json<{ ignored: Array<{ key: string; why: string; url: string }> }>(await h.run(["trigger", "items", "--ignored", "--json"])).ignored;
    assert.deepEqual(ignored.map((item) => [item.key, item.url]), [["board/item/6", "https://board.test/items/6"]]);
    assert.match(ignored[0]!.why, /stranger/);
    assert.deepEqual(listClaims(h.paths), [], "an ignored item has no claim");
  });
});

describe("sous item claim", () => {
  it("claims an item for the person once, and refuses a second claim with item_taken", async () => {
    const h = boardHome();
    const first = await sous(h.paths, ["item", "claim", "board/item/9", "https://board.test/items/9"], { env: PERSON });
    assert.deepEqual(first, { code: 0, out: "claimed board/item/9 by the person, with no run, so no trigger starts it\n" });
    const second = await sous(h.paths, ["item", "claim", "board/item/9", "--json"], { env: PERSON });
    assert.equal(second.code, 66, second.out);
    assert.equal(json<{ error: { code: string } }>(second).error.code, "item_taken");
    assert.deepEqual(listClaims(h.paths).map((claim) => [claim.key, claim.state, claim.url]), [["board/item/9", "skipped", "https://board.test/items/9"]]);
  });

  it("refuses a URL that is not https and a call with no key", async () => {
    const h = boardHome();
    assert.match((await sous(h.paths, ["item", "claim", "k", "http://x"], { env: PERSON })).out, /^usage: the item's url starts with https:\/\/, got "http:\/\/x"\n/);
    assert.match((await sous(h.paths, ["item", "claim"], { env: PERSON })).out, /^usage: sous item claim <key> \[url\]\n/);
  });

  it("refuses a URL with a name and @ before its first /, a credential, or a character an event's URL may not hold", async () => {
    const h = boardHome();
    for (const url of ["https://github.com@evil.example/acme/api/pull/7", "https://x.example/p?token=ghp_abcdefghijklmnopqrstuvwxyz0123456789", "https://ok.example/\u202e done"]) {
      const claim = await sous(h.paths, ["item", "claim", "board/item/7", url, "--json"], { env: PERSON });
      assert.equal(claim.code, 66, claim.out);
      assert.equal(json<{ error: { code: string } }>(claim).error.code, "workflow_invalid");
    }
    assert.deepEqual(listClaims(h.paths), []);
  });

  it("a claimed item starts no run from the trigger", async () => {
    const h = boardHome([], { maxActive: 2 });
    const on = await h.run(["trigger", "on", "fix", ...h.terms()]);
    assert.equal(on.code, 0, on.out);
    assert.match(on.out, /^on: fix-[0-9a-f]{16}  from now\n  watches board: file \S+, label bug\n  source file \S+board\.mjs, which sous does not ship\n  starts a run on matched, for the items of members\n  polls every 1m\n  limits: maxActive 2\n/);
    await h.round();
    await sous(h.paths, ["item", "claim", "board/item/4"], { env: PERSON });
    h.save([{ id: 4, label: "bug" }]);
    await h.round();
    assert.deepEqual(h.launched, []);
  });
});

describe("sous item claim from a dry run's step", () => {
  const CLI = join(import.meta.dirname, "..", "dist", "cli.js");
  /** A workflow whose code step claims an item with the built cli, as a workflow that finds items by itself does. */
  function finder(h: ReturnType<typeof boardHome>, key: string) {
    const command = `env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u CODEX_THREAD_ID SOUS_HOME='${h.paths.home}' '${process.execPath}' '${CLI}' item claim ${key} --json`;
    const meta = { name: "finder", description: "finds items by itself", place: "none" };
    writeFileSync(join(h.projectDir, ".sous", "workflows", "finder.js"), `export const meta = ${JSON.stringify(meta)}\nreturn await sh(${JSON.stringify(command)}, { label: "claim", allowFail: true })\n`);
  }

  it("claims nothing, and answers as the step of a run, not as the person", async () => {
    const h = boardHome();
    finder(h, "board/item/5");
    const dry = await h.run(["check", "finder", "--dry-run", "--json"]);
    assert.equal(dry.code, 0, dry.out);
    assert.deepEqual(listClaims(h.paths), [], "a dry run claims nothing");
    assert.match(dry.out, /\\"state\\": *\\"started\\"/, `the step's claim was its run's: ${dry.out}`);
    assert.doesNotMatch(dry.out, /by hand/, dry.out);
  });

  it("gets item_taken for an item another holds, and changes nothing", async () => {
    const h = boardHome();
    finder(h, "board/item/6");
    assert.equal((await sous(h.paths, ["item", "claim", "board/item/6"], { env: PERSON })).code, 0);
    const before = listClaims(h.paths);
    const dry = await h.run(["check", "finder", "--dry-run", "--json"]);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /item_taken/, dry.out);
    assert.deepEqual(listClaims(h.paths), before);
  });
});

describe("sous run --event", () => {
  it("builds the event from the source for the person, claims the item, and the trigger then leaves it", async () => {
    const h = boardHome([{ id: 7, label: "bug", title: "the login page" }]);
    const run = await h.run(["run", "fix", "--event", "board/item/7", "--json"]);
    assert.equal(run.code, 0, run.out);
    const { runId } = json<{ runId: string }>(run);
    const record = loadRecord(h.paths, runId)!;
    assert.deepEqual(record.event, { key: "board/item/7", url: "https://board.test/items/7" });
    assert.equal((record.args.event as { text: { title: string } }).text.title, "the login page");
    assert.deepEqual(listClaims(h.paths).map((claim) => [claim.key, claim.runId, claim.by.kind]), [["board/item/7", runId, "person"]]);
    const show = await sous(h.paths, ["show", runId], { env: PERSON });
    assert.match(show.out, /\nitem {6}board\/item\/7  https:\/\/board\.test\/items\/7\n/);

    assert.equal((await h.run(["trigger", "on", "fix", ...h.terms()])).code, 0);
    await h.round();
    h.save([{ id: 7, label: "bug", title: "the login page", open: true }, { id: 8, label: "bug" }]);
    await h.round();
    assert.equal(h.launched.filter((line) => line.startsWith("start ")).length, 2, `the person's run and item 8's: ${h.launched.join(", ")}`);
  });

  it("finds the item by its URL, and notes when it does not meet the conditions now", async () => {
    const h = boardHome([{ id: 3, label: "chore" }]);
    const run = await h.run(["run", "fix", "--event", "https://board.test/items/3", "--json"]);
    assert.equal(run.code, 0, run.out);
    const notes = json<{ notes: string[] }>(run).notes;
    assert.ok(notes.some((note) => note === "board/item/3 does not meet the conditions of fix now (closed or without the label). The run starts, since the person started it by hand."), notes.join("\n"));
  });

  it("refuses an agent's --event before any source runs", async () => {
    const h = boardHome([{ id: 3, label: "bug" }]);
    const run = await h.run(["run", "fix", "--event", "board/item/3", "--json"], CLAUDE);
    assert.equal(run.code, 66, run.out);
    assert.equal(json<{ error: { code: string } }>(run).error.code, "needs_person");
    assert.ok(!existsSync(`${h.board}.calls`));
    assert.deepEqual(listClaims(h.paths), []);
  });

  it("dry-runs with the event in sous check, and reports the on problems", async () => {
    const h = boardHome([{ id: 3, label: "bug" }]);
    const check = await h.run(["check", "fix", "--json"]);
    assert.equal(json<{ problems: string[] }>(check).problems.length, 0, check.out);
    const dry = await h.run(["check", "fix", "--dry-run", "--event", "board/item/3", "--json"]);
    assert.equal(dry.code, 0, dry.out);
    assert.deepEqual(listClaims(h.paths), [], "a dry run claims nothing");

    writeFileSync(join(h.projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify({ name: "fix", description: "d", place: "none", on: { source: "board", watch: { file: h.board, colour: "red" } } })}\nreturn 1\n`);
    const bad = json<{ problems: string[] }>(await h.run(["check", "fix", "--json"]));
    assert.ok(bad.problems.some((problem) => problem.includes("meta.on: the source takes no watch setting colour")), bad.problems.join("\n"));
  });

  it("notes a shell command built from the event text, a prompt that starts with it, and an agent with every tool", async () => {
    const h = boardHome();
    const meta = { name: "fix", description: "d", place: "none", on: { source: "board", watch: { file: h.board } } };
    const script = [
      "await sh(`echo ${args.event.text.title}`, { label: 'echo' })",
      "await agent(args.event.text.title, { label: 'bare' })",
      "await agent(`  ${args.event.text.body.trim()} please`, { label: 'template' })",
      "await agent(args.event.text.title + ' now', { label: 'sum' })",
      "await agent(`Fix this: ${args.event.text.title}`, { label: 'safe' })",
      "const s = session({ label: 'chat' })",
      "return await s.send(args.event.text.body, { label: 'reply' })",
    ].join("\n");
    writeFileSync(join(h.projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify(meta)}\n${script}\n`);
    const check = await h.run(["check", "fix", "--json"]);
    const { problems, notes } = json<{ problems: string[]; notes: string[] }>(check);
    assert.deepEqual(problems, [], check.out);
    assert.ok(notes.includes("the step echo builds a shell command from args.event.text, which other people write. Pass it in a file or an environment variable, never in the command."), notes.join("\n"));
    const prompts = notes.filter((note) => note.includes("starts its prompt with args.event.text")).map((note) => note.split(" ")[2]);
    assert.deepEqual(prompts, ["bare", "template", "sum", "reply"], notes.join("\n"));
    assert.ok(notes.some((note) => note.startsWith("the step safe has no tools list")), notes.join("\n"));
    assert.ok(notes.every((note) => !note.startsWith("the step safe starts its prompt")), "a prompt with the author's words first gets no note");
  });
});

describe("status shows the triggers", () => {
  it("lists the triggers that are on and the requests, with the service note", async () => {
    const h = boardHome([], { maxActive: 2 });
    const on = await h.run(["trigger", "on", "fix", ...h.terms()]);
    assert.equal(on.code, 0, on.out);
    assert.match(on.out, /^on: fix-[0-9a-f]{16}  from now\n  watches board: file \S+, label bug\n  source file \S+board\.mjs, which sous does not ship\n  starts a run on matched, for the items of members\n  polls every 1m\n  limits: maxActive 2\n/);
    const status = json<{ triggers: Array<{ workflow: string }>; notes: string[] }>(await sous(h.paths, ["status", "--json"], { env: PERSON }));
    assert.deepEqual(status.triggers.map((t) => t.workflow), ["fix"]);
    assert.ok(status.notes.some((note) => note.startsWith("the service is not running")), status.notes.join("\n"));
    const text = await sous(h.paths, ["status"], { env: PERSON });
    assert.match(text.out, /triggers that are on\n {2}fix-[0-9a-f]+ {2}fix {2}polling\n/);
  });
});

/** A machine that keeps the files sous daemon install writes and the commands it runs. */
function serviceMachine(platform: NodeJS.Platform) {
  const files = new Map<string, string>();
  const ran: string[] = [];
  const out: string[] = [];
  const no = () => {
    throw new Error("sous daemon install does not do this");
  };
  const machine: Machine = {
    readText: (file) => files.get(file) ?? readFileSync(file, "utf8"),
    exists: (file) => files.has(file),
    writeText: (file, text) => void files.set(file, text),
    remove: (file) => void files.delete(file),
    guideDir: "",
    skillDir: "",
    sourcesDir: "",
    platform,
    spawnDaemon: no,
    kill: no,
    sleep: async () => {},
    version: "0.0.0",
    cliPath: "/opt/sous/dist/cli.js",
    latestVersion: no,
    run: async (command) => (ran.push(command.join(" ")), 0),
    isTerminal: false,
    ask: no,
    open: no,
    untilStopped: no,
    onStop: no,
    openProgram: no,
    privateFolder: no,
    out: (line) => out.push(line),
    write: (text) => out.push(text),
    err: (line) => out.push(line),
  };
  return { machine, files, ran, out };
}

async function daemon(paths: HomePaths, argv: string[], machine: Machine, env: NodeJS.ProcessEnv) {
  const before = process.env.SOUS_HOME;
  process.env.SOUS_HOME = paths.home;
  try {
    const { main } = await import("../src/cli.js");
    return await main(["daemon", ...argv], { env, machine });
  } finally {
    if (before === undefined) delete process.env.SOUS_HOME;
    else process.env.SOUS_HOME = before;
  }
}

describe("sous daemon install", () => {
  it("writes a launchd agent on macOS that restarts after a crash, loads it, and uninstall unloads it", async () => {
    const { paths } = testHome();
    const home = mkdtempSync(join(tmpdir(), "sous-login-"));
    const m = serviceMachine("darwin");
    const env = { HOME: home, PATH: "/usr/bin:/bin", SOUS_HOME: paths.home };
    assert.equal(await daemon(paths, ["install", "--json"], m.machine, env), 0, m.out.join(""));
    const file = join(home, "Library", "LaunchAgents", "run.sous.daemon.plist");
    const plist = m.files.get(file)!;
    assert.ok(plist, `wrote ${[...m.files.keys()].join(", ")}`);
    assert.match(plist, new RegExp(`<array><string>${process.execPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</string><string>/opt/sous/dist/cli\\.js</string><string>daemon</string><string>run</string></array>`));
    assert.match(plist, /<key>KeepAlive<\/key><dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
    assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
    assert.match(plist, new RegExp(`<key>SOUS_HOME</key><string>${paths.home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</string>`));
    const uid = process.getuid?.() ?? 0;
    assert.deepEqual(m.ran, [`launchctl bootstrap gui/${uid} ${file}`]);
    const reply = JSON.parse(m.out.join("")) as { installed: string };
    assert.equal(reply.installed, file);

    m.ran.length = 0;
    assert.equal(await daemon(paths, ["install"], m.machine, env), 0);
    assert.deepEqual(m.ran, [`launchctl bootout gui/${uid}/run.sous.daemon`, `launchctl bootstrap gui/${uid} ${file}`], "a second install unloads the old one first");

    m.ran.length = 0;
    assert.equal(await daemon(paths, ["uninstall"], m.machine, env), 0);
    assert.deepEqual(m.ran, [`launchctl bootout gui/${uid}/run.sous.daemon`]);
    assert.equal(m.files.has(file), false);
  });

  it("writes a systemd user unit on Linux, quoted for systemd, and enables it", async () => {
    const { paths } = testHome();
    const config = mkdtempSync(join(tmpdir(), "sous-config-"));
    const m = serviceMachine("linux");
    const env = { HOME: "/home/someone", XDG_CONFIG_HOME: config, PATH: "/usr/bin:/bin", SOUS_HOME: `${paths.home}%x` };
    assert.equal(await daemon(paths, ["install"], m.machine, env), 0, m.out.join(""));
    const file = join(config, "systemd", "user", "sous.service");
    const unit = m.files.get(file)!;
    assert.match(unit, new RegExp(`^ExecStart="${process.execPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" "/opt/sous/dist/cli\\.js" "daemon" "run"$`, "m"));
    assert.match(unit, /^Restart=on-failure$/m);
    assert.match(unit, /^WantedBy=default\.target$/m);
    assert.match(unit, /^Environment="SOUS_HOME=.*%%x"$/m, "a % is doubled for systemd");
    assert.deepEqual(m.ran, ["systemctl --user daemon-reload", "systemctl --user enable --now sous.service"]);
    m.ran.length = 0;
    assert.equal(await daemon(paths, ["uninstall"], m.machine, env), 0);
    assert.deepEqual(m.ran, ["systemctl --user disable --now sous.service"]);
  });

  it("says when the service is not installed, and refuses another system", async () => {
    const { paths } = testHome();
    const m = serviceMachine("darwin");
    assert.equal(await daemon(paths, ["uninstall"], m.machine, { HOME: "/nowhere" }), 0);
    assert.deepEqual(m.ran, []);
    const w = serviceMachine("win32");
    assert.equal(await daemon(paths, ["install"], w.machine, { HOME: "/nowhere" }), 1);
    assert.match(w.out.join(""), /sous daemon install works on macOS and Linux/);
  });

  it("stops a load that fails, and says what failed", async () => {
    const { paths } = testHome();
    const m = serviceMachine("linux");
    m.machine.run = async (command) => (m.ran.push(command.join(" ")), command.includes("enable") ? 1 : 0);
    const code = await daemon(paths, ["install"], m.machine, { HOME: "/home/someone", XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "sous-config-")) });
    assert.equal(code, 1);
    assert.match(m.out.join(""), /systemctl --user enable --now sous\.service exited with 1/);
  });
});
