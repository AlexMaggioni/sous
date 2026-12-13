// The calls on runs of design 9.3, through the SDK's client against a real server and real runs
// on the fakes: start a workflow, get it, read its events after a seq, list the runs and the
// projects, the transcript and the artifacts, tell, approve, join, the terminal apps of
// /join-apps, open, the hold, stop, resume and discard. A call the run's state refuses is 409 with
// its sentence, a wrong call 400, and an unknown run 404. Open refuses what join refuses.

import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SousError, type ShownStatus } from "@sous-run/sdk";
import { entryDir } from "../src/entries.js";
import { agentStep } from "../src/machine.js";
import { readState, updateRecord } from "../src/store.js";
import { write } from "./helpers/files.js";
import { server } from "./helpers/server.js";
import { ask, handoff, promptOf, save, world, type World } from "./helpers/world.js";

/** Asserts that `call` fails with this status and sentence. */
async function refused(call: Promise<unknown>, status: number, error: string | RegExp): Promise<void> {
  await assert.rejects(call, (thrown: unknown) => {
    assert.ok(thrown instanceof SousError, String(thrown));
    assert.equal(thrown.status, status);
    if (typeof error === "string") assert.equal(thrown.message, error);
    else assert.match(thrown.message, error);
    return true;
  });
}

const WAIT = { every: 50, timeout: 30_000 };

/** Waits until the program of step `step` has its message: its session has an id. */
const delivered = (w: World, id: string, step: string) => w.until(`${step}'s program to have its message`, () => readState(w.run(id)).frames[""]?.sessions[step]?.id !== undefined);

