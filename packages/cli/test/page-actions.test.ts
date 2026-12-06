// The user stories of step 4 in docs/features/teams/DESIGN.md: 15, the page half of 5, and the
// page's buttons. Each starts the real `sous serve --no-open` next to a run on the fake programs,
// and talks to it over HTTP as the page of packages/view does: it reads GET /api/home and
// /api/runs/<id>, the Home, RunRow and Run of docs/features/view/DESIGN.md section 1, and posts
// what the buttons and the box post. It checks what the page is given to show.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import type { FailedEntry, Home, MessageEntry, Run, RunRow, ThreadEntry } from "@sous-run/view";
import { readMembers, readMessages } from "../src/store.js";
import { api, apiWhen, post } from "./helpers/api.js";
import { handoff, recordOf, runOf, start, thread, world } from "./helpers/world.js";

/** A workflow whose route to the reviewer runs a check that passes once fixed.txt exists. */
const CHECK = "test -f fixed.txt && echo 'checks passed: 12 tests' || { echo 'fixed.txt is missing'; exit 1; }";
const GATED = ["---", "start: implementer", "team:", "  implementer:", "    to:", `      reviewer: { run: "${CHECK.replaceAll('"', '\\"')}" }`, "  reviewer:", "    to: [done]", "---", "Write fixed.txt.", ""].join("\n");

/** A workflow whose writer must get the person's approval before it sends. */
const NEWSLETTER = ["---", "team:", "  writer:", "    to:", "      person: { approval: true }", '      done: { run: "cat > sent.txt; echo sent" }', "---", "Write this week's newsletter.", ""].join("\n");

/** The run as the page reads it. */
const runJson = (url: string, id: string) => api<Run>(url, `/api/runs/${id}`);

/** The member `name` of a run, which must be there. */
function member(run: Run, name: string): Run["members"][number] {
  const found = run.members.find((one) => one.name === name);
  assert.ok(found, `run ${run.id} shows ${name}. It shows ${run.members.map((one) => one.name).join(", ")}.`);
  return found;
}

/** The row of run `id` in the home, which must be there. */
function rowOf(home: Home, id: string): RunRow {
  const found = home.runs.find((row) => row.id === id);
  assert.ok(found, `the home lists run ${id}. It lists ${home.runs.map((row) => row.id).join(", ")}.`);
  return found;
}

/** The thread's messages as [from, to, text, kind]. */
const said = (entries: ThreadEntry[]) => entries.filter((entry): entry is MessageEntry => "seq" in entry).map((entry) => [entry.from, entry.to.join(","), entry.text, entry.kind]);

