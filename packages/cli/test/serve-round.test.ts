// sous serve's two timers, in this process with a gap of 50 ms and a stub round. The round runs
// when serve starts and again a gap after the last round ends, never twice at once, and a round
// that throws prints its line while the next one still runs. The beat writes serve.json with this
// process's pid, the page's URL with no slash at its end, and a beat that moves forward. Stopping
// clears both timers, waits for a round under way, and removes serve.json while it holds this pid.
// A serve.json it cannot write prints one line, and another only after a write works again.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { ensureHome, homePaths } from "../src/home.js";
import { serve } from "../src/serve.js";

const EVERY = 50;

interface Served {
  port: number;
  /** The path of the home's serve.json. */
  file: string;
  /** What serve printed on err. */
  errs: string[];
  /** Stops the server and gives its exit code. */
  stop(): Promise<unknown>;
}

/**
 * Starts serve() on port 0 with a temporary home, a view folder with an index.html, a gap of
 * EVERY and `round` when one is given. The server stops when the test ends, and must give 0.
 */
async function served(t: { after(fn: () => Promise<void> | void): void }, round?: (now: Date) => Promise<unknown>): Promise<Served> {
  const dir = mkdtempSync(join(tmpdir(), "sous-serve-round-"));
  const home = ensureHome(homePaths(join(dir, "home")));
  const view = join(dir, "view");
  mkdirSync(view, { recursive: true });
  writeFileSync(join(view, "index.html"), "<!doctype html><title>sous</title>");
  const controller = new AbortController();
  let address: (port: number) => void = () => {};
  const listening = new Promise<number>((resolve) => (address = resolve));
  const lines: string[] = [];
  const errs: string[] = [];
  const io = {
    out(text: string) {
      lines.push(text);
      const port = /127\.0\.0\.1:(\d+)/.exec(text);
      if (port) address(Number(port[1]));
    },
    err(text: string) {
      lines.push(text);
      errs.push(text);
    },
  };
  const done = serve(home, { port: 0, open: false, cwd: dir, view, signal: controller.signal, every: EVERY, ...(round ? { round } : {}) }, async () => ({ code: 0, out: "", err: "" }), io);
  const stop = () => {
    controller.abort();
    return Promise.race([done, wait(5000, "still serving", { ref: false })]);
  };
  t.after(async () => {
    const ended = await stop();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(ended, 0, `serve() did not end when its signal aborted.\n${lines.join("\n")}`);
  });
  return { port: await listening, file: join(home.home, "serve.json"), errs, stop };
}

/** Waits until `check` holds, and fails with `what` after five seconds. */
async function until(check: () => boolean, what: () => string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(what());
    await wait(10);
  }
}

/** The home's serve.json, or undefined while there is none. */
function awakeFile(file: string): { pid: unknown; url: unknown; beat: unknown } | undefined {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { pid: unknown; url: unknown; beat: unknown }) : undefined;
}

test("the round runs when serve starts, and again a gap after it ends", async (t) => {
  const calls: Array<{ now: Date; at: number }> = [];
  const ends: number[] = [];
  await served(t, async (now) => {
    calls.push({ now, at: Date.now() });
    ends.push(Date.now());
  });
  await until(
    () => calls.length >= 2,
    () => `the round ran ${calls.length} times`,
  );
  assert.ok(calls[0]!.now instanceof Date, "the round gets the time as a Date");
  assert.ok(calls[1]!.now.getTime() > calls[0]!.now.getTime(), "the second round gets a later time");
  // A timer of EVERY ms may fire a millisecond early on the clock that Date.now reads.
  assert.ok(calls[1]!.at - ends[0]! >= EVERY - 1, `the second round started ${calls[1]!.at - ends[0]!} ms after the first ended`);
});

test("a round that does not resolve for 300 ms is never entered twice at once", async (t) => {
  let inside = 0;
  let most = 0;
  let entered = 0;
  const ended: number[] = [];
  const started: number[] = [];
  await served(t, async () => {
    entered++;
    inside++;
    most = Math.max(most, inside);
    started.push(Date.now());
    await wait(300);
    inside--;
    ended.push(Date.now());
  });
  await until(
    () => entered >= 3,
    () => `the round was entered ${entered} times`,
  );
  assert.equal(most, 1, "one round at a time");
  for (const [index, end] of ended.slice(0, 2).entries()) assert.ok(started[index + 1]! - end >= EVERY - 1, `round ${index + 2} started ${started[index + 1]! - end} ms after round ${index + 1} ended`);
});