test("POST /runs starts a workflow by its name, and its view, its events after a seq, the lists, the transcript and the artifacts read back", async (t) => {
  const w = world(t, [
    {
      match: "Write notes on soup",
      calls: [save("write.1", "notes.md", "# Soup\n\nHot.\n"), save("write.1", "data.json", '{"a":1}'), save("write.1", "raw.xyz", "x"), handoff("Wrote the notes on soup.\nThey are short.")],
    },
  ]);
  write(w.projectDir, { ".sous/workflows/notes.yaml": "inputs:\n  topic: { type: string, required: true }\nsteps:\n  - id: write\n    prompt: Write notes on {{topic}}.\n    outputs:\n      notes.md: The notes.\n" });
  const { client } = await server(t, w);

  const { id } = await client.runs.start({ project: w.projectDir, workflow: "notes", inputs: { topic: "soup" }, place: "folder" });
  assert.match(id, /^\d{8}-\d{6}-[0-9a-f]+$/);
  const run = await client.runs.wait(id, WAIT);
  assert.deepEqual([run.status, run.result, run.workflow, run.project, run.title], ["done", "Wrote the notes on soup.\nThey are short.", "notes", w.projectDir, "notes: soup"]);
  assert.deepEqual(w.record(id).inputs, { topic: "soup" });
  assert.deepEqual(await client.runs.get(id), run);

  const events = await client.runs.events(id);
  assert.deepEqual(
    events.map((event) => event.seq),
    events.map((_, i) => i + 1),
  );
  assert.ok(events.some((event) => event.kind === "handoff") && events.at(-1)?.kind === "status", JSON.stringify(events.map((event) => event.kind)));
  const after = events[1]!.seq;
  assert.deepEqual(await client.runs.events(id, { after }), events.slice(2));
  assert.deepEqual(await client.runs.events(id, { after: events.at(-1)!.seq }), []);

  assert.deepEqual(
    (await client.runs.list()).map((row) => [row.id, row.status, row.workflow]),
    [[id, "done", "notes"]],
  );
  assert.deepEqual(
    (await client.runs.list({ project: w.projectDir, status: "done" })).map((row) => row.id),
    [id],
  );
  assert.deepEqual(await client.runs.list({ status: "failed" }), []);
  assert.deepEqual(await client.runs.list({ project: w.dir }), []);
  await refused(client.runs.list({ status: "lost" as ShownStatus }), 400, "`status` must be one of queued, running, waiting, blocked, done, failed, stopped and interrupted.");
  assert.deepEqual(await client.projects(), [{ name: "project", dir: w.projectDir }]);

  const lines = await client.runs.transcript(id, { entry: "write.1" });
  assert.ok(lines.length >= 2, JSON.stringify(lines));
  assert.ok(lines.some((line) => line.kind === "toolCall" && line.toolName === "mcp__sous__handoff"), JSON.stringify(lines));
  assert.deepEqual(await client.runs.transcript(id, { entry: "write.1", after: 1 }), lines.slice(1));
  assert.deepEqual(await client.runs.transcript(id, { entry: "write" }), lines, "a step's name reads its last entry");
  // A long transcript: the call reads from line `after` on, across many chunks of the file.
  const file = join(entryDir(w.run(id), "write.1"), "transcript.jsonl");
  const many = Array.from({ length: 4000 }, (_, i) => ({ role: "assistant", kind: "text", text: `Line ${i} ${"x".repeat(80)}` }));
  appendFileSync(file, many.map((line) => `${JSON.stringify(line)}\n`).join(""));
  const tail = await client.runs.transcript(id, { entry: "write.1", after: lines.length + 3998 });
  assert.deepEqual(
    tail.map((line) => line.text.split(" ").slice(0, 2).join(" ")),
    ["Line 3998", "Line 3999"],
  );
  assert.equal((await client.runs.transcript(id, { entry: "write.1" })).length, lines.length + 4000);
  // A broken line, such as one a crash cut short before the next line was added, is left out. As
  // `after` counts the lines of the file, it counts that line too.
  appendFileSync(file, `{"role":"assistant","kind":"te\n${JSON.stringify({ role: "assistant", kind: "text", text: "After the break." })}\n`);
  const whole = await client.runs.transcript(id, { entry: "write.1" });
  assert.equal(whole.length, lines.length + 4001);
  assert.equal(whole.at(-1)?.text, "After the break.");
  assert.deepEqual((await client.runs.transcript(id, { entry: "write.1", after: lines.length + 4001 })).map((line) => line.text), ["After the break."]);
  await refused(client.runs.transcript(id, { entry: "nope.1" }), 404, `Run ${id} has no entry nope.1.`);
  await refused(client.runs.transcript(id, { entry: "write.1", after: -1 }), 400, "`after` must be a whole number of 0 or more.");

  const artifacts = await client.artifacts.list(id);
  assert.deepEqual(
    artifacts.map((one) => [one.entry, one.file, one.bytes]),
    [
      ["write.1", "data.json", 7],
      ["write.1", "notes.md", 13],
      ["write.1", "raw.xyz", 1],
    ],
  );
  const read = async (file: string) => {
    const got = await client.artifacts.read(id, { entry: "write.1", file });
    return [got.type, Buffer.from(got.data).toString("utf8")];
  };
  assert.deepEqual(await read("notes.md"), ["text/markdown; charset=utf-8", "# Soup\n\nHot.\n"]);
  assert.deepEqual(await read("data.json"), ["application/json", '{"a":1}']);
  assert.deepEqual(await read("raw.xyz"), ["text/plain; charset=utf-8", "x"], "an unknown ending is plain text");
  await refused(client.artifacts.read(id, { entry: "write.1", file: "nope.md" }), 404, `The entry write.1 of run ${id} saved no file nope.md.`);
});

test("POST /runs refuses a body that names no workflow and no prompt, or a workflow with a problem, with 400", async (t) => {
  const w = world(t);
  const { client, raw, token } = await server(t, w);
  const start = (body: Record<string, unknown>) =>
    raw("/api/v1/runs", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }).then((got) => [got.status, (JSON.parse(got.text) as { error: string }).error]);

  assert.deepEqual(await start({ project: w.projectDir }), [400, "The body names a workflow or a prompt, and not both."]);
  assert.deepEqual(await start({ project: w.projectDir, workflow: "a", prompt: "b" }), [400, "The body names a workflow or a prompt, and not both."]);
  assert.deepEqual(await start({ workflow: "a" }), [400, "The body needs `project`."]);
  assert.deepEqual(await start({ project: join(w.dir, "nowhere"), prompt: "Fix it." }), [400, `The project folder ${join(w.dir, "nowhere")} is not a folder.`]);
  assert.deepEqual(await start({ project: w.projectDir, prompt: "Fix it.", place: "moon" }), [400, "`place` must be worktree or folder."]);
  assert.deepEqual(await start({ project: w.projectDir, prompt: 3 }), [400, "`prompt` must be text."]);
  const missing = await start({ project: w.projectDir, workflow: "nope" });
  assert.equal(missing[0], 400);
  assert.match(String(missing[1]), /nope/);
  assert.deepEqual(await client.runs.list(), [], "no run started");
});

