// sous2 status, log, tell, approve, stop, resume and discard (design 10.1) against real runs on the
// fakes: status lists what needs you first and shows a run with the command that answers what waits,
// log prints the events in full, follows them and prints a transcript, approve takes --exit and
// --note, an agent's own tell names the entry it came from, and discard prints the lines sous adds.
// status --tree shows a parallel step's branches, and approve needs the entry when two approvals wait.

import assert from "node:assert/strict";
import { cpSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { EventView, RunRow, RunView, WaitResult } from "@sous-run/sdk";
import { COMMANDS } from "../src/main.js";
import { ask, handoff, idOf, world, type World } from "./helpers/world.js";

const DRAFT = `steps:
  - id: draft
    prompt: Write the draft.
    handoff: [{ run: echo handoff-ok }]
    to: approve
  - id: approve
    approval: Is the draft ready?
    to:
      - { step: check }
      - { step: draft, name: redo }
  - id: check
    script: check.sh
`;

const GATE = `steps:
  - id: gate
    approval: Ship it?
    to:
      - { step: done, name: ship }
      - { step: redo }
  - id: redo
    prompt: Do it again.
`;

/** Starts a run with these words and gives its id. */
async function start(w: World, ...args: string[]): Promise<string> {
  const ran = await w.sous("run", ...args);
  assert.equal(ran.code, 0, ran.err);
  return idOf(ran);
}

const lines = (text: string) => text.split("\n");

test("status, log, tell, approve, stop, resume and discard are commands of sous2", () => {
  for (const name of ["status", "log", "tell", "approve", "stop", "resume", "discard"]) assert.ok(COMMANDS.includes(name), name);
});

test("approve picks an exit of the approval that waits, status shows it with the command that answers it, and resume takes --set", async (t) => {
  const w = await world(t, [{ match: "Write the draft", calls: [handoff("The draft is in draft.md.")] }]);
  w.write(".sous/workflows/draft.yaml", DRAFT);
  w.write("check.sh", "echo checked\n");
  const id = await start(w, "draft", "--place", "folder");
  const waiting = await w.sous("wait", id);
  assert.deepEqual(Object.values(waiting), [3, "approve.1 needs approval: Is the draft ready? Exits: check, redo.\n", ""]);

  const shown = lines((await w.sous("status", id)).out);
  const at = shown.indexOf("approve.1 needs approval: Is the draft ready? Exits: check, redo.");
  assert.ok(at > 0, shown.join("\n"));
  assert.equal(shown[at + 1], `  sous2 approve ${id} approve.1 [--exit check|redo] [--note "<text>"]`);
  assert.ok(lines((await w.sous("status")).out).includes("  approve.1 needs approval: Is the draft ready? Exits: check, redo."));

  assert.deepEqual(Object.values(await w.sous("stop", id)), [0, `Run ${id} is stopped.\n`, ""]);
  const harness = await w.sous("resume", id, "--set", "harness=codex");
  assert.deepEqual(Object.values(harness), [2, "", "sous2: --set harness=codex: a session cannot move to another program, so sous resume takes model and effort only.\n"]);
  assert.deepEqual(Object.values(await w.sous("resume", id, "--set", "draft.effort=high")), [0, `Run ${id} goes on.\n`, ""]);
  assert.equal((w.record(id).plan as { steps: Array<{ settings: { effort?: string } }> }).steps[0]!.settings.effort, "high");
  assert.equal((await w.sous("wait", id)).code, 3);

  const wrong = await w.sous("approve", id, "--exit", "nope");
  assert.deepEqual(Object.values(wrong), [2, "", "sous2: The approval approve.1 has no exit named nope. Its exits: check, redo.\n"]);
  const approved = await w.sous("approve", id, "approve", "--note", "Fine.");
  assert.deepEqual(Object.values(approved), [0, "Chose the exit check at approve.1.\n", ""]);
  const done = await w.sous("wait", id, "--json");
  assert.equal(done.code, 0, done.err);
  const answer = JSON.parse(done.out) as WaitResult;
  assert.deepEqual(
    { ...answer, scripts: answer.scripts.map((one) => ({ ...one, ms: 0 })) },
    {
      id,
      status: "done",
      result: "checked",
      waits: [],
      artifacts: [],
      scripts: [
        { entry: "draft.1", phase: "handoff", command: "echo handoff-ok", code: 0, ms: 0 },
        { entry: "check.1", phase: "step", command: "check.sh", code: 0, ms: 0 },
      ],
    },
  );
  const again = await w.sous("approve", id);
  assert.deepEqual(Object.values(again), [1, "", `sous2: Run ${id} is done, so there is nothing to approve.\n`]);
});

test("with two approvals waiting, each is approved by its run, with --exit and --note, and a choice on a stopped run waits for resume", async (t) => {
  const w = await world(t, [{ match: "Do it again", calls: [handoff("Did it again.")] }]);
  w.write(".sous/workflows/gate.yaml", GATE);
  const first = await start(w, "gate", "--place", "folder");
  const second = await start(w, "gate", "--place", "folder");
  for (const id of [first, second]) assert.equal((await w.sous("wait", id)).code, 3);

  const listed = lines((await w.sous("status")).out);
  assert.equal(listed.filter((line) => line === "  gate.1 needs approval: Ship it? Exits: ship, redo.").length, 2, listed.join("\n"));

  const notWaiting = await w.sous("approve", first, "redo.1");
  assert.equal(notWaiting.code, 1);
  assert.match(notWaiting.err, /^sous2: redo\.1 is not an approval that waits, so there is nothing to approve\./);

  const redo = await w.sous("approve", first, "--exit", "redo", "--note", "Again, shorter.");
  assert.deepEqual(Object.values(redo), [0, "Chose the exit redo at gate.1.\n", ""]);
  assert.deepEqual(Object.values(await w.sous("wait", first)), [0, "Did it again.\n", ""]);
  const redoTurn = w.turns().find((line) => line.prompt?.includes("Do it again."))!;
  assert.ok(redoTurn.prompt!.includes("Again, shorter."), redoTurn.prompt);

  assert.equal((await w.sous("stop", second)).code, 0);
  const later = await w.sous("approve", second, "gate.1");
  assert.deepEqual(Object.values(later), [0, `Chose the exit ship at gate.1. Run ${second} is stopped, so the choice waits for sous2 resume ${second}.\n`, ""]);
  assert.deepEqual(Object.values(await w.sous("resume", second)), [0, `Run ${second} goes on.\n`, ""]);
  assert.equal((await w.sous("wait", second)).code, 0);
});

test("status lists what needs you first, shows a run with what waits and its last events, tell answers, log prints the events and a transcript, and discard removes the run", async (t) => {
  const w = await world(t, [
    { match: "^The person answered", calls: [handoff("Built on SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "Fix the bug", calls: [handoff("Fixed the bug.")] },
  ]);
  w.write(".sous/workflows/store.yaml", "steps:\n  - id: build\n    prompt: Build the store.\n");
  assert.deepEqual(Object.values(await w.sous("status")), [0, "No runs yet. Start one with sous2 run.\n", ""]);

  const asking = await start(w, "store");
  assert.equal((await w.sous("wait", asking)).code, 3);
  const done = await start(w, "Fix the bug.", "--place", "folder");
  assert.equal((await w.sous("wait", done)).code, 0);

  // A run's folder outside runs/, which a run id with .. would reach (decision 78).
  const outside = join(w.home, "runs", "..", "x");
  cpSync(w.runDir(done), outside, { recursive: true });
  for (const command of ["status", "discard"]) {
    const ran = await w.sous(command, "../x");
    assert.deepEqual(Object.values(ran), [2, "", "sous2: There is no run ../x. sous2 status lists the runs.\n"], command);
  }
  assert.ok(existsSync(join(outside, "run.json")), "discard left the folder outside runs/");

  // The run that waits for the person comes first, though it is the older one.
  const rows = await w.sous("status", "--json");
  assert.equal(rows.code, 0, rows.err);
  assert.deepEqual(
    (JSON.parse(rows.out) as RunRow[]).map((row) => [row.id, row.status, row.waits.length]),
    [
      [asking, "waiting", 1],
      [done, "done", 0],
    ],
  );
  const list = lines((await w.sous("status")).out);
  assert.deepEqual(list.slice(0, 3), [`${asking}  waiting      store`, "  build.1 asks: Which database should I use?", `${done}  done         Fix the bug.`]);

  const view = JSON.parse((await w.sous("status", asking, "--json")).out) as RunView;
  assert.deepEqual([view.id, view.status, view.frame.steps[0]!.entries[0]!.state], [asking, "waiting", "waiting"]);
  const one = lines((await w.sous("status", asking)).out);
  assert.equal(one[0], `${asking}  waiting  store`);
  assert.equal(one[1], `folder: ${view.folder} (branch ${view.branch})`);
  assert.ok(one.includes("  build  waiting  (build.1 waiting)"), one.join("\n"));
  const question = one.indexOf("build.1 asks: Which database should I use?");
  assert.ok(question > 0, one.join("\n"));
  assert.equal(one[question + 1], `  sous2 tell ${asking} build.1 "<answer>"`);
  const last = one.indexOf("last events:");
  assert.ok(last > question, one.join("\n"));
  assert.ok(one.slice(last + 1).some((line) => /^ {2}#\d+ {2}question from build\.1 to person$/.test(line)), one.join("\n"));

  assert.deepEqual(Object.values(await w.sous("tell", asking, "build", "Use SQLite.")), [0, "Sent to build.1.\n", ""]);
  assert.deepEqual(Object.values(await w.sous("wait", asking)), [0, "Built on SQLite.\n", ""]);
  const refused = await w.sous("tell", asking, "More.");
  assert.deepEqual(Object.values(refused), [1, "", `sous2: Run ${asking} is done, so no step reads a message to it.\n`]);

  const log = await w.sous("log", asking);
  assert.equal(log.code, 0, log.err);
  const events: EventView[] = await w.client().runs.events(asking);
  const heads = lines(log.out).filter((line) => line.startsWith("#"));
  assert.equal(heads.length, events.length, log.out);
  assert.match(log.out, /^#\d+ {2}\S+ {2}entered build\.1$/m);
  assert.match(log.out, /\n#\d+ {2}\S+ {2}question from build\.1 to person\n {4}Which database should I use\?\n/);
  assert.match(log.out, /\n#\d+ {2}\S+ {2}answer to build\.1 by person\n {4}Use SQLite\.\n/);
  assert.match(log.out, /\n#\d+ {2}\S+ {2}handoff from build\.1 to done, exit done\n {4}Built on SQLite\.\n/);
  assert.match(log.out, /\n#\d+ {2}\S+ {2}status done\n$/);

  const transcript = await w.sous("log", asking, "--entry", "build.1");
  assert.equal(transcript.code, 0, transcript.err);
  assert.match(transcript.out, /^\[user\] [\s\S]*?Build the store\./m);
  assert.match(transcript.out, /^\[tool call mcp__sous__ask\] .*Which database should I use\?/m);
  assert.equal((await w.sous("log", asking, "--entry", "build")).out, transcript.out);
  const noEntry = await w.sous("log", asking, "--entry", "build.2");
  assert.deepEqual(Object.values(noEntry), [1, "", `sous2: Run ${asking} has no entry build.2.\n`]);

  const resumed = await w.sous("resume", done);
  assert.deepEqual(Object.values(resumed), [1, "", `sous2: Run ${done} is done, so there is nothing to resume.\n`]);
  const branch = w.record(asking).branch as string;
  assert.deepEqual(Object.values(await w.sous("discard", asking)), [0, `Run ${asking} is gone, with its worktree and its branch ${branch}.\n`, ""]);
  assert.deepEqual(Object.values(await w.sous("discard", done)), [0, `Run ${done} is gone.\n`, ""]);
  assert.deepEqual((await w.sous("status")).out, "No runs yet. Start one with sous2 run.\n");
});

test("status, wait and log show the question sous asks about a step that ends three turns in a row without calling handoff as sous's, and status gives the command that answers it", async (t) => {
  const w = await world(t, [
    { match: "^Use SQLite\\.$", calls: [handoff("Built on SQLite.")] },
    { match: "Build the store", calls: [] },
    { match: "^Continue, or call handoff", calls: [] },
  ]);
  w.write(".sous/workflows/store.yaml", "steps:\n  - id: build\n    prompt: Build the store.\n");
  const id = await start(w, "store");
  const text = "build.1 ended three turns in a row without calling handoff. Tell it what to do, or stop the run.";
  const asks = `sous asks about build.1: ${text}`;
  assert.deepEqual(Object.values(await w.sous("wait", id)), [3, `${asks}\n`, ""]);

  assert.deepEqual(lines((await w.sous("status")).out).slice(0, 2), [`${id}  waiting      store`, `  ${asks}`]);
  const one = lines((await w.sous("status", id)).out);
  const question = one.indexOf(asks);
  assert.ok(question > 0, one.join("\n"));
  assert.equal(one[question + 1], `  sous2 tell ${id} build.1 "<answer>"`);
  const last = one.indexOf("last events:");
  assert.ok(last > question, one.join("\n"));
  assert.ok(one.slice(last + 1).some((line) => /^ {2}#\d+ {2}question from sous about build\.1 to person$/.test(line)), one.join("\n"));
  const log = await w.sous("log", id);
  assert.equal(log.code, 0, log.err);
  assert.ok(log.out.includes(`  question from sous about build.1 to person\n    ${text}\n`), log.out);
  const view = JSON.parse((await w.sous("status", id, "--json")).out) as RunView;
  const since = view.events.find((event) => event.kind === "question")!.at;
  assert.deepEqual(view.waits, [{ kind: "question", entry: "build.1", text, since, from: "sous", avatar: { shape: "circle", color: "rose" } }]);

  assert.deepEqual(Object.values(await w.sous("tell", id, "build", "Use SQLite.")), [0, "Sent to build.1.\n", ""]);
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Built on SQLite.\n", ""]);
});

test("status --tree shows the frames of a workflow step, and log -f follows the events until the run ends", async (t) => {
  const w = await world(t, [{ match: "Fix the bug", calls: [handoff("Fixed the bug.")], hold: "go" }]);
  w.write(".sous/workflows/fix.yaml", "steps:\n  - id: fix\n    prompt: Fix the bug.\n");
  w.write(".sous/workflows/outer.yaml", "steps:\n  - id: inner\n    workflow: fix\n");
  const id = await start(w, "outer", "--place", "folder");
  const follow = w.start({}, "log", id, "-f");
  let followed = "";
  follow.stdout!.setEncoding("utf8").on("data", (chunk: string) => (followed += chunk));
  const ended = new Promise<number | null>((done) => follow.on("close", done));
  await w.until("log -f to print the entry of fix", () => /entered inner\.1\/fix\.1/.test(followed));

  const flat = lines((await w.sous("status", id)).out);
  const tree = lines((await w.sous("status", id, "--tree")).out);
  assert.ok(flat.includes("  inner  running  (inner.1 running)"), flat.join("\n"));
  assert.ok(!flat.some((line) => line.startsWith("    fix  ")), flat.join("\n"));
  assert.ok(tree.includes("  inner  running  (inner.1 running)"), tree.join("\n"));
  assert.ok(tree.includes("    fix  running  (inner.1/fix.1 running)"), tree.join("\n"));

  writeFileSync(join(w.dir, "go"), "");
  assert.equal(await ended, 0, followed);
  assert.match(followed, /\n#\d+ {2}\S+ {2}status done\n$/);
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Fixed the bug.\n", ""]);
});

test("status --tree lists a helper as a frame under the entry that started it, with its why", async (t) => {
  const w = await world(t, [
    { match: "The helper scout is done", calls: [handoff("Used the result.")] },
    { match: "Implement the ticket\\.$", calls: [{ tool: "start", args: { name: "scout", prompt: "Find the parser.", why: "To find the code first." } }] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")], hold: "go" },
  ]);
  w.write(".sous/workflows/ticket.yaml", "steps:\n  - id: implement\n    prompt: Implement the ticket.\n");
  const id = await start(w, "ticket", "--place", "folder");
  let tree: string[] = [];
  await w.until("the helper's entry to run", async () => (tree = lines((await w.sous("status", id, "--tree")).out)).some((line) => line.includes("(implement.1/~scout/main.1 running)")));

  const flat = lines((await w.sous("status", id)).out);
  assert.ok(!flat.some((line) => line.startsWith("    helper ") || line.includes("(implement.1/~scout/main.1 running)")), flat.join("\n"));
  const at = tree.indexOf("    helper scout: To find the code first.");
  assert.ok(at > tree.indexOf("  implement  running  (implement.1 running)"), tree.join("\n"));
  assert.equal(tree[at + 1], "      main  running  (implement.1/~scout/main.1 running)", tree.join("\n"));

  writeFileSync(join(w.dir, "go"), "");
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Used the result.\n", ""]);
});

test("status --tree lists each branch of a parallel step as a frame under the step's entry, and wait prints the step's message once both ended", async (t) => {
  const w = await world(t, [
    { match: "Check A\\.$", calls: [handoff("A is fine.")] },
    { match: "Check B\\.$", calls: [handoff("B is fine.")], hold: "go" },
  ]);
  w.write(".sous/workflows/review.yaml", "steps:\n  - id: review\n    parallel:\n      - { id: a, prompt: Check A. }\n      - { id: b, prompt: Check B. }\n");
  const id = await start(w, "review", "--place", "folder");
  let tree: string[] = [];
  await w.until("branch a to end while b runs", async () => (tree = lines((await w.sous("status", id, "--tree")).out)).includes("    a  done  (review.1/a/a.1 done)"));

  const at = tree.indexOf("  review  running  (review.1 running)");
  assert.deepEqual(tree.slice(at, at + 3), ["  review  running  (review.1 running)", "    a  done  (review.1/a/a.1 done)", "    b  running  (review.1/b/b.1 running)"], tree.join("\n"));
  const flat = lines((await w.sous("status", id)).out);
  assert.ok(flat.includes("  review  running  (review.1 running)"), flat.join("\n"));
  assert.ok(!flat.some((line) => line.startsWith("    a  ") || line.startsWith("    b  ")), flat.join("\n"));

  writeFileSync(join(w.dir, "go"), "");
  const branch = (name: string, said: string) => `The branch ${name} worked on the git branch sous/${id}-review-1-${name} in ${join(w.home, "worktrees", `${id}-review-1-${name}`)}. It said:\n\n${said}`;
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, `${branch("a", "A is fine.")}\n\n${branch("b", "B is fine.")}\n`, ""]);
});

test("with an approval waiting in each branch of a parallel step, approve needs the entry and names both", async (t) => {
  const w = await world(t, []);
  w.write(".sous/workflows/gate.yaml", "steps:\n  - id: gate\n    approval: Ship it?\n");
  w.write(".sous/workflows/gates.yaml", "steps:\n  - id: gates\n    parallel:\n      - { id: a, workflow: gate }\n      - { id: b, workflow: gate }\n");
  const id = await start(w, "gates", "--place", "folder");
  const waited = await w.sous("wait", id);
  assert.deepEqual([waited.code, waited.out], [3, "gates.1/a/a.1/gate.1 needs approval: Ship it? Exits: approve.\ngates.1/b/b.1/gate.1 needs approval: Ship it? Exits: approve.\n"], waited.err);

  assert.deepEqual(Object.values(await w.sous("approve", id)), [2, "", "sous2: Name the entry. These approvals wait: gates.1/a/a.1/gate.1, gates.1/b/b.1/gate.1.\n"]);
  assert.deepEqual(Object.values(await w.sous("approve", id, "gates.1/b/b.1/gate.1", "--note", "Ship it.")), [0, "Chose the exit approve at gates.1/b/b.1/gate.1.\n", ""]);
  assert.equal((await w.sous("wait", id)).code, 3);
  assert.deepEqual(Object.values(await w.sous("approve", id)), [0, "Chose the exit approve at gates.1/a/a.1/gate.1.\n", ""]);
  const done = await w.sous("wait", id);
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /^The branch a worked on the git branch \S+ in \S+\. It left no message\.\n\nThe branch b worked on the git branch \S+ in \S+\. It said:\n\nShip it\.\n$/);
});

test("under helpers ask, approve takes the helper's frame path and says it, and log names the helper in the approval and in the choice", async (t) => {
  const w = await world(t, [
    { match: "The helper scout is done", calls: [handoff("Used the result.")] },
    { match: "Implement the ticket\\.$", calls: [{ tool: "start", args: { name: "scout", prompt: "Find the parser." } }] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
  ]);
  w.write(".sous/workflows/ticket.yaml", "steps:\n  - id: implement\n    prompt: Implement the ticket.\n    helpers: ask\n");
  const id = await start(w, "ticket", "--place", "folder");
  assert.equal((await w.sous("wait", id)).code, 3);
  const shown = lines((await w.sous("status", id)).out);
  assert.ok(shown.includes(`  sous2 approve ${id} implement.1/~scout [--exit approve|refuse] [--note "<text>"]`), shown.join("\n"));

  assert.deepEqual(Object.values(await w.sous("approve", id, "implement.1/~scout")), [0, "Chose the exit approve at implement.1/~scout.\n", ""]);
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Used the result.\n", ""]);
  const log = lines((await w.sous("log", id)).out);
  assert.ok(log.some((line) => line.endsWith("  approval at implement.1 to start the helper scout, exits approve, refuse")), log.join("\n"));
  assert.ok(log.some((line) => line.endsWith("  approved the helper implement.1/~scout, exit approve")), log.join("\n"));
});

test("on a flat workflow, log -f prints the entry, the handoff and the end, then exits, status --tree shows the step with its entry, and wait exits 0", async (t) => {
  const w = await world(t, [{ match: "Fix the bug", calls: [handoff("Fixed the bug.")], hold: "go" }]);
  w.write(".sous/workflows/fix.yaml", "steps:\n  - id: fix\n    prompt: Fix the bug.\n");
  const id = await start(w, "fix", "--place", "folder");
  const follow = w.start({}, "log", id, "-f");
  let followed = "";
  follow.stdout!.setEncoding("utf8").on("data", (chunk: string) => (followed += chunk));
  const ended = new Promise<number | null>((done) => follow.on("close", done));
  await w.until("log -f to print the entry of fix", () => /\n#\d+ {2}\S+ {2}entered fix\.1\n/.test(`\n${followed}`));

  const running = lines((await w.sous("status", id, "--tree")).out);
  assert.ok(running.includes("  fix  running  (fix.1 running)"), running.join("\n"));

  writeFileSync(join(w.dir, "go"), "");
  assert.equal(await ended, 0, followed);
  assert.match(followed, /\n#\d+ {2}\S+ {2}handoff from fix\.1 to done, exit done\n {4}Fixed the bug\.\n/);
  assert.match(followed, /\n#\d+ {2}\S+ {2}status done\n$/);
  const done = lines((await w.sous("status", id, "--tree")).out);
  assert.ok(done.includes("  fix  done  (fix.1 done)"), done.join("\n"));
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Fixed the bug.\n", ""]);
});

test("an agent's own tell, with SOUS_RUN_ID and SOUS_ENTRY of the run, names the entry it came from, and the person's names none", async (t) => {
  const w = await world(t, [{ match: "Wait here", hold: "never-made", calls: [] }]);
  const id = await start(w, "Wait here.", "--place", "folder");
  const other = await start(w, "Wait here.", "--place", "folder");
  for (const run of [id, other]) await w.until(`main.1 of ${run} to be at work`, async () => (await w.client().runs.get(run)).at.includes("main.1"));

  const own = await w.sousWith({ env: { SOUS_RUN_ID: id, SOUS_ENTRY: "main.1" } }, "tell", id, "From the agent.");
  assert.deepEqual(Object.values(own), [0, "Sent to main.1.\n", ""]);
  assert.equal((await w.sousWith({ env: { SOUS_RUN_ID: other, SOUS_ENTRY: "main.1" } }, "tell", id, "From another run.")).code, 0);
  assert.equal((await w.sous("tell", id, "From the person.")).code, 0);
  const tells = (await w.client().runs.events(id)).flatMap((event) => (event.kind === "tell" ? [[event.text, event.by]] : []));
  assert.deepEqual(
    tells,
    [
      ["From the agent.", "main.1"],
      ["From another run.", undefined],
      ["From the person.", undefined],
    ],
  );
  for (const run of [id, other]) assert.deepEqual(Object.values(await w.sous("stop", run)), [0, `Run ${run} is stopped.\n`, ""]);
});

test("discard prints the lines sous adds, such as a failed teardown, and names the branch only when the run has one", async (t) => {
  const w = await world(t, [{ match: "Fix the bug", calls: [handoff("Fixed the bug.")] }]);
  w.write(".sous/workflows/fix.yaml", "steps:\n  - id: fix\n    prompt: Fix the bug.\n");
  w.write(".sous/teardown.sh", 'echo "docker is not running" >&2\nexit 2\n');
  w.write(".sous/config.json", JSON.stringify({ teardown: ".sous/teardown.sh" }));
  const torn = await start(w, "fix");
  assert.deepEqual(Object.values(await w.sous("wait", torn)), [0, "Fixed the bug.\n", ""]);
  const branch = w.record(torn).branch as string;
  assert.ok(branch, "the run has a branch");
  const discarded = await w.sous("discard", torn);
  assert.deepEqual(Object.values(discarded), [
    0,
    `Run ${torn} is gone, with its worktree and its branch ${branch}.\nThe teardown script .sous/teardown.sh failed with exit code 2. Its output:\n\ndocker is not running\n`,
    "",
  ]);

  // A worktree run whose record names no branch gets no branch in the line.
  w.write(".sous/config.json", "{}");
  const bare = await start(w, "fix");
  assert.deepEqual(Object.values(await w.sous("wait", bare)), [0, "Fixed the bug.\n", ""]);
  const record = w.record(bare);
  delete record.branch;
  record.worktrees = [];
  writeFileSync(join(w.runDir(bare), "run.json"), JSON.stringify(record));
  assert.deepEqual(Object.values(await w.sous("discard", bare)), [0, `Run ${bare} is gone, with its worktree.\n`, ""]);
});
