// sous service as a command: main.ts dispatches install, uninstall and status to service.ts, and
// refuses another word. A folder of stand-in launchctl and systemctl scripts comes first on the
// PATH of each sous the test starts, so no call reaches a real one. No test here installs.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { writeState } from "../src/store.js";
import { world, type World } from "./helpers/world.js";

/** A stand-ins folder in the world, and the env that puts it first on PATH. Each stand-in logs its call and exits 0. */
function standIns(w: World): { env: Record<string, string>; calls(): string[] } {
  const bin = join(w.dir, "stand-ins");
  mkdirSync(bin);
  const log = join(w.dir, "stand-ins.log");
  for (const tool of ["launchctl", "systemctl"]) {
    writeFileSync(join(bin, tool), `#!/bin/sh\nprintf '%s\\n' "${tool} $*" >> '${log}'\nexit 0\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  return {
    env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` },
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []),
  };
}

test("sous service with a word other than install, uninstall or status exits 2 with the usage line", async (t) => {
  const w = world(t);
  const s = standIns(w);
  for (const args of [["bogus"], [], ["status", "extra"]]) {
    const result = await w.sousWith({ env: s.env }, "service", ...args);
    assert.equal(result.code, 2, `sous service ${args.join(" ")}: ${result.stdout}${result.stderr}`);
    assert.equal(result.stderr, "sous: sous service takes install, uninstall or status.\n");
    assert.equal(result.stdout, "");
  }
  assert.deepEqual(s.calls(), [], "nothing ran");
});

test("sous help names sous service install", async (t) => {
  const w = world(t);
  const help = await w.sous("help");
  assert.equal(help.code, 0, help.stderr);
  assert.match(help.stdout, /sous service install/);
});

test("sous service status --json says no service is installed, reads the world's home, and asks the stand-in whether it runs", async (t) => {
  const w = world(t);
  const s = standIns(w);
  writeState(join(w.home, "serve.json"), { pid: 4242, url: "http://127.0.0.1:4318", beat: new Date().toISOString() });
  const result = await w.sousWith({ env: s.env }, "service", "status", "--json");
  assert.equal(result.code, 0, result.stderr);
  const status = JSON.parse(result.stdout) as Record<string, unknown>;
  assert.equal(status.installed, false);
  assert.equal(status.path, null);
  assert.equal(status.running, false);
  assert.equal(status.awake, true, "the serve.json of SOUS_HOME");
  assert.equal(status.url, "http://127.0.0.1:4318");
  const ask = process.platform === "darwin" ? new RegExp(`^launchctl print gui/${process.getuid!()}/run\\.sous\\.serve$`) : /^systemctl --user is-active sous-serve\.service$/;
  assert.equal(s.calls().length, 1, s.calls().join("\n"));
  assert.match(s.calls()[0]!, ask);
});