test("tell answers a question, approve picks an exit, a call the run's state refuses is 409 with its sentence, and an unknown run is 404", async (t) => {
  const w = world(t, [
    { match: "^The person answered", calls: [handoff("Built on SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  write(w.projectDir, {
    ".sous/workflows/store.yaml": "steps:\n  - id: build\n    prompt: Build the store.\n  - id: ship\n    approval: Ship it?\n    to: [{ step: done, name: ship }, { step: build, name: redo }]\n",
  });
  const { client } = await server(t, w);
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "store", place: "folder" });

  // wait gives the run once something waits for the person, which may be before its worker writes it waiting.
  const asking = await client.runs.wait(id, WAIT);
  assert.ok(["running", "waiting"].includes(asking.status), asking.status);
  const asked = asking.events.find((event) => event.kind === "question")!;
  assert.deepEqual(asking.waits, [{ kind: "question", entry: "build.1", text: "Which database should I use?", since: asked.at, avatar: asking.frame.steps[0]!.avatar }]);
  await refused(client.runs.approve(id, { note: "Go." }), 409, /^No approval of run \S+ waits, so there is nothing to approve\./);
  await refused(client.runs.tell(id, { text: " " }), 400, "The body needs `text`.");
  await refused(client.runs.tell(id, {} as { text: string }), 400, "The body needs `text`.");

  assert.deepEqual(await client.runs.tell(id, { text: "Use SQLite." }), {});
  await w.until("the answer to reach the build", () => w.turns().some((line) => promptOf(line).startsWith("The person answered")));
  const approving = await client.runs.wait(id, WAIT);
  assert.deepEqual(
    approving.waits.map((one) => [one.kind, one.entry, one.text, one.exits?.map((exit) => exit.name)]),
    [["approval", "ship.1", "Ship it?", ["ship", "redo"]]],
  );
  await refused(client.runs.approve(id, { exit: "launch" }), 400, "The approval ship.1 has no exit named launch. Its exits: ship, redo.");
  assert.deepEqual(await client.runs.approve(id, { exit: "ship", note: "Go." }), {});
  const done = await client.runs.wait(id, WAIT);
  assert.equal(done.status, "done");
  const approved = (await client.runs.events(id)).filter((event) => event.kind === "approved");
  assert.deepEqual(
    approved.map((event) => [event.entry, event.exit, event.note]),
    [["ship.1", "ship", "Go."]],
  );
  await refused(client.runs.resume(id), 409, `Run ${id} is done, so there is nothing to resume.`);
  await refused(client.runs.tell(id, { text: "More." }), 409, `Run ${id} is done, so no step reads a message to it.`);

  const unknown = "20990101-000000-abc";
  await refused(client.runs.get(unknown), 404, `There is no run ${unknown}.`);
  await refused(client.runs.events(unknown), 404, `There is no run ${unknown}.`);
  await refused(client.runs.stop(unknown), 404, `There is no run ${unknown}.`);
  await refused(client.artifacts.list(unknown), 404, `There is no run ${unknown}.`);
  await refused(client.runs.get("../runs"), 404, "There is no run ../runs.");
});

/** One step whose first turn holds until it is cut, and whose "Continue the task." turn hands off. */
const CUT_THEN_GO_ON = [
  { match: "Fix the bug\\.$", hold: "never-made", calls: [] },
  { match: "^Continue the task\\.$", calls: [handoff("Fixed the bug.")] },
];

test("join gives what opens a session, join-apps lists the terminal apps, open types sous join in one of them, and the hold cuts the turn until its release", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  write(w.projectDir, { ".sous/workflows/fix.yaml": "steps:\n  - id: fix\n    prompt: Fix the bug.\n" });
  const s = await server(t, w, { command: ["sous"] });
  const { client } = s;
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "fix", place: "folder" });
  await delivered(w, id, "fix");
  const session = readState(w.run(id)).frames[""]!.sessions.fix!.id!;

  const joined = await client.runs.join(id);
  const fake = (JSON.parse(readFileSync(w.home.config, "utf8")) as { claudePath: string }).claudePath;
  assert.deepEqual([joined.entry, joined.program, joined.folder, joined.env.SOUS_RUN_ID, joined.env.SOUS_ENTRY], ["fix.1", fake, w.projectDir, id, "fix.1"]);
  assert.ok(joined.args.includes(session), joined.args.join(" "));
  assert.deepEqual(joined.notes, []);
  assert.deepEqual(await client.runs.join(id, { entry: "fix" }), joined);
  // What the harness notes about a setting the program does not take comes with the answer.
  updateRecord(w.run(id), (record) => void (agentStep(record.plan, "fix").settings.effort = "minimal"));
  assert.deepEqual((await client.runs.join(id)).notes, ["Claude Code has no effort minimal, so the model's default stays."]);
  updateRecord(w.run(id), (record) => void delete agentStep(record.plan, "fix").settings.effort);

  assert.deepEqual(await client.joinApps(), {
    apps: [
      { id: "paradev", name: "paradev" },
      { id: "terminal", name: "Terminal" },
      { id: "iterm", name: "iTerm" },
      { id: "ghostty", name: "Ghostty" },
    ],
  });
  assert.deepEqual(await client.runs.open(id, { entry: "fix.1", app: "terminal" }), {});
  assert.deepEqual(await client.runs.open(id, { entry: "fix", app: "ghostty" }), {});
  const opened = readFileSync(s.joinLog, "utf8").trim().split("\n").map((line) => JSON.parse(line) as unknown);
  const line = `SOUS_HOME='${w.home.home}' 'sous' join '${id}' 'fix.1'`;
  assert.deepEqual(opened, [
    { app: "terminal", folder: w.projectDir, line },
    { app: "ghostty", folder: w.projectDir, line },
  ]);
  await refused(client.runs.open(id, { entry: "fix.1", app: "kitty" }), 400, "sous cannot open kitty here. It can open paradev, terminal, iterm and ghostty.");
  await refused(client.runs.open(id, { app: "terminal" } as never), 400, "The body needs `entry`.");
  await refused(client.runs.open(id, { entry: "fix.1" } as never), 400, "The body needs `app`.");
  await refused(client.runs.open("20990101-000000-none", { entry: "fix.1", app: "terminal" }), 404, "There is no run 20990101-000000-none.");

  await refused(client.runs.hold(id, { entry: "fix.1", pid: 0 }), 400, "`pid` must be a process id.");
  assert.deepEqual(await client.runs.hold(id, { entry: "fix", pid: process.pid }), { given: true });
  await w.until("the worker to give the hold", () => {
    try {
      return (JSON.parse(readFileSync(join(w.run(id).dir, "hold.json"), "utf8")) as { given?: boolean }).given === true;
    } catch {
      return false;
    }
  });
  await refused(client.runs.hold(id, { entry: "fix.1", pid: process.ppid }), 409, `Process ${process.pid} holds the session of fix.1 already.`);
  assert.deepEqual(await client.runs.release(id, { entry: "fix.1" }), {});
  const done = await client.runs.wait(id, WAIT);
  assert.deepEqual([done.status, done.result], ["done", "Fixed the bug."]);
  assert.deepEqual(w.turns().map(promptOf), ["Fix the bug.", "Continue the task."]);
});