test("story 15 on the API: the thread with a command that failed and then passed under its handoff, the live turn, the team's routes with the member at work lit, and the result", async (t) => {
  const w = world(t, [
    {
      system: "You implement",
      calls: [handoff("Ready for review."), { tool: "Write", args: { file_path: "fixed.txt", content: "fixed\n" } }, handoff("Ready for review, with **fixed.txt**:\n\n- it exists\n- it holds one line")],
      answer: "ok",
    },
    { system: "You review", tool: "echo reading the diff", hold: "go", calls: [handoff("Approved.")], answer: "ok" },
  ]);
  w.agent("implementer", "You implement what the brief asks.\n");
  w.agent("reviewer", "You review the change.\n");
  w.workflow("gated", GATED);
  const id = await start(w, "gated");
  const url = await w.serve();

  // While the reviewer's turn runs, its now line says what it does now.
  const running = await apiWhen<Run>(url, `/api/runs/${id}`, "the reviewer's now line", (run) => /echo reading the diff/.test(run.members.find((one) => one.name === "reviewer")?.now ?? ""));
  assert.equal(running.status, "running");
  assert.equal(member(running, "implementer").now, undefined, "the implementer's turn has ended, so it has no now line");

  // Each handoff is a message with who, to whom and the text, its Markdown kept for the page to draw.
  assert.deepEqual(said(running.thread), [
    ["person", "implementer", "Write fixed.txt.", "brief"],
    ["implementer", "reviewer", "Ready for review, with **fixed.txt**:\n\n- it exists\n- it holds one line", "message"],
  ]);

  // Before it, the route's command that failed, then under the handoff the one that passed, each
  // with its command, exit code, time and output.
  const failed = running.thread.filter((entry): entry is FailedEntry => entry.kind === "failed");
  assert.equal(failed.length, 1, JSON.stringify(running.thread));
  assert.equal(failed[0]!.from, "implementer");
  assert.equal(failed[0]!.to, "reviewer");
  assert.equal(failed[0]!.check.command, CHECK, "the entry names the command");
  assert.equal(failed[0]!.check.code, 1);
  assert.match(failed[0]!.check.output, /fixed\.txt is missing/);
  const handed = running.thread.find((entry): entry is MessageEntry => entry.kind === "message" && entry.from === "implementer")!;
  assert.ok(running.thread.indexOf(failed[0]!) < running.thread.indexOf(handed), "the failed command comes before the handoff that passed");
  assert.equal(handed.check?.command, CHECK);
  assert.equal(handed.check?.code, 0);
  assert.match(handed.check?.output ?? "", /checks passed: 12 tests/);
  for (const check of [failed[0]!.check, handed.check!]) assert.ok(Number.isFinite(check.ms) && check.ms >= 0, `the command's time is ${check.ms} ms`);

  // The team: one node per member, one route per arrow, and the reviewer lit while it works.
  assert.deepEqual(running.team?.members, ["implementer", "reviewer"]);
  assert.deepEqual(
    running.team?.routes.map((route) => [route.from, route.to, route.run]),
    [
      ["implementer", "reviewer", CHECK],
      ["reviewer", "done", undefined],
    ],
  );
  assert.equal(member(running, "reviewer").lit, true);
  assert.equal(member(running, "implementer").lit, false);

  // The turn ends: the now line goes, the thread shows the handoff to done, and the result is the run's.
  writeFileSync(join(w.dir, "go"), "");
  const done = await apiWhen<Run>(url, `/api/runs/${id}`, "the run to end", (run) => run.status === "done");
  assert.equal(member(done, "reviewer").now, undefined);
  assert.deepEqual(said(done.thread).at(-1), ["reviewer", "done", "Approved.", "result"]);
  assert.deepEqual(
    done.members.filter((one) => one.lit).map((one) => one.name),
    [],
    "no member holds the work of a run that is done",
  );
  assert.equal(done.result, "Approved.", "the result is at the top");
  const row = rowOf(await api<Home>(url, "/api/home"), id);
  assert.equal(row.status, "done");
  assert.equal(row.needsYou, false, "the run is under finished, not under what needs you");
  assert.equal(row.result, "Approved.");
});

test("the live line shows only the turn that runs: a new turn with nothing to show yet does not show the last turn's tool call", async (t) => {
  const w = world(t, [
    { match: "^Tidy the docs\\.$", tool: "echo first turn", calls: [], answer: "Half done." },
    { match: "^Continue, or hand off when you are done\\.$", hold: "go", calls: [handoff("The docs are tidy.")], answer: "Done." },
  ]);
  const id = await start(w, "Tidy the docs.");
  const url = await w.serve();
  const running = await apiWhen<Run>(url, `/api/runs/${id}`, "the second turn to start", (run) => {
    const agent = run.members.find((one) => one.name === "agent");
    return agent?.turns === 2 && agent.now !== undefined;
  });
  const now = member(running, "agent").now!;
  assert.doesNotMatch(now, /echo first turn|Half done/, "the first turn's tool call and text are not what the agent does now");

  writeFileSync(join(w.dir, "go"), "");
  assert.equal((await w.sous("wait", id)).code, 0);
  const ended = await runJson(url, id);
  assert.equal(ended.status, "done");
  assert.equal(member(ended, "agent").now, undefined, "a member whose turn does not run has no now line");
});

