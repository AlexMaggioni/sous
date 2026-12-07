// The `sous:` line at work: a member's process carries SOUS_MEMBER and SOUS_RUN_ID, and sous refuses
// a command the member's line leaves out, with exit 2, a message and a note in the run's thread.
// The check reads the run's record, never the workflow file. help and version always pass.

import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { VERSION } from "../src/home.js";
import { readThread } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, world, type SousResult, type World } from "./helpers/world.js";

/** A workflow whose members each have the line given, or none when it is undefined. The first member starts. */
function file(top: string | undefined, members: Record<string, string | undefined>): string {
  const names = Object.keys(members);
  return [
    "---",
    ...(top === undefined ? [] : [`sous: ${top}`]),
    `start: ${names[0]}`,
    "team:",
    ...names.flatMap((name) => [`  ${name}:`, ...(members[name] === undefined ? [] : [`    sous: ${members[name]}`]), "    to: [done]"]),
    "---",
    "Triage the issues.",
    "",
  ].join("\n");
}

/** Rules under which every turn hands to done at once. */
const FINISH = [{ calls: [handoff("Finished.", "done")], answer: "Done." }];

/** A run of `text`, saved as workflow `name`, that has ended. */
async function endedRun(w: World, name: string, text: string): Promise<string> {
  w.workflow(name, text);
  const { id, status } = await runToEnd(w, name);
  assert.equal(status, "done");
  return id;
}

/** sous as the member `member` of run `run` calls it. */
const as = (w: World, member: string, run: string, ...args: string[]): Promise<SousResult> => w.sousWith({ env: { SOUS_MEMBER: member, SOUS_RUN_ID: run } }, ...args);

/** The notes from sous itself in the run's thread. */
const notes = (w: World, id: string): string[] => readThread(runOf(w, id)).flatMap((item) => ("note" in item ? [item.note] : []));

const listRefusal = (member: string, may: string, called: string) => `sous: The member ${member} may call ${may}. sous ${called} is not one of them.\n`;
const noneRefusal = (member: string, called: string) => `sous: The member ${member} may not call sous, other than sous help and sous version. sous ${called} is refused.\n`;
const listNote = (member: string, called: string, may: string) => `The member ${member} called sous ${called}, which its sous: line does not allow. It may call ${may}.`;
const noneNote = (member: string, called: string) => `The member ${member} called sous ${called}, which its sous: line does not allow. It may call no sous command.`;
const noRun = (member: string) => `sous: SOUS_MEMBER names the member ${member}, and SOUS_RUN_ID is empty. To call sous as yourself, unset SOUS_MEMBER and SOUS_RUN_ID.\n`;
const unknown = (member: string, run: string) => `sous: SOUS_MEMBER names the member ${member} of run ${run}, and sous cannot find it. To call sous as yourself, unset SOUS_MEMBER and SOUS_RUN_ID.\n`;

/** Asserts the call was refused with exit 2 and exactly `stderr`. */
function refused(result: SousResult, stderr: string): void {
  assert.equal(result.code, 2, result.stdout + result.stderr);
  assert.equal(result.stderr, stderr);
}

test("a member whose line lists status is refused sous discard, with a note in the thread, and may call sous status", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(w, "triage", file(undefined, { triager: "[status]" }));
  const before = notes(w, id);

  refused(await as(w, "triager", id, "discard", id), listRefusal("triager", "sous status", "discard"));
  assert.deepEqual(notes(w, id), [...before, listNote("triager", "discard", "sous status")]);
  assert.equal(recordOf(w, id).id, id, "the run is still there");

  const status = await as(w, "triager", id, "status", id);
  assert.equal(status.code, 0, status.stdout + status.stderr);
  assert.match(status.stdout, new RegExp(id));
});

test("the refusal names the line's words in its order, once each, without help and version", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(
    w,
    "words",
    file(undefined, { one: "[status]", two: "[run, status]", three: "[log, run, status]", dup: "[status, run, status]", extra: "[help, status, version, log]" }),
  );
  const cases: Array<[string, string]> = [
    ["one", "sous status"],
    ["two", "sous run and sous status"],
    ["three", "sous log, sous run and sous status"],
    ["dup", "sous status and sous run"],
    ["extra", "sous status and sous log"],
  ];
  for (const [member, may] of cases) {
    const before = notes(w, id);
    refused(await as(w, member, id, "discard", id), listRefusal(member, may, "discard"));
    assert.deepEqual(notes(w, id), [...before, listNote(member, "discard", may)], member);
  }
});

