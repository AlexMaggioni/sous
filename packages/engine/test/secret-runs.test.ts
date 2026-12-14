// Named secrets in a run (triggers design 8.4), on the fakes with a real worker and a real server.
// A session gets each listed secret as a variable of its process, and `${NAME}` in its MCP servers'
// headers reads the secret over the person's variables and the env file. A script step gets each
// as a variable. sous reads the values when each turn or script starts and writes them into none
// of its files: the record (run.json), state.json, events.jsonl, worker.log, the entries and their
// transcripts, the server's files, nor the run's view. A start that names a secret the file lacks
// is refused with a 400 that names it, and makes no run. `sous doctor` warns when others than the
// person can read the file.

import assert from "node:assert/strict";
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SousError } from "@sous-run/sdk";
import { startRun } from "../src/dispatch.js";
import { write } from "./helpers/files.js";
import { seatOf } from "../src/machine.js";
import { readState } from "../src/store.js";
import { agent, plan, script } from "./helpers/plan.js";
import { probeServer } from "./helpers/probe.js";
import { server } from "./helpers/server.js";
import { handoff, world, type World } from "./helpers/world.js";

/** The distinctive value of each named secret, which no file sous writes may hold. */
const VALUES = {
  SECRET_T_USER: "sv-user-3b91e07c",
  SECRET_T_PROJECT: "sv-project-5a2d81f4",
  SECRET_T_FLOW: "sv-flow-c6e4093a",
  SECRET_T_AGENT: "sv-agent-7f15b2d8",
  SECRET_T_STEP: "sv-step-0e9c4a61",
};

/** True while the process `pid` runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Every file under `dir`, as absolute paths. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((one) => {
    const path = join(one.parentPath, one.name);
    if (one.isDirectory()) return filesUnder(path);
    return one.isFile() ? [path] : [];
  });
}

/** The variables of `env`'s output, by name. */
const parsedEnv = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );

/** Adds the user's layer of defaults to the world's config.json, which names the fakes. */
function userDefaults(w: World, defaults: Record<string, unknown>): void {
  const config = JSON.parse(readFileSync(w.home.config, "utf8")) as Record<string, unknown>;
  writeFileSync(w.home.config, JSON.stringify({ ...config, defaults }));
}

/** Sets a variable of this process, which the server's workers inherit, until the test ends. */
function personVariable(t: { after(fn: () => void): void }, name: string, value: string): void {
  const before = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  });
}