test("story 5, the page half: an agent asks the person, the run shows under what needs you, and the answer from the page's box reaches the agent in its session", async (t) => {
  const w = world(t, [
    { match: "^Pick the date format\\.$", calls: [handoff("Which date format do you want, ISO or US?", "person")], answer: "Asked." },
    { match: "Use ISO\\.$", calls: [handoff("Dates are ISO now.")], answer: "Done." },
  ]);
  const id = await start(w, "Pick the date format.");
  assert.equal((await w.sous("wait", id)).code, 3);
  const url = await w.serve();

  const row = rowOf(await api<Home>(url, "/api/home"), id);
  assert.equal(row.needsYou, true, "the home lists the run under what needs the person");
  assert.deepEqual(
    row.needs.map((need) => [need.member, need.kind, need.text]),
    [["agent", "question", "Which date format do you want, ISO or US?"]],
  );

  const run = await runJson(url, id);
  assert.deepEqual(
    run.needs.map((need) => [need.member, need.kind, need.text]),
    [["agent", "question", "Which date format do you want, ISO or US?"]],
    "the run says agent waits for you, with its question",
  );
  assert.equal(member(run, "agent").state, "asking");
  assert.equal(run.can.tell, true, "the page has a box to answer in");

  const sent = await post(url, `/runs/${id}/tell`, { text: "Use ISO." });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  assert.equal(sent.json.out.trim(), "Sent to agent.");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Dates are ISO now.");
  const [asked, answered] = w.turns();
  assert.equal(answered!.texts?.at(-1) ?? answered!.prompt, "Use ISO.");
  assert.equal(answered!.sessionId, asked!.sessionId, "the agent goes on in its session");

  const after = await apiWhen<Home>(url, "/api/home", "the run to show as finished", (home) => home.runs.find((one) => one.id === id)?.status === "done");
  const finished = rowOf(after, id);
  assert.equal(finished.needsYou, false, "nothing needs the person any more");
  assert.deepEqual(finished.needs, []);
  assert.equal(finished.result, "Dates are ISO now.");
});

