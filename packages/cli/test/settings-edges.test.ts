// The edges of stages 2 and 3 of docs/features/dynamic-workflows/DESIGN.md that review round 1
// found. An empty list of models is one sous cannot read, so it skips the model check. The form
// with no member sets the one member even when that member is named model, effort or harness. `why`
// is one line. The refusal of a `set` that is not a list shows one that is. The page's start, which
// has no --place, refuses a worktree outside git in its own words. A `harness` line on a member
// with an agent file starts nothing, from sous run or from start. The last harness a call sets is
// the one its model is checked against.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Usage } from "../src/errors.js";
import { readSettings, type Offers } from "../src/settings.js";
import type { ResolvedAgent } from "../src/store.js";
import { DONE, type Team } from "../src/workflow.js";
import { firstStarts, handoff, repliesOf, start, startCall, startedNothing, workflowText, world } from "./helpers/world.js";

const OFFERS: Offers = { claude: { models: ["default", "sonnet", "opus", "haiku"] }, codex: { models: ["gpt-6", "gpt-6-luna"] } };

/** A team of one plain Claude Code member with the name given. */
const one = (name: string) => ({
  team: { start: name, members: { [name]: { fresh: false, to: { [DONE]: {} }, next: DONE } } } as Team,
  agents: { [name]: { program: "claude" } } as Record<string, ResolvedAgent>,
});

/** The text of the Usage readSettings throws. */
function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Usage, `a Usage, not ${String(error)}`);
    return error.message;
  }
  return "nothing was refused";
}

test("an empty list of models skips the model check, as a list sous cannot read does", () => {
  const { team, agents } = one("builder");
  assert.deepEqual(readSettings(["model=opus-next"], team, agents, { by: "start", offers: { claude: { models: [] } } }), [{ member: "builder", key: "model", value: "opus-next" }]);
});

test("the form with no member sets the one member, even when it is named model, effort or harness", () => {
  for (const name of ["model", "effort", "harness"]) {
    const { team, agents } = one(name);
    assert.deepEqual(
      readSettings(["harness=codex", "model=gpt-6", "effort=low"], team, agents, { by: "run", offers: OFFERS }),
      [
        { member: name, key: "harness", value: "codex" },
        { member: name, key: "model", value: "gpt-6" },
        { member: name, key: "effort", value: "low" },
      ],
      name,
    );
  }
});

test("a model is checked against the last harness the call sets", () => {
  const { team, agents } = one("builder");
  assert.deepEqual(
    readSettings(["harness=codex", "harness=claude", "model=opus"], team, agents, { by: "start", offers: OFFERS }).map((setting) => setting.value),
    ["codex", "claude", "opus"],
  );
  assert.equal(refusal(() => readSettings(["harness=claude", "harness=codex", "model=opus"], team, agents, { by: "start", offers: OFFERS })), "set model=opus: Codex has no model opus. It lists: gpt-6, gpt-6-luna.");
});

test("a why of more than one line is refused, and starts nothing", async (t) => {
  const w = world(t);
  w.rules([
    { system: "You are agent,", match: "^Look twice\\.$", calls: [startCall({ name: "scout", prompt: "Look around.", why: "Two views.\nSecond line." }), handoff("Nothing started.")], answer: "Done." },
  ]);
  const id = await start(w, "Look twice.");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [[true, "`why` takes one line of text."]]);
  await startedNothing(w, id);
});

test("a set that is not a list is refused with one that is", async (t) => {
  const w = world(t);
  w.rules([{ system: "You are agent,", match: "^Ask\\.$", calls: [startCall({ name: "scout", prompt: "Look around.", set: "model=opus" }), handoff("Nothing started.")], answer: "Done." }]);
  const id = await start(w, "Ask.");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [[true, '`set` takes a list of settings, each as [<member>.]<key>=<value>, such as ["model=opus"].']]);
  await startedNothing(w, id);
});

test("the page's start of a worktree in a folder outside git is refused without naming --place", async (t) => {
  const w = world(t);
  const notes = mkdtempSync(join(w.dir, "notes-"));
  const url = await w.serve([], notes);
  const response = await fetch(new URL("/runs", url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ project: notes, size: "session", prompt: "Write the notes.", place: "worktree" }),
  });
  const json = (await response.json()) as { code: number; err: string };
  assert.deepEqual([response.status, json.code, json.err], [400, 2, `sous: A run in a worktree needs a git repository with a commit, and ${notes} is in none. Start it in the folder.`]);
});

test("a harness line on a member with an agent file starts nothing, from sous run or from start", async (t) => {
  const w = world(t);
  w.agent("implementer", "You write code that passes the tests.\n");
  w.workflow("port", workflowText(["start: implementer", "team:", "  implementer:", "    harness: codex", "    to: [done]"], "Port the parser."));
  const file = join(w.projectDir, ".sous", "workflows", "port.md");
  const agentFile = join(w.projectDir, ".claude", "agents", "implementer.md");
  const problem = `\`harness\` of implementer: implementer is the agent file ${agentFile}, which runs on Claude Code. Only a member with no agent file takes a harness.`;

  const ran = await w.sous("run", "port");
  assert.deepEqual([ran.code, ran.stdout, ran.stderr], [1, "", `sous: ${file}:\n- ${problem}\n`]);

  w.rules([{ system: "You are agent,", match: "^Port it\\.$", calls: [startCall({ name: "port" }), handoff("Nothing started.")], answer: "Done." }]);
  const id = await start(w, "Port it.");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [[true, `The helper port did not start: ${file}: ${problem}`]]);
  await startedNothing(w, id);
});
