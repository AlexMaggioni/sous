// sous2 run, wait and artifacts (design 10.1) on the fakes, through a server that the first command
// starts in the background: the run forms of decision 55, the flags of run, the exit codes of wait
// (done 0, failed 1, wrong call 2, waiting 3, stopped 4, timeout 5, blocked 6) and the artifacts a
// run saved, in text and in JSON. A run of a ticket workflow takes the design's nested workflow
// wrap-up as a step, and the ticket workflow sous2 init writes runs to done.

import assert from "node:assert/strict";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { RunView, WaitResult } from "@sous-run/sdk";
import { createClient } from "@sous-run/sdk/node";
import { GREET, ask, handoff, idOf, save, world } from "./helpers/world.js";

const FIXER = "---\ndescription: Fixes bugs.\n---\nYou fix bugs.\n";

/** Whether process `pid` lives. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The id of the run that `run --wait` names on stderr. */
const startedOf = (err: string) => /^run (\S+)$/m.exec(err)![1]!;

type Step = { id: string; prompt: string; settings: Record<string, string> };
const stepsOf = (record: Record<string, unknown>) => (record.plan as { steps: Step[] }).steps;

test("with no server, the first command starts one in the background with its output in server.log, and the next command uses the same one", async (t) => {
  const w = await world(t, [{ match: "Fix the bug", calls: [handoff("Fixed the bug.")] }]);
  assert.equal(w.server(), undefined);
  const ran = await w.sous("run", "Fix the bug.", "--place", "folder");
  assert.equal(ran.code, 0, ran.err);
  const id = idOf(ran);
  assert.equal(ran.out, `${id}\n`);
  const first = w.server()!;
  assert.ok(first, "server.json");
  assert.ok(alive(first.pid), "the server outlives the command that started it");
  assert.ok(existsSync(join(w.home, "server.log")));
  const health = await createClient({ url: first.url, token: first.token }).health();
  assert.deepEqual([health.pid, health.home], [first.pid, w.home]);

  const waited = await w.sous("wait", id);
  assert.deepEqual([waited.code, waited.out, waited.err], [0, "Fixed the bug.\n", ""]);
  assert.deepEqual(w.server(), first, "the second command started no other server");
});

test("run takes a workflow by its name or its path with --<input> and --set, or a prompt with --agent, and a first word that names no workflow and no file is a prompt", async (t) => {
  const w = await world(t, [
    { match: "Greet Ada", calls: [handoff("Hello, Ada.")] },
    { match: "Greet Bo", calls: [handoff("Hello, Bo.")] },
    { match: "Fix the bug", calls: [handoff("Fixed the bug.")] },
    { match: "nope\\.yaml$", calls: [handoff("There is no nope.yaml.")] },
    { match: "Fix the login/logout bug$", calls: [handoff("Fixed the login.")] },
  ]);
  const greet = ".sous/workflows/greet.yaml";
  w.write(greet, GREET);
  w.write(".sous/agents/fixer.md", FIXER);

  const byName = await w.sous("run", "greet", "--who", "Ada", "--set", "model=opus", "--set", "greet.effort=high", "--wait", "--place", "folder");
  assert.deepEqual([byName.code, byName.out], [0, "Hello, Ada.\n"], byName.err);
  const named = w.record(startedOf(byName.err));
  const settings = stepsOf(named)[0]!.settings;
  assert.deepEqual([named.inputs, named.workflow, settings.model, settings.effort], [{ who: "Ada" }, { name: "greet", file: join(w.projectDir, greet) }, "opus", "high"]);

  const byPath = await w.sous("run", greet, "--who=Bo", "--wait", "--place", "folder");
  assert.deepEqual([byPath.code, byPath.out], [0, "Hello, Bo.\n"], byPath.err);
  assert.deepEqual(w.record(startedOf(byPath.err)).inputs, { who: "Bo" });

  const wrongSet = await w.sous("run", "greet", "--who", "Ada", "--set", "effort=extreme");
  assert.deepEqual([wrongSet.code, wrongSet.out, wrongSet.err], [2, "", "sous2: --set effort=extreme: Claude Code has no effort extreme. It takes low, medium, high, xhigh, max.\n"]);
  const overseer = await w.sous("run", "greet", "--who", "Ada", "--overseer", "gpt");
  assert.equal(overseer.code, 2, overseer.err);
  assert.match(overseer.err, /^sous2: The overseer agent gpt has no file\./);

  const prompt = await w.sous("run", "Fix the bug.", "--agent", "fixer", "--wait", "--place", "folder");
  assert.deepEqual([prompt.code, prompt.out], [0, "Fixed the bug.\n"], prompt.err);
  const step = stepsOf(w.record(startedOf(prompt.err)))[0]!;
  assert.deepEqual([step.id, step.prompt, step.settings.agent, step.settings.instructions], ["main", "Fix the bug.", "fixer", "You fix bugs."]);

  for (const [words, result] of [
    ["nope.yaml", "There is no nope.yaml."],
    ["Fix the login/logout bug", "Fixed the login."],
  ] as const) {
    const ran = await w.sous("run", words, "--wait", "--place", "folder");
    assert.deepEqual([ran.code, ran.out], [0, `${result}\n`], ran.err);
    const main = stepsOf(w.record(startedOf(ran.err)))[0]!;
    assert.deepEqual([main.id, main.prompt], ["main", words], "the words are the prompt");
  }
});

