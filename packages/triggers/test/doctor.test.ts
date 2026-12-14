// The doctor's checks of the triggers that are on (design 8.8): each trigger's connector answers
// describe within a short limit. A trigger that is off gets no check.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { DoctorCheck } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { STAND_IN, tempFolder } from "./helpers/stand-in.js";

const AT = new Date("2027-01-04T10:00:30.000Z");

/** A connector folder whose entry is the program `program`. */
function connectorFolder(program: string): string {
  const folder = tempFolder();
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "doctor-test", type: "module", sousConnector: "main.mjs" }));
  writeFileSync(join(folder, "main.mjs"), program);
  return folder;
}

/** A trigger file with the trigger `ticket` on the connector `connector`, and `idle`, which stays off. */
const fileOf = (connector: string) => `triggers:
  ticket:
    connector: "${connector}"
    workflow: implement-ticket
  idle:
    connector: "${connector}"
    workflow: implement-ticket
`;

interface Options {
  describeLimitMs?: number;
  /** Writes on.json by hand, as a machine whose connector folder went away would have it. */
  byHand?: boolean;
}

/** Turns `ticket` on in a fresh setup, runs the body with the part's checks, then closes it. */
async function checksOf(connector: string, body: (checks: DoctorCheck[], s: Setup) => void, options: Options = {}): Promise<void> {
  const s = await setup((given) => triggersPart({ ...given, describeLimitMs: options.describeLimitMs }), fileOf(connector), AT);
  try {
    if (options.byHand) {
      mkdirSync(join(s.home, "triggers"), { recursive: true });
      writeFileSync(join(s.home, "triggers", "on.json"), JSON.stringify([{ project: s.project, trigger: "ticket", at: AT.toISOString() }]));
    } else {
      const turned = await s.call("POST", ["on"], { body: { project: s.project, names: ["ticket"] } });
      assert.equal(turned.status, 200, JSON.stringify(turned.json));
    }
    body(await s.part.checks!(), s);
  } finally {
    await s.close();
  }
}

/** The connector check of a trigger, which must be one. */
function connectorCheck(checks: DoctorCheck[], trigger: string): DoctorCheck {
  const found = checks.filter((check) => check.name === `trigger ${trigger} connector`);
  assert.equal(found.length, 1, JSON.stringify(checks));
  return found[0]!;
}

test("the describe check passes for the stand-in connector, and a trigger that is off gets no check", async () => {
  await checksOf(STAND_IN, (checks) => {
    assert.deepEqual(connectorCheck(checks, "ticket"), { name: "trigger ticket connector", state: "ok", text: "ok" });
    assert.equal(
      checks.some((check) => check.name.includes("idle")),
      false,
    );
  });
});

test("the describe check fails for a connector that hangs, within the limit", async () => {
  const started = Date.now();
  await checksOf(
    connectorFolder("setInterval(() => {}, 1000);\n"),
    (checks) => {
      const check = connectorCheck(checks, "ticket");
      assert.equal(check.state, "failed");
      assert.match(check.text, /did not answer its describe within/);
    },
    { describeLimitMs: 500 },
  );
  assert.ok(Date.now() - started < 10_000);
});

test("the describe check fails for a connector that errs, with its sentence", async () => {
  const program = `process.stdout.write(JSON.stringify({ error: "The service refused the token." }) + "\\n", () => process.exit(1));\n`;
  await checksOf(connectorFolder(program), (checks) => {
    const check = connectorCheck(checks, "ticket");
    assert.equal(check.state, "failed");
    assert.match(check.text, /The service refused the token\./);
  });
});

test("the describe check fails for an npm connector that is not installed, with the not-installed sentence", async () => {
  await checksOf(
    "sous-test-connector@1.2.3",
    (checks, s) => {
      const check = connectorCheck(checks, "ticket");
      assert.equal(check.state, "failed");
      assert.match(check.text, /is not installed/);
      assert.match(check.text, /sous trigger on ticket/);
      assert.ok(check.text.includes(s.project), check.text);
    },
    { byHand: true },
  );
});
