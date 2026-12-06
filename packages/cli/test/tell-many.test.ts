// B3 in docs/features/view/DESIGN.md: sous tell to several members at once. The send writes one
// line per member, each after the first with group set to the first line's seq, starts one
// worker, and the API shows the group as one thread entry.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { MessageEntry } from "@sous-run/view";
import { runOf as apiRun } from "../src/api.js";
import { ensureHome, homePaths, type HomePaths } from "../src/home.js";
import { appendMessage, createRun, readMessages, runPaths, type Message, type RunPaths } from "../src/store.js";
import { addSetup, PERSON, teamOfNames, type Team } from "../src/workflow.js";
import { handoff, processes, recordOf, runOf, runToEnd, start, world, type World } from "./helpers/world.js";

/** A team of writer and editor, each asking the person when the person says hi. */
function team(t: { after(fn: () => void): void }): World {
  const w = world(t, [
    { system: "You write", match: "^Write the notes\\.$", calls: [handoff("Which format?", "person")], answer: "Asked." },
    { system: "You write", match: "(^|\\n)hi$", calls: [handoff("Writer asks again.", "person")], answer: "Asked." },
    { system: "You edit", match: "(^|\\n)hi$", calls: [handoff("Editor asks.", "person")], answer: "Asked." },
    { system: "You write", match: "^Ship it\\.$", calls: [handoff("Written.")], answer: "Done." },
    { system: "You edit", match: "Written\\.", calls: [handoff("Shipped.")], answer: "Done." },
  ]);
  w.agent("writer", "You write the notes.\n");
  w.agent("editor", "You edit the notes.\n");
  return w;
}

/** A run of writer and editor that waits for the person. */
async function waiting(w: World): Promise<string> {
  const id = await start(w, "--team", "writer,editor", "Write the notes.");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  return id;
}

/** The messages of a run as sous wrote them. */
const messages = (w: World, id: string): Message[] => readMessages(runOf(w, id));

/** The thread's message entries of a run, as GET /api/runs/<id> gives them. */
function entries(home: HomePaths, id: string): MessageEntry[] {
  const run = apiRun(home, id);
  assert.ok(run, `run ${id} has an API view`);
  return run.thread.filter((entry): entry is MessageEntry => "seq" in entry);
}

/** Posts JSON to the page's server and gives the status and the answer. */
async function post(url: string, path: string, body: unknown): Promise<{ status: number; json: { code: number; out: string; err: string } }> {
  const response = await fetch(new URL(path, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, json: (await response.json()) as { code: number; out: string; err: string } };
}

test("sous tell <run> writer,editor writes a group of two lines, starts one worker, each member's next turn gets the text, and the API shows one entry to everyone", async (t) => {
  const w = team(t);
  const id = await waiting(w);
  const before = messages(w, id).length;

  const told = await w.sous("tell", id, "writer,editor", "hi");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  assert.equal(told.stdout.trim(), "Sent to writer and editor.");
  const pid = recordOf(w, id).pid;
  assert.equal(typeof pid, "number", "the tell started the run's worker");
  assert.deepEqual(
    processes((command) => command.includes(`_worker ${id}`)),
    [pid],
    "one worker runs the run",
  );

  const sent = messages(w, id).slice(before);
  assert.equal(sent.length, 2, "one line per member");
  const [first, second] = sent as [Message, Message];
  assert.deepEqual([first.from, first.to, first.text], [PERSON, "writer", "hi"]);
  assert.equal(Object.hasOwn(first, "group"), false, "the first line has no group key");
  assert.deepEqual([second.from, second.to, second.text], [PERSON, "editor", "hi"]);
  assert.equal(second.group, first.seq, "the second line's group is the first line's seq");

  await w.until("both members' turns with the text", () => w.turns().filter((turn) => turn.texts?.at(-1) === "hi" || turn.prompt === "hi").length === 2, 30_000);
  const his = w.turns().filter((turn) => turn.texts?.at(-1) === "hi" || turn.prompt === "hi");
  assert.deepEqual(his.map((turn) => /You write/.test(turn.system ?? "")).sort(), [false, true], "the writer and the editor each got it");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);

  const home = homePaths(w.home);
  const group = entries(home, id).filter((entry) => entry.seqs.includes(first.seq) || entry.seqs.includes(second.seq));
  assert.equal(group.length, 1, "the group is one entry");
  const [entry] = group as [MessageEntry];
  assert.equal(entry.seq, first.seq);
  assert.deepEqual(entry.seqs, [first.seq, second.seq]);
  assert.equal(entry.from, PERSON);
  assert.deepEqual(entry.to, ["writer", "editor"]);
  assert.equal(entry.text, "hi");
  assert.equal(entry.everyone, true, "the group reaches every member");
  assert.equal(entry.read, true, "both members read it");

  // One target writes the same line as before, with no group key.
  const count = messages(w, id).length;
  const one = await w.sous("tell", id, "writer", "Ship it.");
  assert.equal(one.code, 0, one.stdout + one.stderr);
  assert.equal(one.stdout.trim(), "Sent to writer.");
  const single = messages(w, id).slice(count);
  assert.equal(single.length, 1);
  assert.deepEqual([single[0]!.to, single[0]!.text], ["writer", "Ship it."]);
  assert.equal(Object.hasOwn(single[0]!, "group"), false, "a single line has no group key");
  const alone = entries(home, id).find((e) => e.seq === single[0]!.seq)!;
  assert.deepEqual(alone.seqs, [single[0]!.seq]);
  assert.equal(alone.everyone, false, "a single line goes to no everyone");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
});