test("each layer's secrets reach the step as variables and as ${NAME} in MCP headers, and no file sous writes holds a value", async (t) => {
  const { url, seen } = await probeServer(t, ["x-secret"]);
  const w = world(t);
  const agentEnv = join(w.dir, "agent-env.txt");
  const scriptSaw = join(w.dir, "script-saw.txt");
  w.rules([{ match: "Call the probe\\.$", calls: [{ tool: "whoami", server: "probe", args: {} }, handoff("Called.")], run: `env > '${agentEnv}'` }]);

  writeFileSync(w.home.secrets, `${Object.entries(VALUES).map(([name, value]) => `${name}=${value}`).join("\n")}\n`);
  userDefaults(w, { secrets: ["SECRET_T_USER"] });
  write(w.projectDir, {
    ".sous/config.json": JSON.stringify({ defaults: { secrets: ["SECRET_T_PROJECT"] } }),
    ".sous/secrets.env": "SECRET_T_PROJFILE=from-the-project-file\n",
    ".sous/agents/x.md": `---\n${JSON.stringify({ secrets: ["SECRET_T_AGENT"] })}\n---\nYou are x.\n`,
  });
  const names = ["SECRET_T_USER", "SECRET_T_PROJECT", "SECRET_T_FLOW", "SECRET_T_AGENT", "SECRET_T_STEP", "SECRET_T_PROJFILE"];
  const printed = names.map((name) => `${name}=\${${name}-unset}`).join(" ");
  const workflow = {
    defaults: { secrets: ["SECRET_T_FLOW"] },
    steps: [
      { id: "s", run: `printf '%s\\n' ${printed} > '${scriptSaw}'`, secrets: ["SECRET_T_STEP"] },
      { id: "a", prompt: "Call the probe.", agent: "x", mcp_servers: { probe: { url, headers: { "X-Secret": "${SECRET_T_FLOW}" } } } },
    ],
  };
  write(w.projectDir, { ".sous/workflows/w.yaml": JSON.stringify(workflow, null, 2) });
  const envFile = join(w.dir, "run.env");
  writeFileSync(envFile, "SECRET_T_FLOW=from-the-env-file\n");
  personVariable(t, "SECRET_T_FLOW", "from-the-person");

  const { client } = await server(t, w);
  const { id } = await client.runs.start({ project: w.projectDir, workflow: "w", place: "folder", envFile });
  assert.equal(await w.settled(id), "done");
  // The worker writes its last files and closes its kept programs after the status changes, so the search waits until it is gone.
  const worker = w.record(id).pid;
  assert.ok(worker !== undefined, "the record names its worker");
  await w.until("the worker to exit", () => !alive(worker));

  // The script step got its own, the workflow's, the project's and the person's, and not the agent file's.
  assert.deepEqual(parsedEnv(readFileSync(scriptSaw, "utf8")), {
    SECRET_T_USER: VALUES.SECRET_T_USER,
    SECRET_T_PROJECT: VALUES.SECRET_T_PROJECT,
    SECRET_T_FLOW: VALUES.SECRET_T_FLOW,
    SECRET_T_AGENT: "unset",
    SECRET_T_STEP: VALUES.SECRET_T_STEP,
    SECRET_T_PROJFILE: "from-the-project-file",
  });
  // The session got its agent file's and the defaults', not the script step's own, and the project's file stays the scripts' alone.
  const env = parsedEnv(readFileSync(agentEnv, "utf8"));
  assert.deepEqual(
    names.map((name) => [name, env[name]]),
    [
      ["SECRET_T_USER", VALUES.SECRET_T_USER],
      ["SECRET_T_PROJECT", VALUES.SECRET_T_PROJECT],
      ["SECRET_T_FLOW", VALUES.SECRET_T_FLOW],
      ["SECRET_T_AGENT", VALUES.SECRET_T_AGENT],
      ["SECRET_T_STEP", undefined],
      ["SECRET_T_PROJFILE", undefined],
    ],
  );
  // ${SECRET_T_FLOW} read the secret over the person's variable and the env file.
  assert.deepEqual(seen, [{ "x-secret": VALUES.SECRET_T_FLOW }]);

  // The plan keeps the names.
  const steps = w.record(id).plan.steps;
  assert.deepEqual(steps[0]!.kind === "script" ? steps[0]!.secrets : undefined, ["SECRET_T_STEP", "SECRET_T_FLOW", "SECRET_T_PROJECT", "SECRET_T_USER"]);
  assert.deepEqual(steps[1]!.kind === "agent" ? steps[1]!.settings.secrets : undefined, ["SECRET_T_AGENT", "SECRET_T_FLOW", "SECRET_T_PROJECT", "SECRET_T_USER"]);

  // No file sous wrote holds a value: every file of the home but secrets.env itself, and every file of the project folder.
  const run = w.run(id);
  const searched = [...filesUnder(w.home.home).filter((file) => file !== w.home.secrets), ...filesUnder(w.projectDir)];
  for (const file of [run.record, run.state, run.events, run.workerLog]) assert.ok(searched.includes(file), `${file} is searched`);
  assert.ok(
    searched.some((file) => file.startsWith(join(run.dir, "steps")) && file.endsWith("transcript.jsonl")),
    "an entry's transcript is searched",
  );
  const view = JSON.stringify([await client.runs.get(id), await client.runs.events(id)]);
  for (const value of Object.values(VALUES)) {
    for (const file of searched) assert.ok(!readFileSync(file).includes(value), `${file} holds the value ${value}`);
    assert.ok(!view.includes(value), `the run's view or events hold the value ${value}`);
  }
});

test("a start that names a secret the file lacks is refused with a 400 naming it and its place, and makes no run", async (t) => {
  const w = world(t);
  writeFileSync(w.home.secrets, `HERE=${VALUES.SECRET_T_STEP}\n`);
  write(w.projectDir, { ".sous/workflows/w.yaml": "defaults: { secrets: [HERE, GONE] }\nsteps:\n  - { id: a, prompt: Do a. }\n" });
  const { client } = await server(t, w);
  await assert.rejects(client.runs.start({ project: w.projectDir, workflow: "w" }), (thrown: unknown) => {
    assert.ok(thrown instanceof SousError, String(thrown));
    assert.equal(thrown.status, 400);
    assert.equal(thrown.message, `Step a: the secret GONE, from the workflow's defaults, is not in ${w.home.secrets}.`);
    return true;
  });
  assert.deepEqual(existsSync(w.home.runs) ? readdirSync(w.home.runs) : [], []);
});

