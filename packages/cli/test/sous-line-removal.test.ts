// Where the marker goes away. A run that a member starts with `sous run` gets a worker without
// SOUS_MEMBER, so its members keep their own workflow's lines and its route commands run as the
// person's. A route command never has SOUS_MEMBER. sous serve forgets the marker it was started
// with, so the git hooks of a run that its round fires never see it.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { runCommand } from "../src/command.js";
import { homePaths } from "../src/home.js";
import { listRuns, readThread } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, world, type World } from "./helpers/world.js";

/** The notes from sous itself in the run's thread. */
const notes = (w: World, id: string): string[] => readThread(runOf(w, id)).flatMap((item) => ("note" in item ? [item.note] : []));

/** The notes that say a member called a command its line leaves out. */
const refusals = (w: World, id: string): string[] => notes(w, id).filter((note) => note.includes("which its sous: line does not allow"));

test("a run a limited member starts with sous run has no SOUS_MEMBER in its route command, and its own member calls sous freely", async (t) => {
  const w = world(t);
  const started = join(w.dir, "started.txt");
  const startErr = join(w.dir, "started.err");
  const seen = join(w.dir, "route-env.txt");
  const statusOut = join(w.dir, "status.out");
  const statusErr = join(w.dir, "status.err");
  const statusCode = join(w.dir, "status.code");
  const route = join(w.dir, "route.sh");
  writeFileSync(route, `printf '%s %s\\n' "\${SOUS_MEMBER-unset}" "\${SOUS_RUN_ID-unset}" > ${JSON.stringify(seen)}\n`);

  w.rules([
    { match: "Scout the issues", run: `sous run second > ${JSON.stringify(started)} 2> ${JSON.stringify(startErr)}`, calls: [handoff("Started the second run.", "done")], answer: "Done." },
    { match: "Do the second task", run: `sous status > ${JSON.stringify(statusOut)} 2> ${JSON.stringify(statusErr)}; echo $? > ${JSON.stringify(statusCode)}`, calls: [handoff("Finished.", "done")], answer: "Done." },
  ]);
  w.workflow("scout", ["---", "start: scout", "team:", "  scout:", "    sous: [run]", "    to: [done]", "---", "Scout the issues.", ""].join("\n"));
  // The second workflow is a saved one, so the scout finds it from whatever folder it works in.
  const saved = homePaths(w.home).workflows;
  mkdirSync(saved, { recursive: true });
  writeFileSync(join(saved, "second.md"), ["---", "start: worker", "team:", "  worker:", "    to:", "      done:", `        run: bash ${route}`, "---", "Do the second task.", ""].join("\n"));

  const scout = await runToEnd(w, "scout");
  assert.equal(scout.status, "done");
  assert.equal(readFileSync(startErr, "utf8"), "", "the scout may call sous run");
  const second = readFileSync(started, "utf8").trim();
  assert.notEqual(second, "");
  assert.notEqual(second, scout.id);

  const waited = await w.sousWith({ timeoutMs: 45_000 }, "wait", second, "--timeout", "30");
  assert.equal(waited.code, 0, waited.stdout + waited.stderr);
  assert.equal(recordOf(w, second).status, "done");

  assert.equal(readFileSync(seen, "utf8"), `unset ${second}\n`, "the route command has no SOUS_MEMBER and the second run's id");
  assert.equal(readFileSync(statusCode, "utf8").trim(), "0", readFileSync(statusErr, "utf8"));
  assert.equal(readFileSync(statusErr, "utf8"), "");
  assert.match(readFileSync(statusOut, "utf8"), new RegExp(second));
  assert.deepEqual(refusals(w, scout.id), []);
  assert.deepEqual(refusals(w, second), []);
});