test("Approve and Send back on a route that waits for approval do what sous approve and sous tell to the writer do", async (t) => {
  const w = world(t, [
    { match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips for tidy dates.", "person")], answer: "Asked." },
    { match: "Make it shorter\\.$", calls: [handoff("Draft: Five tips.", "person")], answer: "Asked." },
    { match: "Approved\\.$", calls: [handoff("Sent: Five tips.", "done")], answer: "Sent." },
  ]);
  w.workflow("newsletter", NEWSLETTER);
  const id = await start(w, "newsletter");
  assert.equal((await w.sous("wait", id)).code, 3);
  const url = await w.serve();

  // The writer waits for the person's approval: the page shows Approve and Send back for it.
  const asking = await runJson(url, id);
  assert.deepEqual(
    asking.needs.map((need) => [need.member, need.kind, need.text]),
    [["writer", "approval", "Draft: Ten tips for tidy dates."]],
  );
  assert.equal(asking.needs[0]!.next, "cat > sent.txt; echo sent", "Approve runs the route's command next");
  assert.equal(member(asking, "writer").state, "asking");
  assert.equal(asking.can.tell, true, "Send back has a box to write in");
  assert.deepEqual(said(asking.thread).at(-1), ["writer", "person", "Draft: Ten tips for tidy dates.", "approval"]);

  // Send back puts the writer in the box, and the box sends the reason to it.
  const back = await post(url, `/runs/${id}/tell`, { member: "writer", text: "Make it shorter." });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  const again = await w.sous("wait", id);
  assert.equal(again.code, 3, again.stdout + again.stderr);
  assert.match(again.stdout, /Draft: Five tips\./);
  const second = await runJson(url, id);
  assert.deepEqual(
    second.needs.map((need) => [need.member, need.kind, need.text]),
    [["writer", "approval", "Draft: Five tips."]],
  );

  const approved = await post(url, `/runs/${id}/approve`, { member: "writer" });
  assert.equal(approved.status, 200, JSON.stringify(approved.json));
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.match(ended.stdout, /^Sent: Five tips\./);
  assert.deepEqual(
    thread(w, id).map(([, from, to, text]) => [from, to, text]),
    [
      ["person", "writer", "Write this week's newsletter."],
      ["writer", "person", "Draft: Ten tips for tidy dates."],
      ["person", "writer", "Make it shorter."],
      ["writer", "person", "Draft: Five tips."],
      ["person", "writer", "Approved."],
      ["writer", "done", "Sent: Five tips."],
    ],
  );
  const done = await runJson(url, id);
  assert.deepEqual(
    said(done.thread).map(([from, to, , kind]) => [from, to, kind]),
    [
      ["person", "writer", "brief"],
      ["writer", "person", "approval"],
      ["person", "writer", "answer"],
      ["writer", "person", "approval"],
      ["person", "writer", "approved"],
      ["writer", "done", "result"],
    ],
  );
  assert.deepEqual(done.needs, [], "nothing waits for approval any more");
  assert.equal(done.can.tell, false, "a run that is done has no box");

  // Nothing waits any more, and the page gets the command's reason.
  const late = await post(url, `/runs/${id}/approve`, { member: "writer" });
  assert.equal(late.status, 409);
  assert.match(late.json.err, /approv/i);
});

test("Stop and Resume on the page do what sous stop and sous resume do", async (t) => {
  const w = world(t, [
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser.")], answer: "Done." },
  ]);
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  const url = await w.serve();

  const running = await runJson(url, id);
  assert.equal(running.status, "running");
  assert.equal(running.can.stop, true, "a run that runs has Stop");
  assert.equal(running.can.resume, false, "a run that runs has nothing to resume");

  const stopped = await post(url, `/runs/${id}/stop`);
  assert.equal(stopped.status, 200, JSON.stringify(stopped.json));
  assert.match(stopped.json.out, new RegExp(`Run ${id} is stopped\\.`));
  assert.equal(recordOf(w, id).status, "stopped");
  const after = await apiWhen<Run>(url, `/api/runs/${id}`, "the stopped run", (run) => run.status === "stopped");
  assert.equal(after.can.resume, true, "a stopped run has Resume");
  assert.equal(after.can.stop, false);

  const resumed = await post(url, `/runs/${id}/resume`);
  assert.equal(resumed.status, 200, JSON.stringify(resumed.json));
  assert.match(resumed.json.out, new RegExp(`Run ${id} goes on\\.`));
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported the parser.");
  const [first, second] = w.turns();
  assert.equal(second!.prompt, "Continue the task.");
  assert.equal(second!.sessionId, first!.sessionId, "the run goes on in the same session");
  const done = await runJson(url, id);
  assert.equal(done.status, "done");
  assert.deepEqual([done.can.stop, done.can.resume], [false, false]);
});

test("a member that waits for the person while its helper runs shows under what needs you, and sous status says so too", async (t) => {
  const w = world(t, [
    {
      system: "You are agent,",
      match: "^Ship the release\\.$",
      calls: [{ tool: "start", args: { name: "tester", prompt: "Run the slow tests." } }, handoff("Which channel do I announce it in?", "person")],
      answer: "Asked.",
    },
    { system: "You are tester,", match: "^Run the slow tests\\.$", hold: "slow", calls: [handoff("The slow tests pass.")], answer: "Done." },
  ]);
  const id = await start(w, "Ship the release.");
  await w.until("the question to the person", () => readMessages(runOf(w, id)).some((m) => m.to === "person"));
  await w.until("the agent's turn to end", () => readMembers(runOf(w, id)).agent?.running === false);
  assert.equal(recordOf(w, id).status, "running", "the run runs while its helper does");

  const listed = await w.sous("status");
  assert.match(listed.stdout.split("\n")[0]!, new RegExp(`^${id}\\s+running\\s+Which channel do I announce it in\\?`));
  assert.match((await w.sous("status", id)).stdout, /^agent waits for you: Which channel do I announce it in\?$/m);
  const json = JSON.parse((await w.sous("status", id, "--json")).stdout) as { question?: string; members: Record<string, { question?: string }> };
  assert.equal(json.question, "Which channel do I announce it in?");
  assert.equal(json.members.agent?.question, "Which channel do I announce it in?");

  const url = await w.serve();
  const helper = recordOf(w, id).helpers![0]!;
  const home = await api<Home>(url, "/api/home");
  const row = rowOf(home, id);
  assert.equal(row.needsYou, true, "the run shows under what needs you");
  assert.equal(row.status, "running", "the run runs, and shows once, under what needs you");
  assert.deepEqual(
    home.runs.map((one) => one.id),
    [id],
    "the helper shows under its starter's row, not as a row of its own",
  );
  assert.deepEqual(
    row.needs.map((need) => [need.member, need.kind, need.text]),
    [["agent", "question", "Which channel do I announce it in?"]],
  );
  assert.deepEqual(
    row.helpers.map((one) => [one.id, one.name, one.member]),
    [[helper.id, "tester", "agent"]],
    "the helper is under its starter on the home page",
  );

  const run = await runJson(url, id);
  assert.deepEqual(
    run.needs.map((need) => [need.member, need.text]),
    [["agent", "Which channel do I announce it in?"]],
    "agent waits for you",
  );
  assert.equal(member(run, "agent").state, "asking");
  const started = run.thread.flatMap((entry) => (entry.kind === "helper" ? [entry.helper] : []));
  assert.deepEqual(
    started.map((one) => [one.id, one.name, one.member]),
    [[helper.id, "tester", "agent"]],
    "the helper is under the agent on the run's page",
  );
  const opened = await runJson(url, helper.id);
  assert.equal(said(opened.thread)[0]?.[2], "Run the slow tests.", "the helper's own thread opens on its task");
});

test("a path with a % that starts no escape gets 400, for a page and for a post", async (t) => {
  const w = world(t);
  const url = await w.serve();
  for (const path of ["/runs/%E0%A4%A", "/runs/a%zz/members/agent"]) {
    const response = await fetch(new URL(path, url));
    assert.equal(response.status, 400, `GET ${path}`);
    assert.match(await response.text(), /escape/);
  }
  const posted = await fetch(new URL("/runs/%E0%A4%A/stop", url), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(posted.status, 400);
});

/** What the server answers to a request whose target is `path` exactly as written, which fetch would resolve first. */
function rawGet(url: string, path: string): Promise<{ status: number; text: string }> {
  return new Promise((done, failed) => {
    const asked = request(new URL(url), { path }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (text += chunk));
      response.on("end", () => done({ status: response.statusCode!, text }));
    });
    asked.on("error", failed);
    asked.end();
  });
}

test("a path that starts with // is a path, not a host", async (t) => {
  const w = world(t, [{ match: "^Fix the bug\\.$", calls: [handoff("Fixed the bug.")], answer: "Done." }]);
  const id = await start(w, "Fix the bug.");
  assert.equal((await w.sous("wait", id)).code, 0);
  const url = await w.serve();
  const listed = await rawGet(url, "//api/home");
  assert.equal(listed.status, 200, listed.text);
  assert.deepEqual(
    (JSON.parse(listed.text) as Home).runs.map((row) => row.id),
    [id],
    "the home lists the run",
  );
  const shown = await rawGet(url, `//api/runs/${id}`);
  assert.equal(shown.status, 200, shown.text);
  const run = JSON.parse(shown.text) as Run;
  assert.equal(run.id, id);
  assert.equal(run.result, "Fixed the bug.", "the run's JSON gives its result");
});