test("a line of false, [] or only help and version refuses every command but help and version", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(w, "none", file(undefined, { off: "false", empty: "[]", basics: "[help, version]" }));
  for (const member of ["off", "empty", "basics"]) {
    const before = notes(w, id);
    refused(await as(w, member, id, "discard", id), noneRefusal(member, "discard"));
    assert.deepEqual(notes(w, id), [...before, noneNote(member, "discard")], member);
    for (const args of [["help"], ["--help"], ["-h"], ["version"], []]) {
      const passed = await as(w, member, id, ...args);
      assert.equal(passed.code, 0, `${member}: sous ${args.join(" ")}\n${passed.stdout}${passed.stderr}`);
      assert.notEqual(passed.stdout, "", `${member}: sous ${args.join(" ")} printed its text`);
    }
  }
});

test("a member under no line may call any command", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(w, "open", file(undefined, { triager: undefined }));
  const before = notes(w, id);
  for (const args of [["status", id], ["log", id], ["status"]]) {
    const called = await as(w, "triager", id, ...args);
    assert.equal(called.code, 0, `sous ${args.join(" ")}\n${called.stdout}${called.stderr}`);
  }
  refused(await as(w, "triager", id, "discrd"), "sous: Unknown command discrd. See sous help.\n");
  assert.deepEqual(notes(w, id), before, "no call added a note");
  const discarded = await as(w, "triager", id, "discard", id);
  assert.equal(discarded.code, 0, discarded.stdout + discarded.stderr);
  assert.ok(!(await w.sous("status")).stdout.includes(id), "the run is gone");
});

test("a member's own line wins over the top line, in both directions", async (t) => {
  const w = world(t, FINISH);
  const closed = await endedRun(w, "closed", file("false", { lead: "[status]", other: undefined }));
  const status = await as(w, "lead", closed, "status", closed);
  assert.equal(status.code, 0, status.stdout + status.stderr);
  refused(await as(w, "lead", closed, "discard", closed), listRefusal("lead", "sous status", "discard"));
  refused(await as(w, "other", closed, "status", closed), noneRefusal("other", "status"));

  const open = await endedRun(w, "open", file("[status, log]", { lead: "false", other: undefined }));
  refused(await as(w, "lead", open, "status", open), noneRefusal("lead", "status"));
  const log = await as(w, "other", open, "log", open);
  assert.equal(log.code, 0, log.stdout + log.stderr);
  refused(await as(w, "other", open, "discard", open), listRefusal("other", "sous status and sous log", "discard"));
});

test("the check reads the run's record, so a workflow file that loses its line changes nothing", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(w, "triage", file(undefined, { triager: "[status]" }));
  w.workflow("triage", file(undefined, { triager: undefined }));
  refused(await as(w, "triager", id, "discard", id), listRefusal("triager", "sous status", "discard"));
});

test("an unknown member, an unknown run and an empty or missing run id are refused, with no note in any thread", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(w, "triage", file(undefined, { triager: "[status]" }));
  const before = notes(w, id);

  refused(await as(w, "ghost", id, "status", id), unknown("ghost", id));
  refused(await as(w, "triager", "r-1", "status", id), unknown("triager", "r-1"));
  refused(await as(w, "triager", "", "status", id), noRun("triager"));
  refused(await w.sousWith({ env: { SOUS_MEMBER: "triager" } }, "status", id), noRun("triager"));
  assert.deepEqual(notes(w, id), before);
});

test("a refusal whose note cannot be written still exits 2 with its message", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(w, "triage", file(undefined, { triager: "[status]" }));
  const before = notes(w, id);
  const folder = runOf(w, id).dir;
  chmodSync(folder, 0o555);
  t.after(() => chmodSync(folder, 0o755));
  refused(await as(w, "triager", id, "discard", id), listRefusal("triager", "sous status", "discard"));
  assert.deepEqual(notes(w, id), before, "no note could be written");
});

test("a limited member's _worker, a misspelled command and a command's --help are calls of that first word", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(w, "triage", file(undefined, { triager: "[status]" }));
  refused(await as(w, "triager", id, "_worker", id), listRefusal("triager", "sous status", "_worker"));
  refused(await as(w, "triager", id, "discrd"), listRefusal("triager", "sous status", "discrd"));
  refused(await as(w, "triager", id, "run", "--help"), listRefusal("triager", "sous status", "run"));
  const tail = notes(w, id).slice(-3);
  assert.deepEqual(tail, ["_worker", "discrd", "run"].map((called) => listNote("triager", called, "sous status")));
});

