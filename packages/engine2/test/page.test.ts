// The user stories of step 4 in docs/features/teams/DESIGN.md: 15, the page half of 5, and the
// page's buttons. Each starts the real `sous2 serve --no-open` next to a run on the fake programs,
// and talks to it over HTTP as the page's script does: it reads the page's HTML and posts what the
// buttons and the box post. It checks what a person would see.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, start, thread, world } from "./helpers/world.js";

/** A workflow whose route to the reviewer runs a check that passes once fixed.txt exists. */
const CHECK = "test -f fixed.txt && echo 'checks passed: 12 tests' || { echo 'fixed.txt is missing'; exit 1; }";
const GATED = ["---", "start: implementer", "team:", "  implementer:", "    to:", `      reviewer: { run: "${CHECK.replaceAll('"', '\\"')}" }`, "  reviewer:", "    to: [done]", "---", "Write fixed.txt.", ""].join("\n");

/** A workflow whose writer must get the person's approval before it sends. */
const NEWSLETTER = ["---", "team:", "  writer:", "    to:", "      person: { approval: true }", '      done: { run: "cat > sent.txt; echo sent" }', "---", "Write this week's newsletter.", ""].join("\n");

/** The page at `path`, as HTML. */
async function page(url: string, path: string): Promise<string> {
  const response = await fetch(new URL(path, url));
  const text = await response.text();
  assert.equal(response.status, 200, `GET ${path} gave ${response.status}: ${text}`);
  return text;
}

/** Waits until the page at `path` passes `check`, reading it again as the page's script does, and gives it. */
async function pageWhen(url: string, path: string, what: string, check: (html: string) => boolean, timeoutMs = 30_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  let html = "";
  while (Date.now() < end) {
    html = await page(url, path);
    if (check(html)) return html;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Waited ${timeoutMs} ms for ${what}. The page was:\n${html}`);
}

/** Posts JSON to the page's server, as a button or the box does, and gives the status and the answer. */
async function post(url: string, path: string, body: Record<string, string> = {}): Promise<{ status: number; json: { code: number; out: string; err: string } }> {
  const response = await fetch(new URL(path, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, json: (await response.json()) as { code: number; out: string; err: string } };
}

/** The element whose id is `id`, as HTML from its start tag to its end tag, or undefined. */
function element(html: string, id: string): string | undefined {
  const open = new RegExp(`<([a-z]+)\\b[^>]*\\bid="${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(html);
  if (!open) return undefined;
  const tag = open[1]!;
  const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  tags.lastIndex = open.index;
  let depth = 0;
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    depth += match[1] ? -1 : 1;
    if (depth === 0) return html.slice(open.index, match.index + match[0].length);
  }
  throw new Error(`The element ${id} has no end tag.`);
}

/**
 * The text a person reads in some HTML: no tags, the entities decoded, the white space collapsed.
 * A tag inside a line of text, such as strong or code, leaves no space, and any other tag ends a word.
 */
function visible(html: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
  return html
    .replace(/<\/?(strong|em|code|a|span|time)\b[^>]*>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => entities[name]!)
    .replace(/\s+/g, " ")
    .trim();
}

