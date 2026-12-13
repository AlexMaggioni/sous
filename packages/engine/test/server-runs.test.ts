// The server and the runs, which it does not own (design 9.1, 9.5 and 10.3). Killing the server
// stops no run, and a new server shows the run still going. The server's next look resumes a run
// whose worker was killed, and a sous stop while that look waits for the run's lock wins. The SDK's
// connect starts the server with a command when none answers, and the next connect reuses it. The
// command is helpers/serve.ts, which runs the server in a process of its own.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@sous-run/sdk";
import { connect } from "@sous-run/sdk/node";
import { readEvents } from "../src/events.js";
import { readState } from "../src/store.js";
import { server } from "./helpers/server.js";
import { handoff, promptOf, world, type World } from "./helpers/world.js";

const HELPERS = resolve(dirname(fileURLToPath(import.meta.url)), "helpers");
const TSX = import.meta.resolve("tsx");
/** The words that start the server in a process of its own, before the `serve --no-open` that connect adds. */
const SERVE_COMMAND = [process.execPath, "--import", TSX, join(HELPERS, "serve.ts")];

/** One step whose first turn holds until it is cut, and whose "Continue the task." turn hands off. */
const CUT_THEN_GO_ON = [
  { match: "Fix the bug\\.$", hold: "never-made", calls: [] },
  { match: "^Continue the task\\.$", calls: [handoff("Fixed the bug.")] },
];

/** Whether process `pid` lives. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A port no server listens on now. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  probe.close();
  await once(probe, "close");
  return port;
}

/** Sets the port of the home's config.json, so a server the test starts by its command never takes the default port. */
async function usePort(w: World): Promise<number> {
  const port = await freePort();
  writeFileSync(w.home.config, JSON.stringify({ ...(JSON.parse(readFileSync(w.home.config, "utf8")) as object), port }));
  return port;
}

/** Waits until the program of the prompt run's step has its message: its session has an id. */
const delivered = (w: World, id: string) => w.until("the step's program to have its message", () => readState(w.run(id)).frames[""]?.sessions.main?.id !== undefined);

/** The runs recovery.json lists as seen running at the last look. */
const seen = (w: World): string[] => {
  try {
    return (JSON.parse(readFileSync(join(w.home.home, "recovery.json"), "utf8")) as { seen: string[] }).seen;
  } catch {
    return [];
  }
};

/** Stops the process `pid` with SIGTERM after the test, and waits until it ends. */
function stopAfter(t: { after(fn: () => unknown): void }, w: World, pid: number): void {
  t.after(async () => {
    if (!alive(pid)) return;
    process.kill(pid, "SIGTERM");
    await w.until(`process ${pid} to end`, () => !alive(pid));
  });
}

test("killing the server stops no run, and a new server shows the run still going", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  await usePort(w);
  const child = spawn(SERVE_COMMAND[0]!, [...SERVE_COMMAND.slice(1), "serve", "--no-open"], { env: { ...process.env, SOUS_HOME: w.home.home }, stdio: "ignore" });
  stopAfter(t, w, child.pid!);
  await w.until("the server to write server.json", () => existsSync(w.home.server) && (JSON.parse(readFileSync(w.home.server, "utf8")) as { pid: number }).pid === child.pid);
  const file = JSON.parse(readFileSync(w.home.server, "utf8")) as { url: string; token: string };
  const client = createClient({ url: file.url, token: file.token });

  const { id } = await client.runs.start({ project: w.projectDir, prompt: "Fix the bug.", place: "folder" });
  await delivered(w, id);
  const worker = w.record(id).pid!;
  child.kill("SIGKILL");
  await once(child, "exit");
  await assert.rejects(client.health(), "the server is gone");
  assert.ok(alive(worker), "the run's worker lives on");

  const s = await server(t, w);
  const view = await s.client.runs.get(id);
  assert.deepEqual([view.status, w.record(id).pid], ["running", worker]);
  assert.deepEqual(await s.client.runs.stop(id), {});
  assert.equal((await s.client.runs.get(id)).status, "stopped");
});