test("a member's --help after a command its line allows prints the help, and sous --version always passes", async (t) => {
  const w = world(t, FINISH);
  const id = await endedRun(w, "triage", file(undefined, { triager: "[status]", off: "false" }));
  const help = await w.sous("help");
  const asked = await as(w, "triager", id, "status", "--help");
  assert.equal(asked.code, 0, asked.stdout + asked.stderr);
  assert.equal(asked.stdout, help.stdout);
  const version = await as(w, "off", id, "--version");
  assert.equal(version.code, 0, version.stdout + version.stderr);
  assert.equal(version.stdout.trim(), VERSION);
});

test("the setup member and the overseer get the top line", async (t) => {
  const w = world(t, [
    { system: "You are setup", calls: [handoff("Ready.")], answer: "Done." },
    { calls: [handoff("Finished.", "done")], answer: "Done." },
  ]);
  w.agent("setup", "---\nname: setup\n---\nYou get worktrees ready to work in.\n");
  w.agent("lead", "You oversee the team and answer its questions.\n");
  w.workflow("triage", file("[status]", { triager: "[run, status]" }));
  const { id, status } = await runToEnd(w, "--overseer", "lead", "triage");
  assert.equal(status, "done");
  assert.deepEqual(Object.keys(recordOf(w, id).team.members).sort(), ["overseer", "setup", "triager"]);

  refused(await as(w, "setup", id, "run", "Again."), listRefusal("setup", "sous status", "run"));
  refused(await as(w, "overseer", id, "run", "Again."), listRefusal("overseer", "sous status", "run"));
  refused(await as(w, "triager", id, "discard", id), listRefusal("triager", "sous run and sous status", "discard"));
});

test("a turn's shell has SOUS_MEMBER and SOUS_RUN_ID, and its sous call goes through the check", async (t) => {
  const w = world(t);
  const seen = join(w.dir, "seen.txt");
  const said = join(w.dir, "said.txt");
  w.rules([
    {
      match: "Triage the issues",
      run: `echo "$SOUS_MEMBER $SOUS_RUN_ID" > ${JSON.stringify(seen)}; sous discard x 2> ${JSON.stringify(said)}`,
      calls: [handoff("Which label?", "person")],
      answer: "Asked.",
    },
  ]);
  w.workflow("triage", file(undefined, { triager: "[status]" }));
  const ran = await w.sous("run", "--wait", "--json", "triage");
  assert.equal(ran.code, 3, ran.stdout + ran.stderr);
  const id = (JSON.parse(ran.stdout) as { id: string }).id;

  assert.equal(readFileSync(seen, "utf8").trim(), `triager ${id}`);
  assert.equal(readFileSync(said, "utf8"), listRefusal("triager", "sous status", "discard"));
  assert.ok(notes(w, id).includes(listNote("triager", "discard", "sous status")), notes(w, id).join("\n"));
});

test("sous join gives the opened session SOUS_MEMBER and SOUS_RUN_ID", async (t) => {
  const w = world(t, [
    { match: "Triage the issues", calls: [handoff("Which label?", "person")], answer: "Asked." },
    { match: "^Continue the task\\.$", calls: [handoff("Finished.", "done")], answer: "Done." },
  ]);
  w.workflow("triage", file(undefined, { triager: undefined }));
  const ran = await w.sous("run", "--wait", "--json", "triage");
  assert.equal(ran.code, 3, ran.stdout + ran.stderr);
  const id = (JSON.parse(ran.stdout) as { id: string }).id;

  const joined = await w.sous("join", id, "triager");
  assert.equal(joined.code, 0, joined.stdout + joined.stderr);
  const byHand = w.log().filter((line) => line.byHand === true);
  assert.equal(byHand.length, 1);
  assert.equal(byHand[0]!.sousMember, "triager");
  assert.equal(byHand[0]!.sousRunId, id);
});

test("sous help names the sous: line, which limits the commands a member may call", async (t) => {
  const w = world(t);
  const help = await w.sous("help");
  assert.equal(help.code, 0, help.stderr);
  const lines = help.stdout.split("\n").filter((line) => line.includes("sous:"));
  assert.ok(
    lines.some((line) => /member/i.test(line) && /command/i.test(line) && /limit/i.test(line)),
    `no help line says the sous: line limits a member's commands:\n${help.stdout}`,
  );
});