test("run --wait --json prints the result of wait, --json alone the id, and --place, --hands-off and --env-file reach the run", async (t) => {
  const w = await world(t, [{ match: "Fix the bug", calls: [handoff("Fixed the bug.")] }]);
  const ran = await w.sous("run", "Fix the bug.", "--wait", "--json");
  assert.equal(ran.code, 0, ran.err);
  const answer = JSON.parse(ran.out) as WaitResult;
  assert.deepEqual(answer, { id: answer.id, status: "done", result: "Fixed the bug.", waits: [], artifacts: [], scripts: [] });
  assert.equal(ran.err, `run ${answer.id}\n`);

  writeFileSync(join(w.projectDir, "vars.env"), "TOKEN=abc\n");
  const json = await w.sous("run", "Fix the bug.", "--json", "--hands-off", "--place", "folder", "--env-file", "vars.env");
  assert.equal(json.code, 0, json.err);
  const started = JSON.parse(json.out) as { id: string };
  assert.deepEqual(Object.keys(started), ["id"]);
  const record = w.record(started.id);
  assert.deepEqual([record.handsOff, record.place, record.envFile], [true, "folder", join(w.projectDir, "vars.env")]);
  const done = await w.sous("wait", started.id);
  assert.equal(done.code, 0, done.err);
});