test("story 15: the page shows the thread, a command that failed and then passed under its handoff, the live turn, a transcript and the team with the member at work lit", async (t) => {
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

  // While the reviewer's turn runs, a live line under its name says what it does now.
  const running = await pageWhen(url, `/runs/${id}`, "the reviewer's live line", (html) => /echo reading the diff/.test(element(html, "live-reviewer") ?? ""));
  assert.match(visible(element(running, "live-reviewer")!), /^reviewer\b/);
  assert.equal(element(running, "live-implementer"), undefined, "the implementer's turn has ended, so it has no live line");

  // Each handoff is a message with who, to whom and the text, its Markdown kept readable.
  assert.match(visible(element(running, "m1")!), /^person to implementer\b.*\bWrite fixed\.txt\.$/);
  const handed = element(running, "m2")!;
  assert.match(visible(handed), /^implementer to reviewer\b.*\bReady for review, with fixed\.txt: it exists it holds one line\b/);
  assert.match(handed, /<strong>fixed\.txt<\/strong>/);
  assert.match(handed, /<li>it exists<\/li>\s*<li>it holds one line<\/li>/);

  // Under it, the route's command: the run that failed, then the one that passed, each with its
  // time, and its output a click away.
  const checks = [...handed.matchAll(/<li class="check (failed|passed)">([\s\S]*?)<\/li>/g)].map((match) => ({ how: match[1]!, html: match[2]! }));
  assert.deepEqual(
    checks.map((check) => check.how),
    ["failed", "passed"],
  );
  for (const check of checks) {
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(check.html)?.[1] ?? "";
    assert.match(visible(summary), /test -f fixed\.txt/, "the line names the command");
    assert.match(visible(summary), /\b\d+ ms\b|\b\d+\.\d s\b/, "the line gives the command's time");
    assert.match(check.html, /^<details\b/, "the output opens on a click");
  }
  assert.match(visible(/<summary>([\s\S]*?)<\/summary>/.exec(checks[0]!.html)![1]!), /failed with exit code 1/);
  assert.match(checks[0]!.html, /<\/summary>[\s\S]*fixed\.txt is missing/);
  assert.match(visible(/<summary>([\s\S]*?)<\/summary>/.exec(checks[1]!.html)![1]!), /passed/);
  assert.match(checks[1]!.html, /<\/summary>[\s\S]*checks passed: 12 tests/);

  // The team: one box per member, one arrow per route, and the reviewer lit while it works.
  const graph = element(running, "graph")!;
  assert.match(graph, /^<svg\b/);
  assert.match(graph, /<g class="node lit" id="node-reviewer"/);
  assert.match(graph, /<g class="node" id="node-implementer"/);
  assert.deepEqual(
    [...graph.matchAll(/<path class="route" data-from="([^"]+)" data-to="([^"]+)"/g)].map((match) => [match[1], match[2]]),
    [
      ["implementer", "reviewer"],
      ["reviewer", "done"],
    ],
  );

  // A click on a member opens its transcript, by turn.
  assert.match(element(running, "member-reviewer")!, new RegExp(`href="/runs/${id}/members/reviewer"`));
  const transcript = visible(element(await page(url, `/runs/${id}/members/reviewer`), "transcript")!);
  assert.match(transcript, /^Turn 1\b.*\bReady for review, with fixed\.txt.*\becho reading the diff\b/);

  // The turn ends: its live line goes, and the thread shows the handoff to done.
  writeFileSync(join(w.dir, "go"), "");
  const done = await pageWhen(url, `/runs/${id}`, "the run to end", (html) => /<main id="live" data-status="done"/.test(html));
  assert.equal(element(done, "live-reviewer"), undefined);
  assert.match(visible(element(done, "m3")!), /^reviewer to done\b.*\bApproved\.$/);
  assert.doesNotMatch(element(done, "graph")!, /class="node lit"/, "no member holds the work of a run that is done");
  assert.match(visible(element(done, "head")!), /\bdone\b.*\bApproved\./, "the result is at the top");
  assert.match(element(await page(url, "/"), "finished")!, new RegExp(`href="/runs/${id}"`));
});

test("the live line shows only the turn that runs: a new turn with nothing to show yet does not show the last turn's tool call", async (t) => {
  const w = world(t, [
    { match: "^Tidy the docs\\.$", tool: "echo first turn", calls: [], answer: "Half done." },
    { match: "^Continue, or hand off when you are done\\.$", hold: "go", calls: [handoff("The docs are tidy.")], answer: "Done." },
  ]);
  const id = await start(w, "Tidy the docs.");
  const url = await w.serve();
  // The fake logs a held turn only once its hold ends, so the page's transcript says when turn 2 began.
  await pageWhen(url, `/runs/${id}/members/agent`, "the second turn to start", (html) => /\bTurn 2\b/.test(visible(element(html, "transcript") ?? "")));
  const html = await page(url, `/runs/${id}`);
  const live = visible(element(html, "live-agent") ?? "");
  assert.match(live, /^agent\b/, "the agent's turn runs");
  assert.doesNotMatch(live, /echo first turn|Half done/, "the first turn's tool call and text are not what the agent does now");

  // The transcript keeps each line under the turn it came from.
  const transcript = visible(element(await page(url, `/runs/${id}/members/agent`), "transcript")!);
  assert.match(transcript, /^Turn 1\b.*\becho first turn\b.*\bTurn 2\b.*\bContinue, or hand off when you are done\./);
  assert.doesNotMatch(transcript.slice(transcript.indexOf("Turn 2")), /echo first turn/);

  writeFileSync(join(w.dir, "go"), "");
  assert.equal((await w.sous2("wait", id)).code, 0);
});

