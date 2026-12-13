// A report whose secrets cannot be read fails like any failed report: an error line with the
// sentence that names secrets.env, and another try on the usual schedule.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { SECRETS, dropped, fire, iso, open, recorderFiles, recorderTrigger, runIs, sent, status, tickAt, until } from "./helpers/reports.js";

test("a secrets.env that cannot be read fails the report with its problem, and the next try sends it", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  const secrets = join(s.home, "secrets.env");
  try {
    rmSync(secrets);
    mkdirSync(secrets);
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "done", status(1, "done"));
    await tickAt(s, 0);
    const failed = await until("an error line", async () => (await s.log()).find((line) => line.outcome === "error"));
    assert.equal(failed.run, run);
    assert.match(String(failed.why), /secrets\.env cannot be read \(EISDIR\)/);
    assert.match(String(failed.why), new RegExp(`tries the started report again at ${iso(10_000).replace(/\./g, "\\.")}`));
    assert.deepEqual(sent(files), []);
    rmSync(secrets, { recursive: true });
    writeFileSync(secrets, Object.entries(SECRETS).map(([name, value]) => `${name}=${value}\n`).join(""));
    await tickAt(s, 10_000);
    await until("both reports", () => sent(files).length === 2);
    await dropped(s, run);
    assert.deepEqual(
      sent(files).map((one) => one.status),
      ["started", "done"],
    );
  } finally {
    await s.close();
  }
});
