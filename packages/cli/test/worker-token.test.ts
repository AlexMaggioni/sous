// `sous _worker <run> start|resume` starts a run's worker. sous starts it for a run itself, and a
// step's token never reaches it: from a step's shell it is refused with outside_grant before any
// worker starts, so a step cannot start or resume a run outside its grant.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { logFile } from "@sous-run/engine";
import { cliFile } from "../src/cli.js";
import { RUN_B, world } from "./helpers/step-world.js";

const DROPPED = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "SOUS_SANDBOXED", "SOUS_TRACE_CALLS", "NODE_TEST_CONTEXT"];

describe("sous _worker from a step's shell", () => {
  for (const mode of ["start", "resume"]) {
    it(`refuses _worker ${mode} with outside_grant, and starts no worker`, () => {
      const { paths, token } = world();
      // A worker that starts in spite of the refusal finds no program to run.
      const config = existsSync(paths.config) ? (JSON.parse(readFileSync(paths.config, "utf8")) as Record<string, unknown>) : {};
      writeFileSync(paths.config, JSON.stringify({ ...config, claudePath: join(paths.home, "no-claude"), codexPath: join(paths.home, "no-codex") }));
      const recordFile = join(paths.records, `${RUN_B}.json`);
      const before = readFileSync(recordFile, "utf8");
      const env: NodeJS.ProcessEnv = { ...process.env };
      for (const name of DROPPED) delete env[name];
      Object.assign(env, { SOUS_HOME: paths.home, SOUS_SESSION_TOKEN: token });
      const got = spawnSync(process.execPath, [cliFile(), "_worker", RUN_B, mode], { env, encoding: "utf8", timeout: 30_000 });
      assert.equal(got.status, 66, `${got.stdout}\n${got.stderr}`);
      assert.match(got.stdout + got.stderr, /outside_grant|may not run sous _worker/, `${got.stdout}\n${got.stderr}`);
      assert.equal(readFileSync(recordFile, "utf8"), before, "the run's record is as it was");
      assert.equal(existsSync(logFile(paths, RUN_B)), false, "no worker wrote the run's log");
    });
  }
});