test("a run a limited member starts with sous run keeps its own sous: line, not the starter's", async (t) => {
  const w = world(t);
  const started = join(w.dir, "started.txt");
  const outs = (name: string) => [join(w.dir, `${name}.out`), join(w.dir, `${name}.err`), join(w.dir, `${name}.code`)] as const;
  const call = (name: string, command: string) => {
    const [out, err, code] = outs(name);
    return `${command} > ${JSON.stringify(out)} 2> ${JSON.stringify(err)}; echo $? > ${JSON.stringify(code)}`;
  };
  const read = (name: string) => outs(name).map((path) => readFileSync(path, "utf8"));

  w.rules([
    { match: "Scout the issues", run: `sous run second > ${JSON.stringify(started)}`, calls: [handoff("Started the second run.", "done")], answer: "Done." },
    { match: "Do the second task", run: `${call("status", "sous status")}; ${call("discard", "sous discard nothing")}`, calls: [handoff("Finished.", "done")], answer: "Done." },
  ]);
  w.workflow("scout", ["---", "start: scout", "team:", "  scout:", "    sous: [run]", "    to: [done]", "---", "Scout the issues.", ""].join("\n"));
  const saved = homePaths(w.home).workflows;
  mkdirSync(saved, { recursive: true });
  writeFileSync(join(saved, "second.md"), ["---", "start: worker", "team:", "  worker:", "    sous: [status]", "    to: [done]", "---", "Do the second task.", ""].join("\n"));

  const scout = await runToEnd(w, "scout");
  assert.equal(scout.status, "done");
  const second = readFileSync(started, "utf8").trim();
  assert.notEqual(second, "");
  const waited = await w.sousWith({ timeoutMs: 45_000 }, "wait", second, "--timeout", "30");
  assert.equal(waited.code, 0, waited.stdout + waited.stderr);

  assert.deepEqual(recordOf(w, second).team.members.worker?.sous, ["status"], "the record keeps the second workflow's line");
  const [statusOut, statusErr, statusCode] = read("status");
  assert.equal(statusCode.trim(), "0", `its own line lets the worker call sous status, which the scout's would refuse: ${statusErr}`);
  assert.match(statusOut, new RegExp(second));
  const [, discardErr, discardCode] = read("discard");
  assert.equal(discardCode.trim(), "2");
  assert.match(discardErr, /The member worker may call sous status\. sous discard is not one of them\./);
  assert.equal(refusals(w, second).length, 1, "the refusal is a note in the second run's thread");
  assert.match(refusals(w, second)[0]!, /^The member worker called sous discard/);
  assert.deepEqual(refusals(w, scout.id), []);
});

test("a route command of a member with sous: false calls sous and is not limited, while the member's own turn is", async (t) => {
  const w = world(t);
  const turn = [join(w.dir, "turn.err"), join(w.dir, "turn.code")] as const;
  const route = [join(w.dir, "route.out"), join(w.dir, "route.err"), join(w.dir, "route.code")] as const;
  const script = join(w.dir, "route.sh");
  writeFileSync(script, `sous status "$SOUS_RUN_ID" > ${JSON.stringify(route[0])} 2> ${JSON.stringify(route[1])}; echo $? > ${JSON.stringify(route[2])}\n`);
  w.rules([{ match: "Triage the issues", run: `sous status "$SOUS_RUN_ID" > /dev/null 2> ${JSON.stringify(turn[0])}; echo $? > ${JSON.stringify(turn[1])}`, calls: [handoff("Finished.", "done")], answer: "Done." }]);
  w.workflow("closed", ["---", "team:", "  quiet:", "    sous: false", "    to:", "      done:", `        run: bash ${script}`, "---", "Triage the issues.", ""].join("\n"));

  const { id, status } = await runToEnd(w, "closed");
  assert.equal(status, "done");
  assert.equal(readFileSync(turn[1], "utf8").trim(), "2", "the member's own turn is refused, so the line holds in this run");
  assert.match(readFileSync(turn[0], "utf8"), /The member quiet may not call sous/);
  assert.equal(readFileSync(route[2], "utf8").trim(), "0", readFileSync(route[1], "utf8"));
  assert.equal(readFileSync(route[1], "utf8"), "");
  assert.match(readFileSync(route[0], "utf8"), new RegExp(id));
  assert.equal(refusals(w, id).length, 1, "only the turn's call left a note");
});

