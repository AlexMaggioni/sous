import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readTriggerRequests } from "@sous-run/engine";
import { openSessionToken, readActions, testHome } from "@sous-run/engine/testing";
import { main } from "../src/cli.js";
import type { Machine } from "../src/commands/index.js";
import { waitFor } from "./sous.js";

// sous serve as a command: who may start it, what it prints, and how it stops.

/** A terminal that keeps what sous prints and the links it opens. Ctrl-C is stop(). */
function terminal(isTerminal: boolean) {
  const out: string[] = [];
  const opened: string[] = [];
  let stop = () => {};
  const stopped = new Promise<void>((done) => (stop = done));
  const no = () => {
    throw new Error("sous serve does not do this");
  };
  const machine: Machine = {
    readText: no,
    exists: no,
    guideDir: "",
    skillDir: "",
    writeText: () => {},
    remove: () => {},
    sourcesDir: "",
    platform: process.platform,
    spawnDaemon: no,
    kill: no,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    version: "0.0.0",
    cliPath: "",
    latestVersion: no,
    run: no,
    isTerminal,
    ask: no,
    open: (url) => opened.push(url),
    untilStopped: () => stopped,
    onStop: no,
    openProgram: no,
    privateFolder: no,
    out: (line) => out.push(line),
    write: (text) => out.push(text),
    err: (line) => out.push(line),
  };
  return { machine, out, opened, stop };
}

/** Run sous on a test home with this environment, as main runs at the terminal. */
async function onHome<T>(home: string, run: () => Promise<T>): Promise<T> {
  const before = process.env.SOUS_HOME;
  process.env.SOUS_HOME = home;
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.SOUS_HOME;
    else process.env.SOUS_HOME = before;
  }
}

function get(url: string): Promise<{ status: number; location?: string; cookie?: string }> {
  return new Promise((done, fail) => {
    request(url, (res) => {
      res.resume();
      res.on("end", () => done({ status: res.statusCode!, location: res.headers.location, cookie: res.headers["set-cookie"]?.[0] }));
    })
      .on("error", fail)
      .end();
  });
}

describe("sous serve", () => {
  it("is refused through a step of a run, since it starts a server that never returns to the step", async () => {
    const { paths, projectDir } = testHome();
    const { machine, out } = terminal(false);
    const env = { ...process.env, SOUS_SESSION_TOKEN: openSessionToken(paths, "r-1", { scope: "r-1", key: "lead", label: "lead" }) };
    const code = await onHome(paths.home, () => main(["serve", "--project", projectDir, "--json"], { machine, env }));
    assert.equal(code, 66);
    const { error } = JSON.parse(out.join("\n")) as { error: { code: string; message: string; call: string | null } };
    assert.equal(error.code, "outside_grant");
    assert.match(error.message, /sous serve, since it starts a server that never returns to the step/);
    assert.equal(error.call, "sous show r-1 --json");
  });

  it("from an agent, needs --by person, and says so with the call to make", async () => {
    const { paths } = testHome();
    const { machine, out } = terminal(false);
    const env = { ...process.env, CLAUDECODE: "1" };
    const code = await onHome(paths.home, () => main(["serve", "--no-open", "--port", "0", "--json"], { machine, env }));
    assert.notEqual(code, 0);
    const { error } = JSON.parse(out.join("\n")) as { error: { code: string; change: string; call: string | null } };
    assert.equal(error.code, "needs_person");
    assert.match(error.change, /Ask the person first/);
    assert.equal(error.call, "sous serve --no-open --port 0 --by person");
  });

  it("prints the link, opens it, serves until Ctrl-C, then stops", async () => {
    const { paths, projectDir } = testHome();
    const { machine, out, opened, stop } = terminal(true);
    const env = { ...process.env, SOUS_SERVE_TOKEN: "test-token" };
    const running = onHome(paths.home, () => main(["serve", "--port", "0", "--project", projectDir], { machine, env }));
    await waitFor(() => out.some((line) => line.startsWith("sous serve: ")), "the link");
    const url = out.find((line) => line.startsWith("sous serve: "))!.slice("sous serve: ".length);
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?t=test-token$/);
    assert.deepEqual(opened, [url]);
    assert.ok(out.includes(`Open the link to see the runs of ${paths.home}. Ctrl-C stops the server.`));
    const link = await get(url);
    assert.equal(link.status, 302);
    assert.match(link.cookie!, /=test-token; HttpOnly; SameSite=Strict/);

    stop();
    assert.equal(await running, 0);
    assert.equal(out.at(-1), "sous serve stopped.");
    await assert.rejects(get(url), "the server is closed");
  });

  it("opens nothing with --no-open", async () => {
    const { paths, projectDir } = testHome();
    const { machine, out, opened, stop } = terminal(true);
    const running = onHome(paths.home, () => main(["serve", "--no-open", "--port", "0", "--project", projectDir], { machine }));
    await waitFor(() => out.some((line) => line.startsWith("sous serve: ")), "the link");
    stop();
    assert.equal(await running, 0);
    assert.deepEqual(opened, []);
  });

  it("started by an agent with --by person, runs the page's calls as that agent, so a turn-on from the page is a request", async () => {
    const { paths, projectDir } = testHome();
    mkdirSync(join(projectDir, ".sous", "sources"), { recursive: true });
    copyFileSync(join(import.meta.dirname, "fixtures", "sources", "board.mjs"), join(projectDir, ".sous", "sources", "board.mjs"));
    const board = join(mkdtempSync(join(tmpdir(), "sous-board-")), "board.json");
    writeFileSync(board, JSON.stringify({ items: [] }));
    const meta = { name: "fix", description: "fix a bug", place: "none", on: { source: "board", watch: { file: board } } };
    writeFileSync(join(projectDir, ".sous", "workflows", "fix.js"), `export const meta = ${JSON.stringify(meta)}\nreturn 1\n`);
    const { machine, out, stop } = terminal(false);
    const env = { ...process.env, CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s1", SOUS_SERVE_TOKEN: "agent-token" };
    const running = onHome(paths.home, () => main(["serve", "--no-open", "--port", "0", "--project", projectDir, "--by", "person"], { machine, env }));
    await waitFor(() => out.some((line) => line.startsWith("sous serve: ")), "the link");
    const base = new URL(out.find((line) => line.startsWith("sous serve: "))!.slice("sous serve: ".length)).origin;
    const post = async (argv: string[]) => {
      const res = await fetch(`${base}/api/call`, { method: "POST", headers: { authorization: "Bearer agent-token", "content-type": "application/json" }, body: JSON.stringify({ argv }) });
      return (await res.json()) as { ok: boolean; error?: { code: string } };
    };
    try {
      const turnOn = await post(["trigger", "on", "fix"]);
      assert.equal(turnOn.error?.code, "trigger_for_people", JSON.stringify(turnOn));
      const forAnyone = await post(["trigger", "on", "fix", "--yes"]);
      assert.equal(forAnyone.error?.code, "trigger_for_people", JSON.stringify(forAnyone));
      assert.deepEqual(readActions(paths, { act: "trigger-on" }), [], "the agent's page turned nothing on");
      const [asked, ...more] = readTriggerRequests(paths);
      assert.deepEqual(more, []);
      assert.deepEqual([asked?.by.by, asked?.by.through], ["person", { kind: "agent", program: "claude", session: "s1" }]);
    } finally {
      stop();
      await running;
    }
  });
});