test("wait exits 0 for a done run, 1 for a failed one, 3 for one that waits, 4 for a stopped one, 5 when its timeout passes and 6 for a blocked one", async (t) => {
  const w = await world(t, [
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", calls: [handoff("Shorter, please.", "again")] },
    { match: "Break it", calls: [], fail: "The model is overloaded." },
    { match: "Sleep on it", calls: [], sleep: { ms: 60_000 } },
    { match: "Fix the bug", calls: [handoff("Fixed the bug.")] },
  ]);
  w.write(
    ".sous/workflows/loop.yaml",
    "steps:\n  - id: write\n    prompt: Write it.\n    max_entries: 2\n    to: review\n  - id: review\n    prompt: Review it.\n    to:\n      - { step: write, name: again }\n      - { step: done, name: ship }\n",
  );
  const start = async (...args: string[]) => {
    const ran = await w.sous("run", ...args, "--place", "folder");
    assert.equal(ran.code, 0, ran.err);
    return idOf(ran);
  };

  const done = await start("Fix the bug.");
  const ok = await w.sous("wait", done);
  assert.deepEqual([ok.code, ok.out, ok.err], [0, "Fixed the bug.\n", ""]);

  const failed = await start("Break it.");
  const fail = await w.sous("wait", failed);
  assert.equal(fail.code, 1, fail.err);
  assert.equal(fail.err, `Run ${failed} failed: ${w.record(failed).reason}\n`);
  assert.match(fail.err, /The model is overloaded\./);

  const wrong = await w.sous("wait", "20261210-101500-3f9a");
  assert.equal(wrong.code, 2, wrong.err);

  const waiting = await start("Build the store.");
  const asked = await w.sous("wait", waiting);
  assert.deepEqual([asked.code, asked.out, asked.err], [3, "main.1 asks: Which database should I use?\n", ""]);
  const asJson = await w.sous("wait", waiting, "--json");
  assert.equal(asJson.code, 3, asJson.err);
  const since = (JSON.parse((await w.sous("status", waiting, "--json")).out) as RunView).events.find((event) => event.kind === "question")!.at;
  const question = { kind: "question", entry: "main.1", text: "Which database should I use?", since, avatar: { shape: "blob", color: "rose" } };
  assert.deepEqual(JSON.parse(asJson.out), { id: waiting, status: "waiting", waits: [question], artifacts: [], scripts: [] });

  const sleeping = await start("Sleep on it.");
  await w.until("the sleeping turn to start", () => w.turns().some((line) => line.prompt?.endsWith("Sleep on it.")));
  const timedOut = await w.sous("wait", sleeping, "--timeout", "0.3");
  assert.deepEqual([timedOut.code, timedOut.out, timedOut.err], [5, "", `Run ${sleeping} still runs. The timeout passed.\n`]);
  const stop = await w.sous("stop", sleeping);
  assert.deepEqual([stop.code, stop.out, stop.err], [0, `Run ${sleeping} is stopped.\n`, ""]);
  const stopped = await w.sous("wait", sleeping);
  assert.deepEqual([stopped.code, stopped.out, stopped.err], [4, "", `Run ${sleeping} stopped: The worker got SIGTERM, from sous stop or by hand.\n`]);

  const blocked = await start("loop");
  const block = await w.sous("wait", blocked);
  assert.deepEqual([block.code, block.out, block.err], [6, "", `Run ${blocked} blocked: The step write was entered 2 times, its cap.\n`]);
  const runWait = await w.sous("run", "loop", "--wait", "--place", "folder");
  assert.equal(runWait.code, 6, runWait.err);
});

test("wait and run --wait print each thing that waits on its own line, as status prints it: a question at a nested entry path, an approval, and two waits at once (decision 117)", async (t) => {
  const w = await world(t, [
    { match: "Ask for the code word", calls: [ask("What is the code word?")] },
    { match: "Implement the ticket\\.$", calls: [{ tool: "start", args: { name: "scout", prompt: "Find the parser." } }, ask("Which database should I use?")] },
  ]);
  w.write(".sous/workflows/asker.yaml", "steps:\n  - id: asker\n    prompt: Ask for the code word.\n");
  w.write(".sous/workflows/outer.yaml", "steps:\n  - id: wrap\n    workflow: asker\n");
  w.write(".sous/workflows/gate.yaml", "steps:\n  - id: gate\n    approval: Ship it?\n    to:\n      - { step: done, name: ship }\n      - { step: redo }\n  - id: redo\n    prompt: Do it again.\n");
  w.write(".sous/workflows/ticket.yaml", "steps:\n  - id: implement\n    prompt: Implement the ticket.\n    helpers: ask\n");

  const nested = await w.sous("run", "outer", "--place", "folder", "--wait");
  const id = startedOf(nested.err);
  assert.deepEqual([nested.code, nested.out, nested.err], [3, "wrap.1/asker.1 asks: What is the code word?\n", `run ${id}\n`]);
  assert.deepEqual(Object.values(await w.sous("wait", id)), [3, "wrap.1/asker.1 asks: What is the code word?\n", ""]);

  const gate = await w.sous("run", "gate", "--place", "folder");
  assert.equal(gate.code, 0, gate.err);
  assert.deepEqual(Object.values(await w.sous("wait", idOf(gate))), [3, "gate.1 needs approval: Ship it? Exits: ship, redo.\n", ""]);

  const ticket = await w.sous("run", "ticket", "--place", "folder");
  assert.equal(ticket.code, 0, ticket.err);
  const two = idOf(ticket);
  await w.until("the question and the helper's approval to wait", async () => (JSON.parse((await w.sous("status", two, "--json")).out) as RunView).waits.length === 2);
  // The helper's approval says what it would start, in several lines, and status prints it so too.
  const approval = "implement.1 asks to start the helper scout: a plain session on Claude Code, since no workflow or agent is named scout.\n\nIts task:\n\nFind the parser.";
  const both = ["implement.1 asks: Which database should I use?", `implement.1/~scout needs approval: ${approval} Exits: approve, refuse.`];
  assert.deepEqual(Object.values(await w.sous("wait", two)), [3, `${both.join("\n")}\n`, ""]);
  const shown = (await w.sous("status", two)).out;
  for (const line of both) assert.ok(shown.includes(`\n${line}\n`), shown);
});

