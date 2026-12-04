// The variables a run's turns and route commands get: those of `sous2 run --env-file <path>`, which
// reach both, also after a resume, and those of the project's .sous/secrets.env, which reach route
// commands only, never an agent's session.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, runOf, start, world } from "./helpers/world.js";

/** A workflow of one member whose route to done runs `command`. */
const oneMember = (command: string) => ["---", "team:", "  agent:", "    to:", `      done: { run: ${JSON.stringify(command)} }`, "---", "Port the parser.", ""].join("\n");

/** A shell command that writes the variable's value, or none, to the file. */
const writeVariable = (name: string, file: string) => `printf '%s' "\${${name}:-none}" > ${JSON.stringify(file)}`;

test("--env-file variables reach a turn and a route command after a stop and a resume", async (t) => {
  const w = world(t);
  const envFile = join(w.dir, "run.env");
  writeFileSync(envFile, "# The run's settings.\nSOUS2_TEST_GREETING=hello from the env file\n");
  const turnFile = join(w.dir, "turn.txt");
  const commandFile = join(w.dir, "command.txt");
  w.workflow("port", oneMember(writeVariable("SOUS2_TEST_GREETING", commandFile)));
  w.rules([
    { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
    { match: "^Continue the task\\.$", run: writeVariable("SOUS2_TEST_GREETING", turnFile), calls: [handoff("Ported.")], answer: "Done." },
  ]);

  const id = await start(w, "port", "--env-file", envFile);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  const stopped = await w.sous2("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  const resumed = await w.sous2("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);

  assert.equal(readFileSync(turnFile, "utf8"), "hello from the env file", "the turn after the resume has the variable");
  assert.equal(readFileSync(commandFile, "utf8"), "hello from the env file", "the route's command has the variable");
});

test("sous2 run --env-file refuses a file that is not there, and starts no run", async (t) => {
  const w = world(t);
  const missing = join(w.dir, "missing.env");
  const ran = await w.sous2("run", "--env-file", missing, "Port the parser.");
  // Node 24 checks an --env-file itself, also one after the script's name, and exits 9 before
  // sous2 starts. Where node leaves it to sous2, sous2 exits 2. Both name the file.
  assert.ok([2, 9].includes(ran.code), `exit code ${ran.code}\n${ran.stdout}${ran.stderr}`);
  assert.ok(ran.stderr.includes(missing), ran.stderr);
  assert.equal((await w.sous2("status")).stdout.trim(), "No runs yet. Start one with sous2 run.");
});

test(".sous/secrets.env reaches a route's command and not the agent's session", async (t) => {
  const w = world(t);
  w.write(".sous/secrets.env", "SOUS2_TEST_SECRET=s3cret\n");
  const turnFile = join(w.dir, "turn.txt");
  const commandFile = join(w.dir, "command.txt");
  w.workflow("port", oneMember(writeVariable("SOUS2_TEST_SECRET", commandFile)));
  w.rules([{ match: "^Port the parser\\.$", run: writeVariable("SOUS2_TEST_SECRET", turnFile), calls: [handoff("Ported.")], answer: "Done." }]);

  const id = await start(w, "port");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);

  assert.equal(readFileSync(commandFile, "utf8"), "s3cret", "the command has the secret");
  assert.equal(readFileSync(turnFile, "utf8"), "none", "the session does not");
  assert.ok(!readFileSync(runOf(w, id).record, "utf8").includes("s3cret"), "the run's record does not keep the secret");
});
