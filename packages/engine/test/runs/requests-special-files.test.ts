// A step can put any kind of file in the requests folder. A worker that read a fifo would wait
// for a writer forever, and one that followed a link would read a file outside the folder. The
// worker serves in a process of its own here, so a hang fails the test instead of stalling it.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUN, answerFile, answerOf, requestFile, requestText, tokenOf, until, writeRequest } from "../helpers/requests.js";
import { setup } from "./fixture.js";
import { requestFiles } from "../../src/runs/store.js";

const SERVER = join(import.meta.dirname, "..", "fixtures", "serve-requests.ts");

describe("special files in the requests folder", () => {
  it("a fifo, a link and an oversized file each run nothing, and the worker still serves and stops", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const outside = mkdtempSync(join(tmpdir(), "sous-requests-outside-"));
    execFileSync("mkfifo", [requestFile(paths, "fifo")]);
    // A signed request outside the folder, and a link to it in the folder.
    const signed = join(outside, "signed.json");
    const signedText = requestText(token, "link", { argv: ["tell", RUN, "hi", "--json"], cwd: projectDir });
    writeFileSync(signed, signedText);
    symlinkSync(signed, requestFile(paths, "link"));
    // A signed request over the size a request may have.
    writeRequest(paths, token, "big", { argv: ["tell", RUN, "--json"], cwd: projectDir, stdin: "x".repeat(1024 * 1024 + 1) });
    const server = spawn(process.execPath, ["--import", "tsx", SERVER, paths.home, RUN, token], { stdio: "ignore", env: process.env });
    let exited: number | null | undefined;
    server.on("exit", (code) => (exited = code));
    try {
      for (const id of ["fifo", "link", "big"]) {
        const answer = await answerOf(paths, id);
        assert.equal(answer.exit, 66, id);
      }
      // The worker reads no word of a file it refuses, so it cannot see a --json there, and gives
      // the refusal on stderr: the same one as a request no session of the run signed.
      writeRequest(paths, tokenOf(), "unsigned", { argv: ["tell", RUN, "hi"], cwd: projectDir });
      const { stdout, stderr, exit } = await answerOf(paths, "unsigned");
      for (const id of ["fifo", "link", "big"]) {
        const answer = await answerOf(paths, id);
        assert.deepEqual({ stdout: answer.stdout, stderr: answer.stderr, exit: answer.exit }, { stdout, stderr, exit }, id);
      }
      writeRequest(paths, token, "good", { argv: ["tell", RUN, "hi"], cwd: projectDir });
      const good = await answerOf(paths, "good");
      assert.deepEqual({ stdout: good.stdout, exit: good.exit }, { stdout: JSON.stringify(["tell", RUN, "hi"]), exit: 0 });
      server.kill("SIGTERM");
      // close() closes the worker's watch of the folder, and on macOS that call holds the
      // worker's thread until FSEvents lets go: up to 18 seconds on a machine at load 90. The
      // test waits for the exit itself, so a worker that never stops still fails after a minute.
      await until(() => exited !== undefined, 60_000);
      assert.equal(exited, 0, "SIGTERM stopped the worker");
      // Each file it refused is gone, the link and not what it points to, and no taken or
      // temporary file is left: only the answers.
      const ids = ["fifo", "link", "big", "unsigned", "good"];
      assert.deepEqual(requestFiles(paths, RUN).sort(), ids.map((id) => answerFile(paths, id)).sort());
      assert.equal(readFileSync(signed, "utf8"), signedText, "the file the link points to is as it was");
    } finally {
      if (exited === undefined) server.kill("SIGKILL");
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