test("runCommand gives its command no SOUS_MEMBER, even when its own process has one", async (t) => {
  const before = process.env.SOUS_MEMBER;
  t.after(() => {
    if (before === undefined) delete process.env.SOUS_MEMBER;
    else process.env.SOUS_MEMBER = before;
  });
  process.env.SOUS_MEMBER = "scout";
  const cwd = mkdtempSync(join(tmpdir(), "sous-line-removal-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const result = await runCommand('printf "%s %s" "${SOUS_MEMBER-unset}" "${SOUS_RUN_ID-unset}"', { cwd, stdin: "", inputs: {}, runId: "r-2" });
  assert.equal(result.code, 0, result.output);
  assert.equal(result.output, "unset r-2");
});

test("a schedule that fires in a sous serve started with SOUS_MEMBER and SOUS_RUN_ID runs its git hooks without them, and the page and its JSON still serve", async (t) => {
  const w = world(t, [{ calls: [handoff("Finished.", "done")], answer: "Done." }]);
  w.workflow("open", ["---", "team:", "  triager:", "    to: [done]", "---", "Triage the issues.", ""].join("\n"));
  const { id, status } = await runToEnd(w, "open");
  assert.equal(status, "done");

  // The hook goes in after the first run, so only the fired run's worktree writes to the file.
  const seen = join(w.dir, "hook-env.txt");
  const hook = join(w.projectDir, ".git", "hooks", "post-checkout");
  writeFileSync(hook, `#!/bin/sh\nprintf '%s\\n' "\${SOUS_MEMBER-unset}" >> ${JSON.stringify(seen)}\n`);
  chmodSync(hook, 0o755);
  // The default place, a worktree, so git runs the post-checkout hook in serve's own environment.
  w.workflow("watch", ["---", "on:", '  schedule: "* * * * *"', "team:", "  watcher:", "    to: [done]", "---", "Watch the issues.", ""].join("\n"));
  const on = await w.sous("schedule", "on", "watch");
  assert.equal(on.code, 0, on.stdout + on.stderr);
  // sous schedule on handles the current minute, so moving it back an hour makes the first round fire.
  const state = JSON.parse(readFileSync(join(w.home, "schedule-state.json"), "utf8")) as { schedules: Array<{ workflow: string; handled: string }> };
  const entry = state.schedules.find((e) => e.workflow === "watch");
  assert.ok(entry, JSON.stringify(state));
  entry.handled = new Date(Date.parse(entry.handled) - 3_600_000).toISOString();
  writeFileSync(join(w.home, "schedule-state.json"), JSON.stringify(state, null, 2));

  Object.assign(w.env, { SOUS_MEMBER: "triager", SOUS_RUN_ID: id });
  const url = await w.serve();
  const fired = async () => {
    const deadline = Date.now() + 30_000;
    for (;;) {
      const marked = listRuns(homePaths(w.home)).filter((run) => recordOf(w, run).schedule !== undefined);
      // The shell makes the file an instant before printf writes the line, so wait for its newline.
      if (marked.length && existsSync(seen) && readFileSync(seen, "utf8").endsWith("\n")) return marked;
      if (Date.now() > deadline) assert.fail(`no fired run and its hook's line in 30 seconds: ${JSON.stringify(state)}`);
      await wait(100);
    }
  };
  const marked = await fired();
  assert.equal(marked.length, 1, marked.join(", "));
  assert.equal(readFileSync(seen, "utf8"), "unset\n", "the fired run's post-checkout hook has no SOUS_MEMBER");

  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  const home = await fetch(new URL("api/home", url));
  assert.equal(home.status, 200);
  const body = (await home.json()) as { runs: Array<{ id: string }> };
  assert.ok(body.runs.some((run) => run.id === id), JSON.stringify(body.runs));
  assert.deepEqual(refusals(w, id), []);
});