test("a round that throws prints its line, and the next round still runs", async (t) => {
  let calls = 0;
  const running = await served(t, async () => {
    calls++;
    if (calls === 1) throw new Error("schedule-state.json is not JSON.");
  });
  await until(
    () => calls >= 2,
    () => `the round ran ${calls} times, and serve printed ${JSON.stringify(running.errs)}`,
  );
  assert.deepEqual(running.errs, ["sous: the round failed: schedule-state.json is not JSON."]);
});

test("stopping waits for the round under way", async (t) => {
  let entered = false;
  let finished = false;
  const running = await served(t, async () => {
    entered = true;
    await wait(300);
    finished = true;
  });
  await until(
    () => entered,
    () => "the round never ran",
  );
  assert.equal(await running.stop(), 0);
  assert.equal(finished, true, "serve() ended before the round under way did");
});

test("serve.json has this pid, a URL that answers 200 with no slash at its end, and a beat that moves forward, with no round", async (t) => {
  const { port, file } = await served(t);
  await until(
    () => awakeFile(file) !== undefined,
    () => `serve wrote no ${file}`,
  );
  const first = awakeFile(file)!;
  assert.equal(first.pid, process.pid);
  assert.equal(first.url, `http://127.0.0.1:${port}`);
  const page = await fetch(String(first.url));
  assert.equal(page.status, 200);
  assert.equal(typeof first.beat, "string");
  assert.equal(new Date(String(first.beat)).toISOString(), first.beat, "the beat is an ISO time");
  await until(
    () => awakeFile(file)?.beat !== first.beat,
    () => `the beat stayed at ${String(first.beat)}`,
  );
  const later = awakeFile(file)!;
  assert.ok(Date.parse(String(later.beat)) > Date.parse(String(first.beat)), `${String(later.beat)} is after ${String(first.beat)}`);
  assert.equal(later.pid, process.pid);
  assert.equal(later.url, first.url);
});

test("after stop, serve.json is gone", async (t) => {
  const running = await served(t, async () => {});
  await until(
    () => existsSync(running.file),
    () => `serve wrote no ${running.file}`,
  );
  assert.equal(await running.stop(), 0);
  assert.equal(existsSync(running.file), false);
});

test("a serve.json that another process wrote stays after stop", async (t) => {
  const running = await served(t, async () => {});
  await until(
    () => existsSync(running.file),
    () => `serve wrote no ${running.file}`,
  );
  const other = { pid: process.pid + 1, url: "http://127.0.0.1:4319", beat: new Date().toISOString() };
  writeFileSync(running.file, JSON.stringify(other));
  assert.equal(await running.stop(), 0);
  assert.deepEqual(awakeFile(running.file), other);
});

test("a serve.json that cannot be written prints one line until a write works again", async (t) => {
  const running = await served(t);
  await until(
    () => existsSync(running.file),
    () => `serve wrote no ${running.file}`,
  );
  const failed = () => running.errs.filter((line) => line.startsWith("sous: serve.json could not be written: "));
  // A folder with a file in it where serve.json goes makes each write's rename fail.
  const block = () => {
    rmSync(running.file, { recursive: true, force: true });
    mkdirSync(running.file);
    writeFileSync(join(running.file, "keep"), "");
  };
  block();
  await wait(EVERY * 6);
  assert.equal(failed().length, 1, JSON.stringify(running.errs));

  rmSync(running.file, { recursive: true, force: true });
  await until(
    () => awakeFile(running.file) !== undefined,
    () => `serve wrote no ${running.file} after the folder went`,
  );
  block();
  await until(
    () => failed().length === 2,
    () => `serve printed ${JSON.stringify(running.errs)} after a write worked and failed again`,
  );
  await wait(EVERY * 4);
  assert.equal(failed().length, 2, JSON.stringify(running.errs));
});

test("the first round starts once Ctrl-C stops serve, so a Ctrl-C during its start still removes serve.json", async (t) => {
  // With no SIGINT listener, Node ends the process at once. The round's start runs git in the same
  // tick, so serve's listener must be in place before the first round begins.
  const before = process.listenerCount("SIGINT");
  let during: number | undefined;
  await served(t, async () => {
    during ??= process.listenerCount("SIGINT");
  });
  await until(
    () => during !== undefined,
    () => "the round never ran",
  );
  assert.equal(during, before + 1, "serve's SIGINT listener was in place when the first round began");
});
