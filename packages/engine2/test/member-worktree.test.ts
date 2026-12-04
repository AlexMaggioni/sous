// The member option `place: worktree`: the member works in a worktree of its own, branched from the
// run's folder at the member's first turn. Its turns and its routes' commands run there, and sous2
// discard deletes it with the run.

import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseWorkflow } from "../src/workflow.js";
import { alive, handoff, recordOf, start, world, type FakeLine } from "./helpers/world.js";

/** The turns of one member, by the system text of its session. */
const turnsOf = (lines: FakeLine[], member: string) => lines.filter((line) => line.system?.startsWith(`You are ${member},`));

test("a member with place: worktree works in a worktree of its own, branched from the run's folder at its first turn", async (t) => {
  const w = world(t);
  const seen = join(w.dir, "seen.txt");
  const branchFile = join(w.dir, "branch.txt");
  const workflow = [
    "---",
    "start: lead",
    "team:",
    "  lead:",
    "    to: [writer, done]",
    "  writer:",
    "    place: worktree",
    "    to:",
    `      lead: { run: ${JSON.stringify(`git rev-parse --abbrev-ref HEAD > ${JSON.stringify(branchFile)}`)} }`,
    "---",
    "Port the parser.",
    "",
  ].join("\n");
  assert.deepEqual(parseWorkflow(workflow, "port.md").problems, [], "place is a member option");
  w.workflow("port", workflow);
  w.rules([
    { system: "You are lead,", match: "^Port the parser\\.$", files: { "plan.txt": "Port it in two steps.\n" }, run: "git add plan.txt && git commit --quiet -m 'Plan the port'", calls: [handoff("Write the parser.", "writer")], answer: "Done." },
    {
      system: "You are writer,",
      match: "^Write the parser\\.$",
      files: { "parser.txt": "the new parser\n" },
      run: `if test -f plan.txt; then echo present > ${JSON.stringify(seen)}; else echo absent > ${JSON.stringify(seen)}; fi; git add parser.txt && git commit --quiet -m 'Write the parser'`,
      calls: [handoff("Wrote the parser.")],
      answer: "Done.",
    },
    { system: "You are lead,", match: "^Wrote the parser\\.", calls: [handoff("Add tests.", "writer")], answer: "Done." },
    { system: "You are writer,", match: "^Add tests\\.$", calls: [handoff("Added tests.")], answer: "Done." },
    { system: "You are lead,", match: "^Added tests\\.", calls: [handoff("Ported.", "done")], answer: "Done." },
  ]);

  const id = await start(w, "port");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported.");

  const record = recordOf(w, id);
  const branch = `sous2/${id}-writer`;
  const lead = turnsOf(w.turns(), "lead");
  const writer = turnsOf(w.turns(), "writer");
  assert.equal(lead.length, 3);
  assert.equal(writer.length, 2);
  for (const turn of lead) assert.equal(realpathSync(turn.cwd!), realpathSync(record.folder), "the lead works in the run's folder");
  const own = realpathSync(writer[0]!.cwd!);
  assert.notEqual(own, realpathSync(record.folder), "the writer works in a folder of its own");
  assert.equal(realpathSync(writer[1]!.cwd!), own, "the writer's later turns stay in its worktree");
  assert.equal(w.git(own, "rev-parse", "--abbrev-ref", "HEAD"), branch, "the writer's folder is a worktree on a branch of its own");
  assert.equal(readFileSync(seen, "utf8").trim(), "present", "the writer's worktree branched from the run's folder after the lead's commit");
  assert.equal(readFileSync(branchFile, "utf8").trim(), branch, "the writer's route command runs in the writer's worktree");
  assert.equal(w.git(record.folder, "log", "-1", "--format=%s"), "Plan the port", "the writer's commit stays on its own branch");
  assert.equal(w.git(own, "log", "-1", "--format=%s"), "Write the parser");
  assert.ok(!existsSync(join(record.folder, "parser.txt")));

  const shown = await w.sous2("status", id);
  assert.ok(shown.stdout.includes(`writer works in ${writer[0]!.cwd!} (branch ${branch})`), shown.stdout);

  await w.until("the worker to end", () => !alive(recordOf(w, id).pid!));
  const discarded = await w.sous2("discard", id);
  assert.equal(discarded.code, 0, discarded.stdout + discarded.stderr);
  assert.ok(!existsSync(own), "the discard deleted the writer's worktree");
  assert.equal(w.git(w.projectDir, "branch", "--list", branch), "", "and its branch");
});