test("story 5, the page: an agent asks the person, the run shows under what needs you, and the answer from the page's box reaches the agent in its session", async (t) => {
  const w = world(t, [
    { match: "^Pick the date format\\.$", calls: [handoff("Which date format do you want, ISO or US?", "person")], answer: "Asked." },
    { match: "Use ISO\\.$", calls: [handoff("Dates are ISO now.")], answer: "Done." },
  ]);
  const id = await start(w, "Pick the date format.");
  assert.equal((await w.sous2("wait", id)).code, 3);
  const url = await w.serve();

  const home = await page(url, "/");
  const needs = element(home, "needs");
  assert.ok(needs, "the home page has a group of runs that need the person");
  assert.match(needs, new RegExp(`href="/runs/${id}"`));
  assert.match(visible(needs), /Which date format do you want, ISO or US\?/);
  assert.doesNotMatch(element(home, "finished") ?? "", new RegExp(id));

  const run = await page(url, `/runs/${id}`);
  assert.match(visible(element(run, "ask-agent")!), /^agent waits for you\b.*\bWhich date format do you want, ISO or US\?/);
  assert.match(element(run, "box")!, /<textarea\b[^>]*\bname="text"/, "the page has a box to answer in");

  const sent = await post(url, `/runs/${id}/tell`, { text: "Use ISO." });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  assert.equal(sent.json.out.trim(), "Sent to agent.");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Dates are ISO now.");
  const [asked, answered] = w.turns();
  assert.equal(answered!.texts?.at(-1) ?? answered!.prompt, "Use ISO.");
  assert.equal(answered!.sessionId, asked!.sessionId, "the agent goes on in its session");

  const after = await pageWhen(url, "/", "the run to show as finished", (html) => (element(html, "finished") ?? "").includes(`href="/runs/${id}"`));
  assert.equal(element(after, "needs"), undefined, "nothing needs the person any more");
});