test("sous tell to a list with an unknown name exits 2 and writes nothing, and a done run refuses a tell to several", async (t) => {
  const w = team(t);
  const id = await waiting(w);
  const before = messages(w, id).length;
  const unknown = await w.sous("tell", id, "writer,nobody", "hi");
  assert.equal(unknown.code, 2, unknown.stdout + unknown.stderr);
  assert.match(unknown.stderr, /no member nobody/);
  assert.equal(messages(w, id).length, before, "the refused tell wrote nothing");

  const done = await runToEnd(w, "--team", "writer,editor", "Ship it.");
  assert.equal(done.status, "done");
  const count = messages(w, done.id).length;
  const late = await w.sous("tell", done.id, "writer,editor", "hi");
  assert.equal(late.code, 1, late.stdout + late.stderr);
  assert.match(late.stderr, /is done/);
  assert.equal(messages(w, done.id).length, count, "the done run got nothing");
});

test("a tell to several that names the start member before it has the brief appends the brief once", async (t) => {
  const w = world(t, [
    { system: "You are setup", match: "Get this new worktree ready", calls: [handoff("The tests need .env. Please put it there.", "person")], answer: "Asked." },
    { system: "You are setup", answer: "Waiting." },
    { system: "You are agent", answer: "Waiting." },
  ]);
  w.agent("setup", "---\nname: setup\n---\nYou get worktrees ready to work in.\n");
  const id = await start(w, "Port the parser.");
  const asked = await w.sous("wait", id);
  assert.equal(asked.code, 3, asked.stdout + asked.stderr);
  assert.equal(
    messages(w, id).filter((m) => m.brief).length,
    0,
    "setup runs first, so the start member has no brief yet",
  );

  const told = await w.sous("tell", id, "setup,agent", "hi");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const after = messages(w, id);
  const briefs = after.filter((m) => m.brief);
  assert.equal(briefs.length, 1, "the brief is appended once");
  assert.deepEqual([briefs[0]!.to, briefs[0]!.text], ["agent", "Port the parser."]);
  const his = after.filter((m) => m.from === PERSON && m.text === "hi");
  assert.deepEqual(
    his.map((m) => m.to),
    ["setup", "agent"],
  );
  assert.equal(his[1]!.group, his[0]!.seq);
});

/** Writes a waiting run's record, for the API checks that need no worker. */
function fixture(t: { after(fn: () => void): void }, team: Team): { home: HomePaths; run: RunPaths; id: string } {
  const dir = mkdtempSync(join(tmpdir(), "sous-tell-many-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = ensureHome(homePaths(join(dir, "home")));
  const id = "r-tell";
  const run = runPaths(home, id);
  createRun(run, {
    id,
    status: "waiting",
    createdAt: "2026-12-05T10:00:00.000Z",
    projectDir: dir,
    folder: dir,
    place: "folder",
    inputs: {},
    brief: "Write the notes.",
    team,
    agents: Object.fromEntries(Object.keys(team.members).map((name) => [name, { program: "claude" as const }])),
  });
  return { home, run, id };
}

function chain(...names: string[]): Team {
  const { team } = teamOfNames(names);
  assert.ok(team);
  return team;
}

test("everyone is true only for a group of two or more lines that reaches every member but setup", (t) => {
  const { home, run, id } = fixture(t, chain("writer", "editor", "checker"));
  const a = appendMessage(run, PERSON, "writer", "Two of three.");
  appendMessage(run, PERSON, "editor", "Two of three.", { group: a.seq });
  const b = appendMessage(run, PERSON, "writer", "All three.");
  appendMessage(run, PERSON, "editor", "All three.", { group: b.seq });
  appendMessage(run, PERSON, "checker", "All three.", { group: b.seq });
  const shown = entries(home, id);
  assert.deepEqual(
    shown.map((entry) => [entry.seqs, entry.to, entry.everyone]),
    [
      [[1, 2], ["writer", "editor"], false],
      [[3, 4, 5], ["writer", "editor", "checker"], true],
    ],
  );

  const withSetup = chain("agent", "reviewer");
  addSetup(withSetup);
  const setup = fixture(t, withSetup);
  const c = appendMessage(setup.run, PERSON, "agent", "Both.");
  appendMessage(setup.run, PERSON, "reviewer", "Both.", { group: c.seq });
  assert.deepEqual(
    entries(setup.home, setup.id).map((entry) => [entry.seqs, entry.everyone]),
    [[[1, 2], true]],
    "setup is not needed for everyone",
  );

  const session = fixture(t, chain("agent"));
  appendMessage(session.run, PERSON, "agent", "Only one.");
  assert.deepEqual(
    entries(session.home, session.id).map((entry) => [entry.seqs, entry.everyone]),
    [[[1], false]],
    "a single line is no group",
  );
});

test("POST tell takes members and answers Sent to writer and editor., and refuses members with member or an empty list", async (t) => {
  const w = team(t);
  const id = await waiting(w);
  const url = await w.serve();
  const before = messages(w, id).length;

  const both = await post(url, `/runs/${id}/tell`, { members: ["writer", "editor"], member: "writer", text: "hi" });
  assert.equal(both.status, 400, JSON.stringify(both.json));
  const empty = await post(url, `/runs/${id}/tell`, { members: [], text: "hi" });
  assert.equal(empty.status, 400, JSON.stringify(empty.json));
  assert.equal(messages(w, id).length, before, "the refused posts wrote nothing");

  const sent = await post(url, `/runs/${id}/tell`, { members: ["writer", "editor"], text: "hi" });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  assert.equal(sent.json.out, "Sent to writer and editor.");
  const lines = messages(w, id).slice(before);
  assert.deepEqual(
    lines.map((m) => [m.to, m.text, m.group]),
    [
      ["writer", "hi", undefined],
      ["editor", "hi", lines[0]!.seq],
    ],
  );
});
