// sous2 serve and sous2 join (design 9.1 and 10.1). serve runs the server in the terminal until
// Ctrl-C or serve --stop, and stopping it stops no run. A serve that finds the server running opens
// its page unless --no-open is given. join opens an entry's session in the terminal: it prints the
// harness's notes, marks the hold, runs the program with the terminal's stdio, and lets the hold go
// when the program ends or the command gets a signal. The line the page's Join types runs sous2
// join too.

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { COMMANDS } from "../src/main.js";
import { handoff, idOf, world, type World } from "./helpers/world.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONTINUE = "Continue the task.";

/** Waits until the child's stdout holds `text`, and gives all it printed so far. */
async function printed(w: World, child: ChildProcess, text: string): Promise<string> {
  let out = "";
  child.stdout!.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
  await w.until(`the command to print ${JSON.stringify(text)}`, () => out.includes(text));
  return out;
}

const closed = (child: ChildProcess) =>
  new Promise<number | null>((done) => {
    if (child.exitCode !== null) done(child.exitCode);
    else child.on("close", (code) => done(code));
  });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const holdOf = (w: World, id: string) => {
  const file = join(w.runDir(id), "hold.json");
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { entry: string; pid: number; given?: boolean }) : undefined;
};

test("serve runs the server in the terminal, a second serve says it runs, serve --stop stops it and no run, and Ctrl-C stops a served one", async (t) => {
  assert.ok(COMMANDS.includes("serve"));
  const w = await world(t, [{ match: "Wait here", hold: "go", calls: [handoff("Done waiting.")] }]);
  const served = w.start({}, "serve", "--no-open");
  const out = await printed(w, served, "Ctrl-C stops it.\n");
  const file = w.server()!;
  assert.equal(out, `Serving the page at ${file.url}\nCtrl-C stops it.\n`);
  assert.equal(file.pid, served.pid, "the server runs in the command's own process");

  // The page: the packed view folder of this package, else the build of view2, else none.
  const page = [resolve(HERE, "../view"), resolve(HERE, "../../view2/dist")].find((folder) => existsSync(join(folder, "index.html")));
  const top = await fetch(`${file.url}/`);
  if (page) assert.deepEqual([top.status, top.headers.get("content-type")], [200, "text/html; charset=utf-8"]);
  else assert.deepEqual([top.status, await top.text()], [503, "The page is not built. Run pnpm build."]);

  const again = await w.sous("serve", "--no-open");
  assert.deepEqual(Object.values(again), [0, `The sous server already runs at ${file.url}. sous2 serve --stop stops it.\n`, ""]);
  const ran = await w.sous("run", "Wait here.", "--place", "folder");
  const id = idOf(ran);
  assert.equal(w.server()!.pid, served.pid, "run used the served server");
  await w.until("the worker to start", () => typeof w.record(id).pid === "number");
  const worker = w.record(id).pid as number;

  const stopped = await w.sous("serve", "--stop");
  assert.deepEqual(Object.values(stopped), [0, `The sous server at ${file.url} is stopped. Its runs go on.\n`, ""]);
  assert.equal(await closed(served), 0);
  assert.equal(w.server(), undefined);
  assert.ok(alive(worker), "stopping the server stopped no run");
  const none = await w.sous("serve", "--stop");
  assert.deepEqual(Object.values(none), [0, `No sous server runs for the home ${w.home}.\n`, ""]);

  writeFileSync(join(w.dir, "go"), "");
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Done waiting.\n", ""]);
  assert.equal((await w.sous("serve", "--stop")).code, 0);

  const second = w.start({}, "serve", "--no-open");
  await printed(w, second, "Ctrl-C stops it.\n");
  second.kill("SIGINT");
  assert.equal(await closed(second), 0);
  assert.equal(w.server(), undefined);
});