test("a secret gone from the file when a script starts fails the run with a sentence that names it, and no value", async (t) => {
  const w = world(t);
  writeFileSync(w.home.secrets, `KEPT=${VALUES.SECRET_T_USER}\n`);
  const step = { ...script("s", { run: "true" }), secrets: ["KEPT", "GONE"] };
  const { id } = startRun(w.home, plan("p", [step]), { project: w.projectDir, place: "folder" });
  assert.equal(await w.settled(id), "failed");
  const reason = w.record(id).reason ?? "";
  assert.match(reason, /GONE/);
  assert.ok(!reason.includes(VALUES.SECRET_T_USER));
});

test("sous doctor warns when others than the person can read secrets.env, and does not fail for it", async (t) => {
  const w = world(t);
  const { client } = await server(t, w);
  const secretsCheck = async () => (await client.doctor()).checks.find((check) => check.name === "Secrets");
  assert.equal(await secretsCheck(), undefined, "no file, no check");
  writeFileSync(w.home.secrets, `HERE=${VALUES.SECRET_T_USER}\n`);
  chmodSync(w.home.secrets, 0o600);
  assert.deepEqual(await secretsCheck(), { name: "Secrets", state: "ok", text: "ok" });
  chmodSync(w.home.secrets, 0o644);
  assert.equal(statSync(w.home.secrets).mode & 0o777, 0o644);
  const warned = await client.doctor();
  assert.deepEqual(
    warned.checks.find((check) => check.name === "Secrets"),
    { name: "Secrets", state: "ok", text: `ok, but others than you can read ${w.home.secrets}. Run chmod 600 ${w.home.secrets}.` },
  );
  assert.ok(!JSON.stringify(warned).includes(VALUES.SECRET_T_USER));
});

test("a secret gone from the file when a turn starts fails the run with a sentence that names it, and leaves no turn running", async (t) => {
  const w = world(t);
  w.rules([{ calls: [handoff("Done.")] }]);
  writeFileSync(w.home.secrets, `KEPT=${VALUES.SECRET_T_USER}\n`);
  const step = agent("a", "Do a.", { settings: { secrets: ["KEPT", "GONE"] } });
  const { id } = startRun(w.home, plan("p", [step]), { project: w.projectDir, place: "folder" });
  assert.equal(await w.settled(id), "failed");
  const reason = w.record(id).reason ?? "";
  assert.match(reason, /The secret GONE is not in /);
  assert.ok(!reason.includes(VALUES.SECRET_T_USER));
  const seat = seatOf(readState(w.run(id)), "a.1");
  assert.equal(seat?.running, undefined, "no turn is left running");
  assert.equal(seat?.turn, 0, "no turn started");
});

test("sous's own variables win over a secret of the same name, in a script and in a session", async (t) => {
  const w = world(t);
  const scriptSaw = join(w.dir, "script-saw.txt");
  const agentSaw = join(w.dir, "agent-saw.txt");
  w.rules([{ calls: [handoff("Done.")], run: `printf '%s|%s' "$SOUS_RUN_ID" "$SOUS_ENTRY" > '${agentSaw}'` }]);
  writeFileSync(w.home.secrets, "SOUS_RUN_ID=from-the-secret\nSOUS_ENTRY=from-the-secret\nSOUS_OUT=from-the-secret\n");
  const names = ["SOUS_RUN_ID", "SOUS_ENTRY", "SOUS_OUT"];
  // A plan built by hand, since a workflow that lists such a name is refused when it is read.
  const steps = [
    { ...script("s", { run: `printf '%s|%s|%s' "$SOUS_RUN_ID" "$SOUS_ENTRY" "$SOUS_OUT" > '${scriptSaw}'` }, { exits: [{ name: "next", to: "a" }] }), secrets: names },
    agent("a", "Do a.", { settings: { secrets: names } }),
  ];
  const { id } = startRun(w.home, plan("p", steps), { project: w.projectDir, place: "folder" });
  assert.equal(await w.settled(id), "done");
  const [runId, entry, out] = readFileSync(scriptSaw, "utf8").split("|");
  assert.deepEqual([runId, entry], [id, "s.1"]);
  assert.ok(out!.endsWith(join(".sous", "out", id, "s.1")), `SOUS_OUT is the entry's output folder, not ${out}`);
  assert.equal(readFileSync(agentSaw, "utf8"), `${id}|a.1`);
});
