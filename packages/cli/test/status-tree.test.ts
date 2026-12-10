// sous status --tree <run> [--json], section 5.8 of docs/features/dynamic-workflows/DESIGN.md (open
// point 4). It prints the run and its helpers at every depth, one line each: the list line of sous
// status, with each run's harness, model and effort, or its workflow and number of members, the
// worktree mark, and whom a helper's question went to. No thread. --json gives the same runs as
// objects. sous status <run> stays as it was.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, helpersBy, recordOf, runOf, start, startCall, workflowText, world } from "./helpers/world.js";

test("sous status --tree prints a tree three deep, one line per run, with each run's settings, its worktree and its question, and --json the same runs", async (t) => {
  const w = world(t, [
    {
      system: "You are agent,",
      match: "^Build the cache\\.$",
      calls: [
        startCall({ name: "p-opus", prompt: "Write a proposal.", set: ["model=opus", "effort=high"], place: "worktree", why: "A second opinion on the design." }),
        startCall({ name: "fix-loop" }),
      ],
      answer: "Started two.",
    },
    { system: "You are p-opus,", hold: "never-made", answer: "Writing." },
    { system: "You are fixer,", match: "^Fix the flaky test\\.$", calls: [startCall({ name: "deep", prompt: "Read the logs.", set: ["harness=codex", "model=gpt-fake"] })], answer: "Started deep." },
    { system: "You are fixer,", match: "^Which log file\\?$", calls: [], answer: "Thinking it over." },
    { system: "You are deep,", match: "^Read the logs\\.$", calls: [handoff("Which log file?", "person")], answer: "Asked." },
  ]);
  w.workflow("fix-loop", workflowText(["start: fixer", "team:", "  fixer:", "    to: [checker]", "  checker:", "    to: [done]"], "Fix the flaky test."));
  const id = await start(w, "Build the cache.");
  const { "p-opus": opus, "fix-loop": loop } = await helpersBy(w, id, 2);
  await w.until("fix-loop to start deep", () => (recordOf(w, loop).helpers ?? []).length === 1);
  const deep = recordOf(w, loop).helpers![0]!.id;
  await w.until("p-opus to read its task", () => readMessages(runOf(w, opus))[0]?.read === true);
  await w.until("deep's question to reach fixer, and fixer to wait for deep", () => {
    const asked = readMessages(runOf(w, loop)).some((m) => m.from === "deep" && m.text === "Which log file?" && m.read);
    return asked && recordOf(w, deep).status === "waiting" && readMembers(runOf(w, loop)).fixer?.waits === true;
  });
  const opusRecord = recordOf(w, opus);
  assert.equal(opusRecord.branch, `sous/${opus}`);
  // sous run starts the top run in a worktree of its own, since the world's project has a commit.
  // fix-loop and deep share it, as helpers share their starter's folder.
  const top = recordOf(w, id);
  assert.equal(top.place, "worktree");

  const tree = await w.sous("status", "--tree", id);
  assert.equal(tree.code, 0, tree.stdout + tree.stderr);
  assert.equal(
    tree.stdout,
    [
      `${id}  running      (claude, worktree): Build the cache.`,
      `  ${opus}  running      p-opus (claude opus high, worktree): Write a proposal.`,
      `  ${loop}  running      fix-loop (workflow fix-loop, 2 members): Fix the flaky test.`,
      `    ${deep}  waiting      deep (codex gpt-fake) asks fixer: Which log file?`,
      "",
    ].join("\n"),
    "one line per run and no thread",
  );

  const below = await w.sous("status", "--tree", loop);
  assert.equal(below.code, 0, below.stdout + below.stderr);
  assert.equal(below.stdout, [`${loop}  running      fix-loop (workflow fix-loop, 2 members): Fix the flaky test.`, `  ${deep}  waiting      deep (codex gpt-fake) asks fixer: Which log file?`, ""].join("\n"), "a helper's own tree starts at the helper");

  const json = await w.sous("status", "--tree", id, "--json");
  assert.equal(json.code, 0, json.stdout + json.stderr);
  const loopRecord = recordOf(w, loop);
  const deepRecord = recordOf(w, deep);
  assert.deepEqual(JSON.parse(json.stdout), [
    { id, depth: 0, status: "running", kind: "session", members: [{ name: "agent", harness: "claude" }], place: "worktree", branch: top.branch, folder: top.folder, says: "Build the cache." },
    {
      id: opus,
      name: "p-opus",
      starter: { run: id, member: "agent" },
      depth: 1,
      status: "running",
      kind: "session",
      members: [{ name: "p-opus", harness: "claude", model: "opus", effort: "high" }],
      place: "worktree",
      branch: opusRecord.branch,
      folder: opusRecord.folder,
      why: "A second opinion on the design.",
      says: "Write a proposal.",
    },
    {
      id: loop,
      name: "fix-loop",
      starter: { run: id, member: "agent" },
      depth: 1,
      status: "running",
      kind: "workflow",
      members: [
        { name: "fixer", harness: "claude" },
        { name: "checker", harness: "claude" },
      ],
      place: "folder",
      folder: loopRecord.folder,
      says: "Fix the flaky test.",
    },
    {
      id: deep,
      name: "deep",
      starter: { run: loop, member: "fixer" },
      depth: 2,
      status: "waiting",
      kind: "session",
      members: [{ name: "deep", harness: "codex", model: "gpt-fake" }],
      place: "folder",
      folder: deepRecord.folder,
      asks: "Which log file?",
      says: "Which log file?",
    },
  ]);

  // sous status <run> stays: the run, its thread, and its helpers one level deep.
  const one = await w.sous("status", id);
  assert.equal(one.code, 0, one.stdout + one.stderr);
  assert.match(one.stdout, new RegExp(`helpers:\\n  p-opus  ${opus}  running\\n  fix-loop  ${loop}  running\\n`));
  assert.match(one.stdout, /\n#1 person -> agent: Build the cache\.\n/);
  assert.doesNotMatch(one.stdout, new RegExp(deep), "deep is two levels down");
});

test("sous status --tree takes one run id", async (t) => {
  const w = world(t);
  const none = await w.sous("status", "--tree");
  assert.equal(none.code, 2, none.stdout + none.stderr);
  assert.equal(none.stderr.trim(), "sous: sous status --tree takes one run id.");
  const missing = await w.sous("status", "--tree", "20261208-100000-aaaa");
  assert.equal(missing.code, 2, missing.stdout + missing.stderr);
  assert.equal(missing.stderr.trim(), "sous: There is no run 20261208-100000-aaaa. sous status lists the runs.");
});
