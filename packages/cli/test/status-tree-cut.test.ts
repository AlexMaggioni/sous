// The tree cuts what a run says. Section 16 of docs/features/dynamic-workflows/DESIGN.md says "only
// what the run says is cut to 70 characters". The cut ends with three dots inside the 70. The id,
// the status, the name and the settings before it stay whole. --tree --json gives what the run
// says whole.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

const task = "Move every table of the billing database to Postgres 17, then compare each row count with the old one.";
const prompt = "Copy the invoices table first, since the other tables point at it, and keep the old copy until the counts match.";

/** What a line shows of a text longer than 70 characters: its first 67, then three dots. */
const cut = (text: string) => `${text.slice(0, 67)}...`;

test("sous status --tree cuts what each run says to 70 characters, and --json keeps it whole", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Move every table ", calls: [startCall({ name: "migrator", prompt })], answer: "Started a migrator." },
    { system: "You are migrator,", hold: "never-made", answer: "Copying." },
  ]);
  const id = await start(w, task);
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  assert.deepEqual([task.length > 70, prompt.length > 70, cut(task).length, cut(prompt).length], [true, true, 70, 70]);

  const tree = await w.sous("status", "--tree", id);
  assert.equal(tree.code, 0, tree.stdout + tree.stderr);
  assert.equal(tree.stdout, [`${id}  running      (claude, worktree): ${cut(task)}`, `  ${helper.id}  running      migrator (claude): ${cut(prompt)}`, ""].join("\n"));

  const json = await w.sous("status", "--tree", id, "--json");
  assert.equal(json.code, 0, json.stdout + json.stderr);
  assert.deepEqual((JSON.parse(json.stdout) as Array<{ says: string }>).map((one) => one.says), [task, prompt], "--json says is uncut");
});
