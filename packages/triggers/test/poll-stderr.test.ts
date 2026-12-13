// A connector that fails with no error answer reaches the log with the end of its stderr. A secret
// value there reaches it as ***, even when the cut at the end's first character falls inside it:
// no part of the value reaches the log.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { scriptedFile, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;

/** How much of the end of stderr a failure keeps, as the runner's docstring gives it: 2 KB. */
const TAIL = 2048;

test("a secret across the cut of stderr's end reaches the log as no part of its value", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "noisy" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["noisy"]);
    // The kept end starts after the token's first 6 characters.
    const after = "y".repeat(TAIL - (TOKEN.length - 6));
    await writeFile(join(dir, "stderr-noisy"), `${"x".repeat(5000)}{token}${after}`);
    await tickAt(s, T0);
    await until(async () => (await s.log()).length === 1, "the failure");
    const [line] = await s.log();
    assert.equal(line!.outcome, "error");
    const why = String(line!.why);
    assert.match(why, /exited with code 1 on its poll, with no error answer\. Its stderr ends with: /);
    assert.ok(why.endsWith(after), "the log keeps the end of stderr");
    // The connector's path names the scripted folder, so only the part from stderr is searched.
    const tail = why.slice(why.indexOf("Its stderr ends with: "));
    for (let size = 4; size <= TOKEN.length; size += 1) {
      for (let start = 0; start + size <= TOKEN.length; start += 1) {
        const piece = TOKEN.slice(start, start + size);
        assert.ok(!tail.includes(piece), `the log holds ${piece}, a part of the token`);
      }
    }
  } finally {
    await s.close();
  }
});
