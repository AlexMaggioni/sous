// Every step can write into the requests folder, so a step can plant a symbolic link at a name the
// worker writes to. The worker never writes through one.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveRequests } from "../../src/runs/requests.js";
import { RUN, answerFile, fakeCli, requestFile, sha256, tokenOf, until, writeRequest, type Answer } from "../helpers/requests.js";
import { setup } from "./fixture.js";

describe("the worker's answer and a planted link", () => {
  it("a symbolic link at any name the worker writes leaves the file it points to as it was", async () => {
    const { paths, projectDir } = setup({});
    const outside = mkdtempSync(join(tmpdir(), "sous-requests-victim-"));
    const victim = join(outside, "victim.txt");
    writeFileSync(victim, "the person's file\n", { mode: 0o644 });
    const answer = answerFile(paths, "a1");
    // The temporary name a fixed scheme would give, the answer itself, and the taken request.
    for (const name of [`${answer}.${process.pid}.tmp`, answer, `${requestFile(paths, "a1")}.taken`]) symlinkSync(victim, name);
    const token = tokenOf();
    const { runCli } = fakeCli();
    writeRequest(paths, token, "a1", { argv: ["tell", RUN, "hi"], cwd: projectDir });
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => false, runCli, env: {} });
    try {
      // The link at the answer's own name stands until the worker's answer takes its place.
      await until(() => lstatSync(answer).isFile());
      assert.equal(lstatSync(answer).isFile(), true, "the answer is a file of its own");
      assert.equal((JSON.parse(readFileSync(answer, "utf8")) as Answer).exit, 3);
      assert.equal(readFileSync(victim, "utf8"), "the person's file\n");
      assert.equal(statSync(victim).mode & 0o777, 0o644);
    } finally {
      await served.close();
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
