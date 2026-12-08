// The `sous:` line of a workflow: sous check names a bad value or an unknown word, at the top and
// on a member, passes the valid forms, sous run refuses a bad line, and a run's record keeps the
// lines as the file gives them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWorkflow } from "../src/workflow.js";
import { handoff, recordOf, runToEnd, world } from "./helpers/world.js";

const COMMANDS = "The commands are run, wait, status, log, tell, approve, join, stop, resume, discard, check, catalog, serve, schedule, service, skill, help and version.";
const TAKES = "takes false or a list of sous commands.";

/** A workflow of one member, triager, with `top` as its top line and `member` as the member's, each left out when undefined. */
function file(top: string | undefined, member: string | undefined): string {
  return [
    "---",
    ...(top === undefined ? [] : [`sous: ${top}`]),
    "team:",
    "  triager:",
    ...(member === undefined ? [] : [`    sous: ${member}`]),
    "    to: [done]",
    "---",
    "Triage the issues.",
    "",
  ].join("\n");
}

/** The empty value is YAML's null: a key with no value is a problem, not "any command". */
const BAD_VALUES = ["true", "everything", "3", "[run, 4]", ""];

test("sous check names each bad value of the top line", async (t) => {
  const w = world(t);
  for (const [index, value] of BAD_VALUES.entries()) {
    w.workflow(`top-${index}`, file(value, undefined));
    const checked = await w.sous("check", `top-${index}`);
    const said = checked.stdout + checked.stderr;
    assert.equal(checked.code, 1, `sous: ${value}\n${said}`);
    assert.ok(said.includes(`- sous: ${TAKES}`), `sous: ${value}\n${said}`);
  }
});

test("sous check names each bad value of a member's line, with the member", async (t) => {
  const w = world(t);
  for (const [index, value] of BAD_VALUES.entries()) {
    w.workflow(`member-${index}`, file(undefined, value));
    const checked = await w.sous("check", `member-${index}`);
    const said = checked.stdout + checked.stderr;
    assert.equal(checked.code, 1, `sous: ${value}\n${said}`);
    assert.ok(said.includes(`- sous: in member triager ${TAKES}`), `sous: ${value}\n${said}`);
  }
});

test("sous check names an unknown word on the top line and on a member, with the commands", async (t) => {
  const w = world(t);
  w.workflow("top", file("[run, discrd]", undefined));
  const top = await w.sous("check", "top");
  assert.equal(top.code, 1, top.stdout + top.stderr);
  assert.ok((top.stdout + top.stderr).includes(`- sous: names discrd, which is not a sous command. ${COMMANDS}`), top.stdout + top.stderr);

  w.workflow("member", file(undefined, "[status, discrd]"));
  const member = await w.sous("check", "member");
  assert.equal(member.code, 1, member.stdout + member.stderr);
  assert.ok((member.stdout + member.stderr).includes(`- sous: in member triager names discrd, which is not a sous command. ${COMMANDS}`), member.stdout + member.stderr);
});

test("sous check passes each valid form, at the top and on a member", async (t) => {
  const w = world(t);
  const forms = [undefined, "false", "[]", "[run, status]", "[help, version]", "[schedule, service]"];
  for (const [index, value] of forms.entries()) {
    for (const [where, text] of [
      ["top", file(value, undefined)],
      ["member", file(undefined, value)],
    ] as const) {
      w.workflow(`${where}-${index}`, text);
      const checked = await w.sous("check", `${where}-${index}`);
      assert.equal(checked.code, 0, `${where} sous: ${value}\n${checked.stdout}${checked.stderr}`);
    }
  }
});

test("sous run of a workflow with a bad line exits 1 and names the problem", async (t) => {
  const w = world(t);
  w.workflow("bad", file("[run, discrd]", "true"));
  const ran = await w.sous("run", "bad");
  const said = ran.stdout + ran.stderr;
  assert.equal(ran.code, 1, said);
  assert.ok(said.includes(`sous: names discrd, which is not a sous command. ${COMMANDS}`), said);
  assert.ok(said.includes(`sous: in member triager ${TAKES}`), said);
  assert.deepEqual(w.turns(), [], "no member took a turn");
});

test("a run's record keeps the top line and the member's line", async (t) => {
  const w = world(t, [{ calls: [handoff("Finished.", "done")], answer: "Done." }]);
  const text = ["---", "sous: false", "start: triager", "team:", "  triager:", "    sous: [run, status]", "    to: [writer, done]", "  writer:", "    to: [done]", "---", "Triage the issues.", ""].join("\n");
  w.workflow("lines", text);
  const { id } = await runToEnd(w, "lines");
  const { team } = recordOf(w, id);
  assert.deepEqual(team, parseWorkflow(text, "lines.md").workflow?.team, "the record holds the team as parsed");
  assert.equal(team.sous, false);
  assert.deepEqual(team.members.triager?.sous, ["run", "status"]);
  assert.equal(team.members.writer?.sous, undefined, "a member with no line has none of its own");
});
