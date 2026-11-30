// The worker closes its requests after its run, and only then clears its pid. On macOS a watch
// on a folder is an FSEvents stream, and closing one blocks the thread for seconds when the
// machine is busy (measured 0.3 to 27 s), so `sous stop` and every wait for the worker's end
// waited that long. close() stops looking and lets the watch go when the process exits: it
// never closes the watch, and the watch no longer keeps the process alive.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, type FSWatcher } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { serveRequests } from "../../src/runs/requests.js";
import { RUN, answerOf, sha256, tokenOf, until, writeRequest } from "../helpers/requests.js";
import { setup } from "./fixture.js";

const fs = createRequire(import.meta.url)("node:fs") as typeof import("node:fs");
const realWatch = fs.watch;
/** What happened to each watch the code under test opened. */
const watches: Array<{ path: string; closed: number; unref: number }> = [];
fs.watch = ((path: string, listener: () => void) => {
  const watcher: FSWatcher = realWatch(path, listener);
  const seen = { path, closed: 0, unref: 0 };
  watches.push(seen);
  const { close, unref } = watcher;
  watcher.close = () => (seen.closed++, close.call(watcher));
  watcher.unref = () => (seen.unref++, unref.call(watcher));
  return watcher;
}) as typeof fs.watch;
syncBuiltinESMExports();
after(() => {
  fs.watch = realWatch;
  syncBuiltinESMExports();
});

describe("closing a worker's requests", () => {
  it("answers what came before close, then lets the watch go without closing it", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const runCli = async () => ({ stdout: "ok\n", stderr: "", exit: 0 });
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => false, runCli, env: {}, pollMs: 20 });
    writeRequest(paths, token, "r1", { argv: ["show", RUN], cwd: projectDir });
    assert.equal((await answerOf(paths, "r1")).exit, 0);
    await served.close();
    assert.deepEqual(watches, [{ path: paths.requests, closed: 0, unref: 1 }]);
  });

  // The process's own exit can still wait on Node's teardown, which closes the watch, so the test
  // waits for the event loop to empty, as the fixture's beforeExit marks it.
  it("leaves nothing that keeps the process alive once closed", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const loopEmpty = join(paths.home, "loop-empty");
    const server = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "..", "fixtures", "serve-requests.ts"), paths.home, RUN, token, "close", loopEmpty], { stdio: "ignore", env: process.env });
    let exited: number | null | undefined;
    server.on("exit", (code) => (exited = code));
    try {
      writeRequest(paths, token, "r1", { argv: ["show", RUN], cwd: projectDir });
      assert.equal((await answerOf(paths, "r1")).exit, 0);
      server.kill("SIGTERM");
      await until(() => existsSync(loopEmpty));
      assert.equal(existsSync(loopEmpty), true, "nothing kept the event loop alive after close()");
    } finally {
      if (exited === undefined) server.kill("SIGKILL");
    }
  });
});