test("the server's next look resumes a run whose worker was killed with SIGKILL", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const s = await server(t, w, { every: 100 });
  const { id } = await s.client.runs.start({ project: w.projectDir, prompt: "Fix the bug.", place: "folder" });
  await delivered(w, id);
  await w.until("a look to see the run running", () => seen(w).includes(id));
  const first = w.record(id).pid!;
  process.kill(first, "SIGKILL");

  await w.until("recovery to start a new worker", () => {
    const pid = w.record(id).pid;
    return pid !== undefined && pid !== first;
  });
  assert.equal(await w.settled(id), "done");
  const notes = readEvents(w.run(id)).flatMap((event) => (event.kind === "note" ? [event.text] : []));
  assert.deepEqual(notes, ["The run's worker stopped, so sous resumed the run (1 of 3)."]);
  assert.deepEqual(w.turns().map(promptOf), ["Fix the bug.", "Continue the task."]);
});

test("a sous stop while the look's note waits for the run's lock wins over the look's resume", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const s = await server(t, w, { every: 100 });
  const { id } = await s.client.runs.start({ project: w.projectDir, prompt: "Fix the bug.", place: "folder" });
  await delivered(w, id);
  await w.until("a look to see the run running", () => seen(w).includes(id));
  const first = w.record(id).pid!;

  // The holder stands in for sous stop. It holds the run's lock until this process, where the
  // server's look runs, waits for it, then writes the run stopped and lets go.
  const holder = spawn(process.execPath, ["--import", TSX, join(HELPERS, "stop-holder.ts"), w.home.home, id, String(process.pid)], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => holder.kill("SIGKILL"));
  let said = "";
  holder.stdout.on("data", (chunk: Buffer) => (said += chunk.toString()));
  await w.until("the holder to take the run's lock", () => said.includes("holding\n"));
  process.kill(first, "SIGKILL");
  await w.until("the holder to write the run stopped", () => said.includes("stopped\n"), 15_000);
  const left = `sous could not resume the run: Run ${id} was stopped meanwhile, so sous left it as it is.`;
  const notes = () => readEvents(w.run(id)).flatMap((event) => (event.kind === "note" ? [event.text] : []));
  await w.until("the look to resume the run or note why it left it", () => notes().includes(left) || w.record(id).pid !== first);

  const after = w.record(id);
  assert.equal(after.status, "stopped", "the person's stop wins");
  assert.equal(after.pid, first, "no new worker");
  assert.equal((await s.client.runs.get(id)).status, "stopped");
  assert.deepEqual(notes(), ["The run's worker stopped, so sous resumed the run (1 of 3).", left]);
  assert.deepEqual(w.turns().map(promptOf), ["Fix the bug."], "no turn after the stop");
});

test("the SDK's connect starts the server with the command when none answers, the next connect reuses it, and a run goes through it", async (t) => {
  const w = world(t, [{ match: "Say hello", calls: [handoff("Said hello.")] }]);
  const port = await usePort(w);
  assert.ok(!existsSync(w.home.server));

  const sous = await connect({ home: w.home.home, command: SERVE_COMMAND });
  const health = await sous.health();
  stopAfter(t, w, health.pid);
  assert.notEqual(health.pid, process.pid);
  assert.deepEqual([health.home, (JSON.parse(readFileSync(w.home.server, "utf8")) as { url: string }).url], [w.home.home, `http://127.0.0.1:${port}`]);
  assert.ok(existsSync(join(w.home.home, "server.log")), "the server's output goes to server.log");

  const again = await connect({ home: w.home.home, command: SERVE_COMMAND });
  assert.equal((await again.health()).pid, health.pid, "a server that answers is reused");

  const { id } = await sous.runs.start({ project: w.projectDir, prompt: "Say hello.", place: "folder" });
  const run = await sous.runs.wait(id, { every: 50, timeout: 30_000 });
  assert.deepEqual([run.status, run.result], ["done", "Said hello."]);
});