test("two branches of a parallel step that ask at once show as two lines of wait, which exits 3 (decision 117), and each answer goes to its branch", async (t) => {
  const w = await world(t, [
    { match: "^The person answered[\\s\\S]*Spaces\\.", calls: [handoff("Used spaces.")] },
    { match: "^The person answered[\\s\\S]*On purpose\\.", calls: [handoff("Kept the check.")] },
    { match: "Check the parser\\.$", calls: [ask("Is the null check in parse() on purpose?")] },
    { match: "Check the style\\.$", calls: [ask("Tabs or spaces in the new file?")] },
  ]);
  w.write(".sous/workflows/review.yaml", "steps:\n  - id: review\n    parallel:\n      - { id: correctness, prompt: Check the parser. }\n      - { id: style, prompt: Check the style. }\n");
  const ran = await w.sous("run", "review", "--place", "folder");
  assert.equal(ran.code, 0, ran.err);
  const id = idOf(ran);
  await w.until("both questions to wait", async () => (JSON.parse((await w.sous("status", id, "--json")).out) as RunView).waits.length === 2);
  const both = ["review.1/correctness/correctness.1 asks: Is the null check in parse() on purpose?", "review.1/style/style.1 asks: Tabs or spaces in the new file?"];
  assert.deepEqual(Object.values(await w.sous("wait", id)), [3, `${both.join("\n")}\n`, ""]);

  assert.equal((await w.sous("tell", id, "review.1/style/style.1", "Spaces.")).code, 0);
  assert.equal((await w.sous("tell", id, "review.1/correctness/correctness.1", "On purpose.")).code, 0);
  const done = await w.sous("wait", id);
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /^The branch correctness worked on .+ It said:\n\nKept the check\.\n\nThe branch style worked on .+ It said:\n\nUsed spaces\.\n$/);
});

