// The programs sous asks for their models when settings name a model or a harness. It asks only
// the programs the members being set run on, and a program that never gives its list holds the
// command no longer than the harness's limit. The Codex here answers --version as the fake does,
// then never says a word.

import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { alive, firstStarts, handoff, recordOf, repliesOf, start, startCall, world, type World } from "./helpers/world.js";

/**
 * Makes the world's Codex a program that answers --version as the fake does, and otherwise writes
 * its process id and its arguments to a log and waits ten minutes. Gives the log's path.
 */
function silentCodex(t: { after(fn: () => void): void }, w: World): string {
  const config = homePaths(w.home).config;
  const settings = JSON.parse(readFileSync(config, "utf8")) as { codexPath: string };
  const file = join(w.dir, "silent-codex");
  const log = join(w.dir, "silent-codex.log");
  writeFileSync(file, `#!/bin/sh\ncase "$1" in --version) exec '${settings.codexPath}' --version;; esac\necho "$$ $*" >> '${log}'\nexec sleep 600\n`);
  chmodSync(file, 0o755);
  writeFileSync(config, JSON.stringify({ ...settings, codexPath: file }));
  // A program left running would outlive the test by ten minutes.
  t.after(() => {
    for (const pid of linesOf(log).map((line) => Number(line.split(" ")[0]))) if (alive(pid)) process.kill(pid, "SIGKILL");
  });
  return log;
}

const linesOf = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);

/** The arguments of each start of the silent Codex. */
const startsOf = (log: string) => linesOf(log).map((line) => line.slice(line.indexOf(" ") + 1));

test("sous run --set model asks only the program its member runs on", async (t) => {
  const w = world(t, [{ match: "^Port\\.$", calls: [handoff("Ported.")], answer: "Done." }]);
  const log = silentCodex(t, w);
  const started = await w.sousWith({ timeoutMs: 20_000 }, "run", "--set", "model=opus", "Port.");
  assert.equal(started.code, 0, started.stderr);
  assert.deepEqual(startsOf(log), [], "sous never started Codex, which no member runs on");
});

test("start with set model asks only the program the helper runs on", async (t) => {
  const w = world(t);
  const log = silentCodex(t, w);
  w.rules([
    { system: "You are agent,", match: "^Ask\\.$", calls: [startCall({ name: "looker", prompt: "Look.", set: ["model=opus"] })], answer: "Started." },
    { system: "You are looker,", match: "Look\\.$", calls: [handoff("Looked.")], answer: "Done." },
    { system: "You are agent,", match: "Looked\\.$", calls: [handoff("Asked.")], answer: "Done." },
  ]);
  await start(w, "Ask.");
  const [call] = await firstStarts(w, "agent");
  assert.equal(repliesOf([call!])[0]![0], false, `the start worked: ${repliesOf([call!])[0]![1]}`);
  assert.deepEqual(startsOf(log), [], "sous never started Codex, which the helper does not run on");
});

test("a program that gives no list holds sous run only until the harness's limit, and its model goes unchecked", async (t) => {
  const w = world(t);
  const log = silentCodex(t, w);
  const started = await w.sousWith({ timeoutMs: 30_000 }, "run", "--set", "harness=codex", "--set", "model=gpt-6", "Port.");
  assert.equal(started.code, 0, started.stderr);
  assert.match(startsOf(log)[0] ?? "", /^app-server/, "sous asked Codex for its list");
  const member = recordOf(w, started.stdout.trim()).team.members.agent!;
  assert.deepEqual([member.harness, member.model], ["codex", "gpt-6"]);
});
