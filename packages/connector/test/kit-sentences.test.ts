// The kit's sentence for each way a program's call can fail, the environment it gives the program
// and the folder it runs it in. The fixture misbehave fails its poll the way settings.mode says.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runKit } from "../src/kit.js";
import { caseOf, fixture, recordingsOf, tempFolder } from "./helpers/kit.js";

/** The sentences of the one poll case the kit ran with these settings. */
async function sentencesOf(settings: Record<string, unknown>): Promise<string[]> {
  const recordings = recordingsOf({
    "01-poll.json": { verb: "poll", settings, secrets: { TRACKER_TOKEN: "t" }, cursor: null, exchanges: [], expect: { deliveries: [] } },
  });
  const report = await runKit({ folder: fixture("misbehave"), recordings, timeoutMs: 20_000 });
  return caseOf(report, "01-poll.json").sentences;
}

const PREFIX = "01-poll.json, checks 2 and 4: The connector's poll";

test("a program stopped by a signal fails with the signal and the end of its stderr", async () => {
  const sentences = await sentencesOf({ mode: "signal" });
  assert.ok(sentences.includes(`${PREFIX} was stopped by SIGKILL and wrote no answer. Its stderr ends: dying now`), JSON.stringify(sentences, null, 2));
});

test("stdout that is not JSON fails with the start of what the program wrote", async () => {
  const sentences = await sentencesOf({ mode: "not-json" });
  assert.ok(sentences.includes(`${PREFIX} wrote an answer that is not JSON: hello there`), JSON.stringify(sentences, null, 2));
});

test("an error answer with exit code 0 fails with its own sentence", async () => {
  const sentences = await sentencesOf({ mode: "error-zero" });
  const sentence = `${PREFIX} answered an error and exited with 0. A program that fails exits with another code. The error: The token is wrong.`;
  assert.ok(sentences.includes(sentence), JSON.stringify(sentences, null, 2));
});

test("an answer with an exit code other than 0 fails, and quotes the end of stderr", async () => {
  const sentences = await sentencesOf({ mode: "json-nonzero" });
  const sentence = `${PREFIX} exited with code 2. A program exits with 0 when it answers, and with another code and { "error" } when it fails. Its stderr ends: oops`;
  assert.ok(sentences.includes(sentence), JSON.stringify(sentences, null, 2));
});

test("a failure quotes the last 400 characters of a long stderr", async () => {
  const stderr = `HEAD${"y".repeat(1000)}END`;
  const sentences = await sentencesOf({ mode: "long-stderr", stderr });
  const sentence = `${PREFIX} exited with code 4 and wrote no answer. Its stderr ends: ${stderr.slice(-400)}`;
  assert.ok(sentences.includes(sentence), JSON.stringify(sentences, null, 2));
});

test("the program gets PATH, HOME, TMPDIR, LANG and the case's secrets, and runs in its folder", async () => {
  const out = join(tempFolder(), "seen.json");
  process.env.SOUS_KIT_TEST_ONLY = "not for the program";
  try {
    const sentences = await sentencesOf({ out });
    assert.deepEqual(sentences, []);
  } finally {
    delete process.env.SOUS_KIT_TEST_ONLY;
  }
  const seen = JSON.parse(readFileSync(out, "utf8")) as { names: string[]; cwd: string };
  // macOS adds __CF_USER_TEXT_ENCODING to every node process as it starts, even under `env -i`.
  const names = seen.names.filter((name) => !(process.platform === "darwin" && name === "__CF_USER_TEXT_ENCODING"));
  const passed = ["PATH", "HOME", "TMPDIR", "LANG"].filter((name) => process.env[name] !== undefined);
  assert.deepEqual(names.sort(), [...passed, "TRACKER_TOKEN"].sort());
  assert.equal(seen.cwd, fixture("misbehave").replace(/\/$/, ""));
});