test("join marks the hold, opens the session in the terminal, lets the hold go when the person leaves or on a signal, and the step goes on", async (t) => {
  const w = await world(t, [
    { match: "Fix the bug\\.$", hold: "never-made", calls: [] },
    { match: `^${CONTINUE.replace(".", "\\.")}$`, calls: [handoff("Fixed the bug.")] },
  ]);
  w.write(".sous/workflows/fix.yaml", "steps:\n  - id: fix\n    prompt: Fix the bug.\n");
  const startHeld = async () => {
    const id = idOf(await w.sous("run", "fix", "--place", "folder"));
    await w.until(`fix.1 of ${id} to have its session`, async () => (await w.client().runs.get(id)).frame.steps[0]!.entries[0]?.sessionId !== undefined);
    return id;
  };

  // The person joins, takes their time, and leaves.
  const id = await startHeld();
  const session = (await w.client().runs.get(id)).frame.steps[0]!.entries[0]!.sessionId!;
  const joining = w.start({ env: { FAKE_PERSON: "Name it importer2.", FAKE_PERSON_WAIT: "left" } }, "join", id);
  let err = "";
  joining.stderr!.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
  await w.until("the person to be in the session", () => existsSync(join(w.dir, "left.in")));
  assert.deepEqual(holdOf(w, id), { entry: "fix.1", pid: joining.pid, given: true });
  writeFileSync(join(w.dir, "left"), "");
  assert.equal(await closed(joining), 0, err);
  assert.equal(err, `Opening the session of fix.1. When you leave it, fix.1 goes on with "${CONTINUE}"\n`);
  assert.equal(holdOf(w, id), undefined, "join let the hold go");
  const byHand = w.log().filter((line) => line.byHand === true);
  assert.deepEqual(
    byHand.map((line) => [line.sessionId, line.cwd, line.person]),
    [[session, w.projectDir, "Name it importer2."]],
  );
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Fixed the bug.\n", ""]);
  assert.equal(w.turns().at(-1)!.prompt, CONTINUE);
  const ended = await w.sous("join", id);
  assert.deepEqual(Object.values(ended), [1, "", `sous2: Run ${id} is done, so its steps take no more turns.\n`]);

  // The line the page's Join types in a terminal runs sous2 join too, and a signal lets the hold go.
  const other = await startHeld();
  await w.client().runs.open(other, { entry: "fix.1", app: "terminal" });
  const opened = readFileSync(join(w.dir, "join.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { app: string; folder: string; line: string });
  assert.deepEqual([opened.length, opened[0]!.app, opened[0]!.folder], [1, "terminal", w.projectDir]);
  assert.match(opened[0]!.line, new RegExp(` join '${other}' 'fix\\.1'$`));
  const typed = spawn("/bin/sh", ["-c", opened[0]!.line], { cwd: opened[0]!.folder, env: { ...w.env, SOUS_HOME: "", FAKE_PERSON_WAIT: "stays" }, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => typed.kill("SIGKILL"));
  await w.until("the person to be in the session", () => existsSync(join(w.dir, "stays.in")));
  const hold = holdOf(w, other)!;
  assert.deepEqual([hold.entry, hold.given], ["fix.1", true]);
  process.kill(hold.pid, "SIGTERM");
  assert.equal(await closed(typed), 143);
  assert.equal(holdOf(w, other), undefined, "join let the hold go on the signal");
  assert.deepEqual(Object.values(await w.sous("wait", other)), [0, "Fixed the bug.\n", ""]);
});

test("a serve that finds the server running opens its page, unless --no-open is given", async (t) => {
  const w = await world(t);
  const served = w.start({}, "serve", "--no-open");
  await printed(w, served, "Ctrl-C stops it.\n");
  const file = w.server()!;
  // The browser is a fake open on PATH, which writes down the address it gets.
  const bin = join(w.dir, "bin");
  mkdirSync(bin);
  const opened = join(w.dir, "opened.log");
  for (const name of ["open", "xdg-open"]) writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${opened}'\n`, { mode: 0o755 });
  const env = { PATH: `${bin}${delimiter}${w.env.PATH ?? ""}` };
  const runs = `The sous server already runs at ${file.url}. sous2 serve --stop stops it.\n`;

  assert.deepEqual(Object.values(await w.sousWith({ env }, "serve", "--no-open")), [0, runs, ""]);
  assert.deepEqual(Object.values(await w.sousWith({ env }, "serve")), [0, runs, ""]);
  await w.until("the browser to open the page", () => existsSync(opened));
  assert.equal(readFileSync(opened, "utf8"), `${file.url}\n`, "only the serve without --no-open opened the page");
  served.kill("SIGINT");
  assert.equal(await closed(served), 0);
});

test("join prints the harness's notes before it opens the session", async (t) => {
  const w = await world(t, [
    { match: "Fix the bug\\.$", hold: "never-made", calls: [] },
    { match: `^${CONTINUE.replace(".", "\\.")}$`, calls: [handoff("Fixed the bug.")] },
  ]);
  w.write(".sous/workflows/fix.yaml", "steps:\n  - id: fix\n    prompt: Fix the bug.\n");
  const id = idOf(await w.sous("run", "fix", "--place", "folder"));
  await w.until(`fix.1 of ${id} to have its session`, async () => (await w.client().runs.get(id)).frame.steps[0]!.entries[0]?.sessionId !== undefined);
  // An effort Claude Code does not take, as a hand edit of the record would leave it.
  const file = join(w.runDir(id), "run.json");
  const record = JSON.parse(readFileSync(file, "utf8")) as { plan: { steps: Array<{ settings: Record<string, unknown> }> } };
  record.plan.steps[0]!.settings.effort = "minimal";
  writeFileSync(`${file}.edit`, JSON.stringify(record));
  renameSync(`${file}.edit`, file);

  const joining = w.start({ env: { FAKE_PERSON: "Name it importer2.", FAKE_PERSON_WAIT: "left" } }, "join", id);
  let err = "";
  joining.stderr!.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
  await w.until("the person to be in the session", () => existsSync(join(w.dir, "left.in")));
  writeFileSync(join(w.dir, "left"), "");
  assert.equal(await closed(joining), 0, err);
  assert.equal(err, `Claude Code has no effort minimal, so the model's default stays.\nOpening the session of fix.1. When you leave it, fix.1 goes on with "${CONTINUE}"\n`);
  assert.deepEqual(Object.values(await w.sous("wait", id)), [0, "Fixed the bug.\n", ""]);
});