test("open refuses as join does an entry with no session, one that does not exist and one that is no entry path, and opens nothing", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  write(w.projectDir, { ".sous/workflows/fix.yaml": "steps:\n  - id: prep\n    run: echo ready\n  - id: fix\n    prompt: Fix the bug.\n" });
  const s = await server(t, w, { command: ["sous"] });
  const { client } = s;
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "fix", place: "folder" });
  await delivered(w, id, "fix");

  for (const [entry, status, sentence] of [
    ["prep.1", 409, "prep.1 has no session yet, so there is nothing to join."],
    ["fix.2", 409, "fix.2 has no session yet, so there is nothing to join."],
    ["../fix.1", 404, `Run ${id} has no entry ../fix.1.`],
    ["fix.1; touch x", 404, `Run ${id} has no entry fix.1; touch x.`],
  ] as const) {
    await refused(client.runs.join(id, { entry }), status, sentence);
    await refused(client.runs.open(id, { entry, app: "terminal" }), status, sentence);
  }
  assert.equal(existsSync(s.joinLog), false, "open opened nothing");
  assert.deepEqual(await client.runs.stop(id), {});
});

test("the transcript, the hold and its release refuse an entry that is no entry path, as join does, and write no hold", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  write(w.projectDir, { ".sous/workflows/fix.yaml": "steps:\n  - id: fix\n    prompt: Fix the bug.\n" });
  const { client } = await server(t, w);
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "fix", place: "folder" });
  await delivered(w, id, "fix");

  for (const entry of ["../fix.1", "fix.1; touch x", "fix.1/../fix.1"]) {
    const sentence = `Run ${id} has no entry ${entry}.`;
    await refused(client.runs.transcript(id, { entry }), 404, sentence);
    await refused(client.runs.hold(id, { entry, pid: process.pid }), 404, sentence);
    await refused(client.runs.release(id, { entry }), 404, sentence);
  }
  assert.equal(existsSync(join(w.run(id).dir, "hold.json")), false, "no hold was written");
  assert.deepEqual(await client.runs.stop(id), {});
});

