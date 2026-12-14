// A damaged reports.json that cannot be set aside still gives one error line, which names the file
// and the error's code, and the part goes on following the runs after it.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { dropped, fire, open, recorderFiles, recorderTrigger, runIs, sent, status, tickAt, until } from "./helpers/reports.js";

/** The code this system gives for renaming a file over a folder that holds a file. */
function renameCode(): string {
  const folder = mkdtempSync(join(tmpdir(), "sous-rename-"));
  writeFileSync(join(folder, "file"), "");
  mkdirSync(join(folder, "folder"));
  writeFileSync(join(folder, "folder", "inside"), "");
  try {
    renameSync(join(folder, "file"), join(folder, "folder"));
    return "none";
  } catch (error) {
    return String((error as NodeJS.ErrnoException).code);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

test("a damaged reports.json that cannot be set aside gives one error line with the file and the code", async () => {
  const code = renameCode();
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const triggers = join(s.home, "triggers");
    mkdirSync(join(triggers, "reports.json.damaged"), { recursive: true });
    writeFileSync(join(triggers, "reports.json.damaged", "older"), "");
    writeFileSync(join(triggers, "reports.json"), '{ "runs": [ { "run": "run-');
    await tickAt(s, 0);
    const errors = (await s.log()).filter((line) => line.outcome === "error");
    assert.equal(errors.length, 1, JSON.stringify(errors));
    assert.match(String(errors[0]!.why), /reports\.json\.damaged/);
    assert.match(String(errors[0]!.why), new RegExp(`\\(${code}\\)`));
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "done", status(1, "done"));
    await tickAt(s, 3000);
    await until("two reports", () => sent(files).length === 2);
    await dropped(s, run);
    assert.equal((await s.log()).filter((line) => line.outcome === "error").length, 1);
  } finally {
    await s.close();
  }
});