test("after init, run ticket goes through the whole ticket workflow of design 3.1 to done with one approve, with each branch of its review step in a frame", async (t) => {
  const w = await world(t, [
    { match: "write the plan\\.$", calls: [save("plan.1", "plan.md", "1. Add the CSV export."), handoff("The plan is in plan.md.")] },
    { match: "Implement the plan with its tests", calls: [handoff("Added the CSV export with its test.")] },
    { match: "Review the last commits for bugs", calls: [save("review.1/correctness/correctness.1", "findings.md", "No blockers."), handoff("No bugs.")] },
    { match: "Review the tests of the last commits", calls: [save("review.1/tests/tests.1", "findings.md", "No blockers."), handoff("Each behavior has a test.")] },
    { match: "decide whether the change can ship\\.$", calls: [save("decide.1", "verdict.json", '{"ship":true,"blockers":[]}'), handoff("It can ship.", "wrap-up")] },
    { match: "Write the summary of what this run changed", calls: [save("wrap-up.1/summary.1", "summary.md", "Adds the CSV export."), handoff("The summary is in summary.md.")] },
  ]);
  assert.equal((await w.sous("init")).code, 0);
  const ran = await w.sous("run", "ticket", "--ticket", "Add a CSV export.", "--wait");
  assert.deepEqual([ran.code, ran.out], [3, "approve-plan.1 needs approval: Read the plan. Approve it, or send it back with a note. Exits: approve, revise.\n"], ran.err);
  const id = startedOf(ran.err);
  assert.deepEqual(Object.values(await w.sous("approve", id)), [0, "Chose the exit approve at approve-plan.1.\n", ""]);
  const done = await w.sous("wait", id);
  assert.deepEqual([done.code, done.out], [0, "The summary is in summary.md.\n"], done.err);

  const tree = (await w.sous("status", id, "--tree")).out.split("\n");
  for (const line of ["  plan  done  (plan.1 done)", "  approve-plan  done  (approve-plan.1 done)", "  implement  done  (implement.1 done)", "  review  done  (review.1 done)", "    correctness  done  (review.1/correctness/correctness.1 done)", "    tests  done  (review.1/tests/tests.1 done)", "  decide  done  (decide.1 done)", "  wrap-up  done  (wrap-up.1 done)", "    last-tests  done  (wrap-up.1/last-tests.1 done)", "    summary  done  (wrap-up.1/summary.1 done)"]) {
    assert.ok(tree.includes(line), `${line}\n${tree.join("\n")}`);
  }
  const decides = w.turns().map((line) => line.prompt!).find((prompt) => prompt.includes("decide whether the change can ship"))!;
  for (const branch of ["correctness", "tests"]) {
    const path = join(w.runDir(id), "steps", "review", "1", "branches", branch, "steps", branch, "1", "out", "findings.md");
    assert.ok(decides.includes(`- review/${branch}/findings.md: ${path}`), decides);
  }
  assert.deepEqual(Object.values(await w.sous("artifacts", id, "decide.1", "verdict.json")), [0, '{"ship":true,"blockers":[]}', ""]);
});

test("artifacts lists a run's files in text and in JSON, and prints one", async (t) => {
  const w = await world(t, [
    { match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] },
    { match: "Implement the plan", calls: [handoff("Implemented.")] },
  ]);
  w.write(
    ".sous/workflows/ticket.yaml",
    "steps:\n  - id: plan\n    prompt: Write the plan.\n    outputs:\n      plan.md: The plan.\n    to: implement\n  - id: implement\n    prompt: Implement the plan.\n    inputs: [plan/plan.md]\n",
  );
  const ran = await w.sous("run", "ticket", "--wait", "--json");
  assert.equal(ran.code, 0, ran.err);
  const { id } = JSON.parse(ran.out) as WaitResult;
  const path = join(w.runDir(id), "steps", "plan", "1", "out", "plan.md");

  const text = await w.sous("artifacts", id);
  assert.deepEqual([text.code, text.out, text.err], [0, "plan.1  plan.md  17 bytes\n", ""]);
  const json = await w.sous("artifacts", id, "--json");
  assert.equal(json.code, 0, json.err);
  const list = JSON.parse(json.out) as RunView["artifacts"];
  assert.deepEqual(list, [{ entry: "plan.1", file: "plan.md", path, bytes: 17, at: list[0]!.at }]);
  const one = await w.sous("artifacts", id, "plan.1", "plan.md");
  assert.deepEqual([one.code, one.out, one.err], [0, "1. Add the test.\n", ""]);
  const missing = await w.sous("artifacts", id, "plan.1", "nope.md");
  assert.deepEqual([missing.code, missing.out, missing.err], [1, "", `sous2: The entry plan.1 of run ${id} saved no file nope.md.\n`]);

  const none = await w.sous("run", "Implement the plan.", "--wait", "--place", "folder");
  const empty = await w.sous("artifacts", startedOf(none.err));
  assert.deepEqual([empty.code, empty.out], [0, `Run ${startedOf(none.err)} saved no files yet.\n`]);
});

