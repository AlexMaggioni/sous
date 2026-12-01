// A Claude Code step with a kept-out list runs with the program's sandbox on: the SDK's sandbox
// option, which reaches the program as --settings, keeps the shell from writing the list, and an
// Edit deny rule for each path keeps Write, Edit and NotebookEdit out. The fake cannot run a real
// sandbox, so these tests read the options the adapter built from the fake's log.

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createHarness } from "../src/index.js";
import type { HarnessFailure, Step } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";

const ROOT = caseRoot("claude-sandbox");

interface Line {
  argv?: string[];
  disallowedTools?: string[];
  pid?: number;
}

const FOLDERS = ["runs", "records", "inbox", "slots", "queue", "logs", "workflows", "approved", "trash", "items", "triggers"];
const FILES = ["*.json", "*.jsonl", "*.env", "*.pid", ".write-check-*"];

/** A kept-out list as the engine gives it for a SOUS_HOME at home. */
function keptOut(home: string): NonNullable<Step["sandbox"]> {
  return {
    denyWrite: [...FOLDERS.map((name) => join(home, name)), ...FILES.map((name) => join(home, name))],
    allowWrite: [join(home, "worktrees", "w"), join(home, "requests"), join(home, "repo", ".git")],
  };
}

/** Each program the fake started: the --settings it got, read as JSON, its deny list and its pid. */
function programs(c: { lines(): object[] }) {
  return (c.lines() as Line[])
    .filter((line) => line.argv !== undefined)
    .map((line) => {
      const argv = line.argv!;
      const at = argv.indexOf("--settings");
      const settings = at === -1 ? undefined : (JSON.parse(argv[at + 1]!) as { sandbox?: unknown });
      return { settings, disallowedTools: line.disallowedTools, pid: line.pid };
    });
}

test("a step with a kept-out list gets the sandbox with the list in denyWrite, allowWrite / and no unsandboxed retry", async () => {
  const c = fakeCase(ROOT, "claude", [{ match: "^Look", answer: "Looked." }]);
  const home = join(c.dir, "sous-home");
  const sandbox = keptOut(home);
  await createHarness("claude", c.options).run(c.step({ prompt: "Look around.", sandbox }));
  const [program] = programs(c);
  assert.deepEqual(program?.settings, {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      filesystem: { denyWrite: sandbox.denyWrite, allowWrite: ["/"] },
      network: { allowedDomains: ["*"] },
    },
  });
});

test("each kept-out path gets an Edit deny rule after the step's own deny entries, and none names the home folder", async () => {
  const c = fakeCase(ROOT, "claude", [{ match: "^Look", answer: "Looked." }]);
  const home = join(c.dir, "sous-home");
  await createHarness("claude", c.options).run(c.step({ prompt: "Look around.", sandbox: keptOut(home), tools: { deny: ["WebFetch"] } }));
  const [program] = programs(c);
  // An absolute path in a rule takes a second slash: Edit(//abs/path). A path with no pattern may
  // name a file or a folder, so it gets a rule for itself and one for what is under it.
  const rules = [...FOLDERS.flatMap((name) => [`Edit(/${home}/${name})`, `Edit(/${home}/${name}/**)`]), ...FILES.map((name) => `Edit(/${home}/${name})`)];
  assert.deepEqual(program?.disallowedTools, ["WebFetch", "AskUserQuestion", ...rules]);
  for (const rule of [`Edit(/${home})`, `Edit(/${home}/**)`, `Edit(/${home}/*)`]) assert.ok(!program?.disallowedTools?.includes(rule), rule);
});

test("a kept-out entry that holds a path the step must write fails the turn before the program starts, naming both", async () => {
  const c = fakeCase(ROOT, "claude", [{ match: "^Look", answer: "Looked." }]);
  const home = join(c.dir, "sous-home");
  const own = join(home, "worktrees", "w");
  // The entry is the path itself, a folder above it, or a pattern that matches a folder above it.
  for (const entry of [own, home, join(home, "*")]) {
    const sandbox = { denyWrite: [join(home, "runs"), entry], allowWrite: [own, join(home, "requests")] };
    await assert.rejects(createHarness("claude", c.options).run(c.step({ prompt: "Look around.", sandbox })), (error: HarnessFailure) => {
      assert.deepEqual(error.failure, { kind: "failed", retry: false });
      assert.equal(error.message, `The kept-out entry ${entry} covers ${own}, which the step must write, so the step does not run.`);
      return true;
    });
  }
  assert.deepEqual(c.lines(), [], "no program started");
});

test("a step without a kept-out list gets no sandbox and no Edit rule, as today", async () => {
  const c = fakeCase(ROOT, "claude", [{ match: "^Look", answer: "Looked." }]);
  const result = await createHarness("claude", c.options).run(c.step({ prompt: "Look around.", tools: { deny: ["WebFetch"] } }));
  const [program] = programs(c);
  assert.equal(program?.settings, undefined);
  assert.deepEqual(program?.disallowedTools, ["WebFetch", "AskUserQuestion"]);
  assert.equal(result.notes, undefined);
});

test("a turn with another kept-out list does not run in a kept program, and one with the same list does", async () => {
  const c = fakeCase(ROOT, "claude", [{ answer: "Done." }]);
  const harness = createHarness("claude", c.options);
  const one = keptOut(join(c.dir, "home-one"));
  const two = keptOut(join(c.dir, "home-two"));
  try {
    const first = await harness.run(c.step({ prompt: "First.", sandbox: one, hold: true }));
    await harness.run(c.step({ prompt: "Second.", sandbox: two, resume: first.sessionId, hold: true }));
    await harness.run(c.step({ prompt: "Third.", sandbox: two, resume: first.sessionId, hold: true }));
    const pids = (c.lines() as Line[]).map((line) => line.pid);
    assert.equal(pids.length, 3);
    assert.notEqual(pids[1], pids[0], `the second turn started a program of its own: ${pids.join(", ")}`);
    assert.equal(pids[2], pids[1], `the third turn ran in the second's program: ${pids.join(", ")}`);
    const started = programs(c);
    const denied = (index: number) => (started[index]?.settings?.sandbox as { filesystem?: { denyWrite?: string[] } } | undefined)?.filesystem?.denyWrite;
    assert.deepEqual(denied(0), one.denyWrite);
    assert.deepEqual(denied(1), two.denyWrite);
  } finally {
    await harness.release();
  }
});
