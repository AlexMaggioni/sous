// When secrets.env cannot be read, the doctor's secrets check of a trigger that is on fails with the
// secrets reader's problem sentence, which names the file, after the project folder.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { readSecrets } from "../src/home.js";
import { setup } from "./helpers/part.js";
import { STAND_IN } from "./helpers/stand-in.js";

const AT = new Date("2027-01-04T10:00:30.000Z");

const FILE = `triggers:
  ticket:
    connector: "${STAND_IN}"
    secrets: [ALPHA_TOKEN]
    workflow: implement-ticket
`;

test("the secrets check fails with the reader's problem sentence when secrets.env cannot be read", async () => {
  const s = await setup((given) => triggersPart(given), FILE, AT);
  try {
    const turned = await s.call("POST", ["on"], { body: { project: s.project, names: ["ticket"] } });
    assert.equal(turned.status, 200, JSON.stringify(turned.json));
    mkdirSync(join(s.home, "secrets.env"), { recursive: true });
    const read = readSecrets(s.home);
    assert.ok("problem" in read, JSON.stringify(read));
    assert.ok(read.problem.includes(join(s.home, "secrets.env")), read.problem);
    const checks = await s.part.checks!();
    const found = checks.filter((check) => check.name === "trigger ticket secrets");
    assert.deepEqual(found, [{ name: "trigger ticket secrets", state: "failed", text: `${s.project}: ${read.problem}` }]);
  } finally {
    await s.close();
  }
});