/** The nested workflow of design 3.1, as the design writes it. */
const WRAP_UP = `name: wrap-up
description: Run the tests one last time and write the summary of a delivered ticket.
inputs:
  ticket: { type: string, required: true }
steps:
  - id: last-tests
    script: .sous/scripts/tests.sh
  - id: summary
    prompt: Write the summary of what this run changed for the ticket "{{ticket}}", from the git log of this branch.
    outputs:
      summary.md: What changed, how it was tested, and what the reviewer should look at first.
`;

test("run takes the design's wrap-up workflow as a step: its script and its summary run in a child frame, and the step after it gets the summary's message and summary.md", async (t) => {
  const summary = "TK-7 adds the CSV export.";
  const w = await world(t, [
    { match: "Implement the ticket", calls: [handoff("Implemented TK-7.")] },
    { match: "Write the summary", calls: [save("wrap-up.1/summary.1", "summary.md", summary), handoff("The summary is in summary.md.")] },
    { match: "Post the summary", calls: [handoff("Posted the summary.")] },
  ]);
  w.write(".sous/scripts/tests.sh", "#!/bin/sh\necho '12 tests pass.'\n");
  chmodSync(join(w.projectDir, ".sous", "scripts", "tests.sh"), 0o755);
  w.write(".sous/workflows/wrap-up.yaml", WRAP_UP);
  w.write(
    ".sous/workflows/ticket.yaml",
    'inputs:\n  ticket: { type: string, required: true }\nsteps:\n  - id: implement\n    prompt: Implement the ticket {{ticket}}.\n  - id: wrap-up\n    workflow: wrap-up\n    with:\n      ticket: "{{ticket}}"\n  - id: post\n    prompt: Post the summary of {{ticket}}.\n    inputs: [wrap-up/summary.md]\n',
  );
  const ran = await w.sous("run", "ticket", "--ticket", "TK-7", "--place", "folder", "--wait");
  assert.deepEqual([ran.code, ran.out], [0, "Posted the summary.\n"], ran.err);
  const id = startedOf(ran.err);

  const tree = (await w.sous("status", id, "--tree")).out.split("\n");
  for (const line of ["  implement  done  (implement.1 done)", "  wrap-up  done  (wrap-up.1 done)", "    last-tests  done  (wrap-up.1/last-tests.1 done)", "    summary  done  (wrap-up.1/summary.1 done)", "  post  done  (post.1 done)"]) {
    assert.ok(tree.includes(line), tree.join("\n"));
  }
  const prompts = w.turns().map((line) => line.prompt!);
  const writes = prompts.find((prompt) => prompt.includes("Write the summary"))!;
  assert.ok(writes.includes("The script step last-tests exited with code 0. Its output:\n\n12 tests pass."), writes);
  assert.ok(writes.includes('Write the summary of what this run changed for the ticket "TK-7", from the git log of this branch.'), writes);
  const posts = prompts.find((prompt) => prompt.includes("Post the summary"))!;
  assert.ok(posts.includes("The workflow step wrap-up ended. Its last step said:\n\nThe summary is in summary.md."), posts);
  const path = join(w.runDir(id), "steps", "wrap-up", "1", "steps", "summary", "1", "out", "summary.md");
  assert.ok(posts.includes(`- wrap-up/summary.md: ${path}`), posts);
  assert.deepEqual(Object.values(await w.sous("artifacts", id, "wrap-up.1/summary.1", "summary.md")), [0, summary, ""]);
});