test("Approve and Send back on a route that waits for approval do what sous2 approve and sous2 tell to the writer do", async (t) => {
  const w = world(t, [
    { match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips for tidy dates.", "person")], answer: "Asked." },
    { match: "Make it shorter\\.$", calls: [handoff("Draft: Five tips.", "person")], answer: "Asked." },
    { match: "Approved\\.$", calls: [handoff("Sent: Five tips.", "done")], answer: "Sent." },
  ]);
  w.workflow("newsletter", NEWSLETTER);
  const id = await start(w, "newsletter");
  assert.equal((await w.sous2("wait", id)).code, 3);
  const url = await w.serve();

  const ask = element(await page(url, `/runs/${id}`), "ask-writer")!;
  assert.match(visible(ask), /^writer waits for your approval\b.*\bDraft: Ten tips for tidy dates\./);
  assert.match(ask, /<button\b[^>]*\bdata-act="approve"[^>]*\bdata-member="writer"[^>]*>Approve<\/button>/);
  assert.match(ask, /<button\b[^>]*\bdata-act="send-back"[^>]*\bdata-member="writer"[^>]*>Send back<\/button>/);

  // Send back puts the writer in the box, and the box sends the reason to it.
  const back = await post(url, `/runs/${id}/tell`, { member: "writer", text: "Make it shorter." });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  const again = await w.sous2("wait", id);
  assert.equal(again.code, 3, again.stdout + again.stderr);
  assert.match(again.stdout, /Draft: Five tips\./);

  const approved = await post(url, `/runs/${id}/approve`, { member: "writer" });
  assert.equal(approved.status, 200, JSON.stringify(approved.json));
  const ended = await w.sous2("wait", id);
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

  // Nothing waits any more, and the page gets the command's reason.
  const late = await post(url, `/runs/${id}/approve`, { member: "writer" });
  assert.equal(late.status, 409);
  assert.match(late.json.err, /approv/i);
});

test("Stop and Resume on the page do what sous2 stop and sous2 resume do", async (t) => {
  const w = world(t, [
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser.")], answer: "Done." },
  ]);
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  const url = await w.serve();

  const head = element(await page(url, `/runs/${id}`), "head")!;
  assert.match(head, /<button\b[^>]*\bdata-act="stop"[^>]*>Stop<\/button>/);
  assert.doesNotMatch(head, /data-act="resume"/, "a run that runs has nothing to resume");

  const stopped = await post(url, `/runs/${id}/stop`);
  assert.equal(stopped.status, 200, JSON.stringify(stopped.json));
  assert.match(stopped.json.out, new RegExp(`Run ${id} is stopped\\.`));
  assert.equal(recordOf(w, id).status, "stopped");
  const after = await pageWhen(url, `/runs/${id}`, "the stopped run", (html) => /<main id="live" data-status="stopped"/.test(html));
  assert.match(element(after, "head")!, /<button\b[^>]*\bdata-act="resume"[^>]*>Resume<\/button>/);
  assert.doesNotMatch(element(after, "head")!, /data-act="stop"/);

  const resumed = await post(url, `/runs/${id}/resume`);
  assert.equal(resumed.status, 200, JSON.stringify(resumed.json));
  assert.match(resumed.json.out, new RegExp(`Run ${id} goes on\\.`));
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported the parser.");
  const [first, second] = w.turns();
  assert.equal(second!.prompt, "Continue the task.");
  assert.equal(second!.sessionId, first!.sessionId, "the run goes on in the same session");
});

test("a member that waits for the person while its helper runs shows under what needs you, and sous2 status says so too", async (t) => {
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

  const listed = await w.sous2("status");
  assert.match(listed.stdout.split("\n")[0]!, new RegExp(`^${id}\\s+running\\s+Which channel do I announce it in\\?`));
  assert.match((await w.sous2("status", id)).stdout, /^agent waits for you: Which channel do I announce it in\?$/m);
  const json = JSON.parse((await w.sous2("status", id, "--json")).stdout) as { question?: string; members: Record<string, { question?: string }> };
  assert.equal(json.question, "Which channel do I announce it in?");
  assert.equal(json.members.agent?.question, "Which channel do I announce it in?");

  const url = await w.serve();
  const home = await page(url, "/");
  assert.match(element(home, "needs") ?? "", new RegExp(`href="/runs/${id}"`));
  assert.doesNotMatch(element(home, "running") ?? "", new RegExp(`href="/runs/${id}"`), "the run shows once, under what needs you");
  const runPage = await page(url, `/runs/${id}`);
  assert.match(visible(element(runPage, "ask-agent")!), /^agent waits for you\b.*\bWhich channel do I announce it in\?/);

  // The helper shows under the member that started it, and under its starter's row, each with a
  // link to the helper's own thread.
  const helper = recordOf(w, id).helpers![0]!;
  const link = new RegExp(`<a href="/runs/${helper.id}"[^>]*>[^<]*\\btester\\b`);
  assert.match(element(runPage, "member-agent") ?? "", link, "the helper is under the agent on the run's page");
  assert.match(element(home, `run-${id}`) ?? "", new RegExp(`href="/runs/${helper.id}"`), "the helper is under its starter on the home page");
  assert.match(visible(element(await page(url, `/runs/${helper.id}`), "thread") ?? ""), /\bRun the slow tests\./, "the link opens the helper's thread");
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
  assert.equal((await w.sous2("wait", id)).code, 0);
  const url = await w.serve();
  const runs = await rawGet(url, "//");
  assert.equal(runs.status, 200, runs.text);
  assert.ok(runs.text.includes(id), "the runs page lists the run");
  const shown = await rawGet(url, `//runs/${id}`);
  assert.equal(shown.status, 200, shown.text);
  assert.ok(shown.text.includes("Fixed the bug."), "the run's page shows its result");
});
