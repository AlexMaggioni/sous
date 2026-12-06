// B9 in docs/features/view/DESIGN.md: sous approve --note sends Approved., a blank line and the
// trimmed note, and that text is the member's next prompt. Need.next names the run command of the
// asker's route to done, for the page's hint.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { MessageEntry } from "@sous-run/view";
import { runOf as apiRun } from "../src/api.js";
import { homePaths } from "../src/home.js";
import { readMessages } from "../src/store.js";
import { PERSON } from "../src/workflow.js";
import { handoff, runOf, start, world, type World } from "./helpers/world.js";

const SEND = "cat > sent.txt; echo sent";

/** A workflow whose writer must get the person's approval, and whose route to done runs SEND. */
const NEWSLETTER = [
  "---",
  "team:",
  "  writer:",
  "    to:",
  "      person: { approval: true }",
  `      done: { run: ${JSON.stringify(SEND)} }`,
  "---",
  "Write this week's newsletter.",
  "",
].join("\n");

/** A world with the newsletter workflow, whose writer asks for approval and sends once approved. */
function newsletter(t: { after(fn: () => void): void }): World {
  const w = world(t, [
    { match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips.", "person")], answer: "Asked." },
    { match: "Approved\\.", calls: [handoff("Sent: Ten tips.", "done")], answer: "Sent." },
  ]);
  w.workflow("newsletter", NEWSLETTER);
  return w;
}

/** A newsletter run that waits for the writer's approval. */
async function waiting(w: World): Promise<string> {
  const id = await start(w, "newsletter");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  return id;
}

/** The text of the person's last message to the writer. */
const lastToWriter = (w: World, id: string) => readMessages(runOf(w, id)).filter((m) => m.from === PERSON && m.to === "writer").at(-1)?.text;

/** The API's view of the run. */
function view(w: World, id: string) {
  const run = apiRun(homePaths(w.home), id);
  assert.ok(run, `run ${id} has an API view`);
  return run;
}

test("sous approve --note sends Approved., a blank line and the trimmed note, as the member's next prompt, and the thread entry holds only the note", async (t) => {
  const w = newsletter(t);
  const id = await waiting(w);
  const need = view(w, id).needs[0];
  assert.equal(need?.kind, "approval");
  assert.equal(need?.next, SEND, "the hint names the run command of the writer's route to done");

  const approved = await w.sous("approve", id, "--note", "  fix it  ");
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  assert.equal(approved.stdout.trim(), "Sent to writer.");
  assert.equal(lastToWriter(w, id), "Approved.\n\nfix it");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);

  const turns = w.turns();
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.texts?.at(-1) ?? turns[1]!.prompt, "Approved.\n\nfix it", "the member's next prompt is that text");

  const entries = view(w, id).thread.filter((entry): entry is MessageEntry => "seq" in entry);
  const entry = entries.find((one) => one.from === PERSON && one.to.includes("writer") && one.kind !== "brief");
  assert.equal(entry?.kind, "approved");
  assert.equal(entry?.text, "fix it", "an approved entry's text is only the note");
});

test("sous approve with a blank note or none sends Approved. alone, and sous help names --note", async (t) => {
  const w = newsletter(t);
  const blank = await waiting(w);
  const withBlank = await w.sous("approve", blank, "--note", "   ");
  assert.equal(withBlank.code, 0, withBlank.stdout + withBlank.stderr);
  assert.equal(lastToWriter(w, blank), "Approved.");

  const none = await waiting(w);
  const without = await w.sous("approve", none);
  assert.equal(without.code, 0, without.stdout + without.stderr);
  assert.equal(lastToWriter(w, none), "Approved.");

  const help = await w.sous("help");
  assert.equal(help.code, 0, help.stderr);
  assert.match(help.stdout, /--note/);
  for (const id of [blank, none]) assert.equal((await w.sous("wait", id)).code, 0);
});

test("POST approve with a note writes the same text as sous approve --note", async (t) => {
  const w = newsletter(t);
  const id = await waiting(w);
  const url = await w.serve();
  const response = await fetch(new URL(`/runs/${id}/approve`, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "  fix it  " }) });
  const answer = (await response.json()) as { code: number; out: string; err: string };
  assert.equal(response.status, 200, JSON.stringify(answer));
  assert.equal(answer.out, "Sent to writer.");
  assert.equal(lastToWriter(w, id), "Approved.\n\nfix it");
  assert.equal((await w.sous("wait", id)).code, 0);
});

test("a need's next is undefined when the asker has no route to done", async (t) => {
  const w = world(t, [{ system: "You write", match: "^Write the notes\\.$", calls: [handoff("Which format?", "person")], answer: "Asked." }]);
  w.agent("writer", "You write the notes.\n");
  w.agent("editor", "You edit the notes.\n");
  const id = await start(w, "--team", "writer,editor", "Write the notes.");
  assert.equal((await w.sous("wait", id)).code, 3);
  const [need] = view(w, id).needs;
  assert.equal(need?.member, "writer");
  assert.equal(need?.kind, "question");
  assert.equal(need?.next, undefined, "the writer hands only to the editor");
});