test("an agent's own tell carries by, the entry that sent it, the person's has none, and a by that is no entry path is 400", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  write(w.projectDir, { ".sous/workflows/fix.yaml": "steps:\n  - id: fix\n    prompt: Fix the bug.\n" });
  const { client } = await server(t, w);
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "fix", place: "folder" });
  await delivered(w, id, "fix");

  for (const by of ["../fix.1", "fix", " "]) await refused(client.runs.tell(id, { text: "Hi.", by }), 400, "`by` must be an entry path, such as fix.1.");
  assert.deepEqual(await client.runs.tell(id, { text: "Check the docs too.", by: "fix.1" }), {});
  assert.deepEqual(await client.runs.tell(id, { text: "And the tests." }), {});
  const tells = (await client.runs.events(id)).filter((event) => event.kind === "tell");
  assert.deepEqual(
    tells.map((event) => [event.entry, event.text, event.by]),
    [
      ["fix.1", "Check the docs too.", "fix.1"],
      ["fix.1", "And the tests.", undefined],
    ],
  );
  assert.deepEqual(await client.runs.stop(id), {});
});

test("stop stops a run, resume goes on with it, and discard deletes a run that does not run", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  write(w.projectDir, { ".sous/workflows/fix.yaml": "steps:\n  - id: fix\n    prompt: Fix the bug.\n" });
  const { client } = await server(t, w);
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "fix", place: "folder" });
  await delivered(w, id, "fix");

  await refused(client.runs.discard(id), 409, `Run ${id} runs. Stop the run first with sous stop ${id}.`);
  assert.deepEqual(await client.runs.stop(id), {});
  const stopped = await client.runs.get(id);
  assert.deepEqual([stopped.status, stopped.reason], ["stopped", "The worker got SIGTERM, from sous stop or by hand."]);
  assert.deepEqual(await client.runs.resume(id, { set: ["effort=high"] }), {});
  const done = await client.runs.wait(id, WAIT);
  assert.deepEqual([done.status, done.result], ["done", "Fixed the bug."]);
  assert.deepEqual(w.turns().map(promptOf), ["Fix the bug.", "Continue the task."]);

  assert.deepEqual(await client.runs.discard(id), { notes: [] });
  await refused(client.runs.get(id), 404, `There is no run ${id}.`);
  assert.deepEqual(await client.runs.list(), []);
});
