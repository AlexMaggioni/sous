// A helper's `sous:` line: a helper whose team has no top line takes its starter member's line as
// its top line, and its record holds it. A helper workflow's own top line, and a line on one of its
// members, stay as the file gives them. A starter with no line gives none.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readThread } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, world, type FakeRule, type World } from "./helpers/world.js";

/** The starter's workflow: one member, lead, with `top` as its top line and `member` as lead's, each left out when undefined. */
function starter(top: string | undefined, member: string | undefined): string {
  return [
    "---",
    ...(top === undefined ? [] : [`sous: ${top}`]),
    "team:",
    "  lead:",
    ...(member === undefined ? [] : [`    sous: ${member}`]),
    "    to: [done]",
    "---",
    "Plan the work.",
    "",
  ].join("\n");
}

/** A helper workflow named reader: one member, reader, with `top` and `member` as its lines, each left out when undefined. */
function helperFile(top: string | undefined, member: string | undefined): string {
  return [
    "---",
    ...(top === undefined ? [] : [`sous: ${top}`]),
    "team:",
    "  reader:",
    ...(member === undefined ? [] : [`    sous: ${member}`]),
    "    to: [done]",
    "---",
    "Read the files.",
    "",
  ].join("\n");
}

/**
 * Rules under which lead starts the helper reader, reader hands its result back, and lead then
 * hands to done. `run` is the shell command reader's turn runs, as a model's Bash call would.
 */
function rules(run?: string): FakeRule[] {
  return [
    { system: "You are lead,", match: "Parser read\\.", calls: [handoff("Planned.", "done")], answer: "Done." },
    { system: "You are lead,", match: "Plan the work\\.", calls: [{ tool: "start", args: { name: "reader", prompt: "Read the parser." } }], answer: "Started a reader." },
    { system: "You are reader,", ...(run === undefined ? {} : { run }), calls: [handoff("Parser read.", "done")], answer: "Done." },
  ];
}

/** Runs the starter's workflow to its end and gives the record of its one helper's run. */
async function helperOf(w: World): Promise<{ id: string; team: ReturnType<typeof recordOf>["team"] }> {
  const ended = await runToEnd(w, "plan");
  assert.equal(ended.status, "done", JSON.stringify(ended));
  const helpers = recordOf(w, ended.id).helpers ?? [];
  assert.equal(helpers.length, 1, "lead started one helper");
  const { id } = helpers[0]!;
  assert.equal(recordOf(w, id).status, "done");
  return { id, team: recordOf(w, id).team };
}

/** The notes from sous itself in the run's thread. */
const notes = (w: World, id: string): string[] => readThread(runOf(w, id)).flatMap((item) => ("note" in item ? [item.note] : []));

/** A shell command that calls sous status on the turn's own run and keeps its stderr and exit code in the world's folder. */
function statusCall(w: World): { run: string; stderr: string; code: string } {
  const stderr = join(w.dir, "status-stderr.txt");
  const code = join(w.dir, "status-code.txt");
  return { run: `sous status "$SOUS_RUN_ID" > /dev/null 2> ${JSON.stringify(stderr)}; echo $? > ${JSON.stringify(code)}`, stderr, code };
}

test("a helper from a prompt takes the starter member's own line, and its member is refused what the line leaves out", async (t) => {
  const w = world(t);
  const call = statusCall(w);
  w.rules(rules(call.run));
  w.workflow("plan", starter("false", "[log]"));
  const helper = await helperOf(w);

  assert.deepEqual(helper.team.sous, ["log"], "the helper's top line is lead's own line, not the starter team's top line");
  assert.equal(helper.team.members.reader?.sous, undefined, "the helper's member has no line of its own");

  assert.equal(readFileSync(call.code, "utf8").trim(), "2");
  assert.equal(readFileSync(call.stderr, "utf8"), "sous: The member reader may call sous log. sous status is not one of them.\n");
  assert.ok(
    notes(w, helper.id).includes("The member reader called sous status, which its sous: line does not allow. It may call sous log."),
    notes(w, helper.id).join("\n"),
  );
});

test("a helper from a workflow with no line takes the starter's line, here the starter team's top line", async (t) => {
  const w = world(t, rules());
  w.workflow("plan", starter("[status]", undefined));
  w.workflow("reader", helperFile(undefined, undefined));
  const helper = await helperOf(w);

  assert.deepEqual(helper.team.sous, ["status"]);
  assert.equal(helper.team.members.reader?.sous, undefined);
});

test("a helper from a workflow with a top line keeps its own top line", async (t) => {
  const w = world(t, rules());
  w.workflow("plan", starter(undefined, "[status]"));
  w.workflow("reader", helperFile("[log]", undefined));
  const helper = await helperOf(w);

  assert.deepEqual(helper.team.sous, ["log"]);
  assert.equal(helper.team.members.reader?.sous, undefined);
});

test("a member of the helper's workflow with its own line keeps it", async (t) => {
  const w = world(t, rules());
  w.workflow("plan", starter(undefined, "[status]"));
  w.workflow("reader", helperFile(undefined, "false"));
  const helper = await helperOf(w);

  assert.equal(helper.team.members.reader?.sous, false, "the member's own line stays");
  assert.deepEqual(helper.team.sous, ["status"], "the top line the helper had none of is the starter's");
});

test("a starter with no line gives none, so the helper's member may call any command", async (t) => {
  const w = world(t);
  const call = statusCall(w);
  w.rules(rules(call.run));
  w.workflow("plan", starter(undefined, undefined));
  const helper = await helperOf(w);

  assert.equal(helper.team.sous, undefined);
  assert.equal(helper.team.members.reader?.sous, undefined);

  assert.equal(readFileSync(call.code, "utf8").trim(), "0", readFileSync(call.stderr, "utf8"));
  assert.equal(readFileSync(call.stderr, "utf8"), "");
  assert.ok(!notes(w, helper.id).some((note) => note.includes("sous: line")), notes(w, helper.id).join("\n"));
});
