// The doctor's secrets check of each trigger that is on (design 8.8, choice 37): each secret its
// file names is in the home's secrets.env. That is the trigger's `secrets`, its report's `secrets`,
// and its webhook's proof secret. A missing or empty one fails with its name and the file's path,
// never a value. A trigger that is off, or names no secret, gets no secrets check.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { DoctorCheck } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { STAND_IN } from "./helpers/stand-in.js";

const AT = new Date("2027-01-04T10:00:30.000Z");

const FILE = `triggers:
  ticket:
    connector: "${STAND_IN}"
    secrets: [ALPHA_TOKEN]
    workflow: implement-ticket
    report:
      to: source
      secrets: [BETA_TOKEN]
  hook:
    webhook: { signature: HOOK_SIGNING }
    workflow: implement-ticket
  plain:
    connector: "${STAND_IN}"
    workflow: implement-ticket
  idle:
    connector: "${STAND_IN}"
    secrets: [IDLE_TOKEN]
    workflow: implement-ticket
`;

/** Turns on ticket, hook and plain, writes `secrets` (when given) as secrets.env, and runs the body with the checks. */
async function checksWith(secrets: string | undefined, body: (checks: DoctorCheck[], s: Setup) => void, prepare?: (s: Setup) => void): Promise<void> {
  const s = await setup((given) => triggersPart(given), FILE, AT);
  try {
    const turned = await s.call("POST", ["on"], { body: { project: s.project, names: ["ticket", "hook", "plain"] } });
    assert.equal(turned.status, 200, JSON.stringify(turned.json));
    if (secrets !== undefined) await s.secrets(secrets);
    prepare?.(s);
    body(await s.part.checks!(), s);
  } finally {
    await s.close();
  }
}

/** The secrets check of a trigger, which must be one. */
function secretsCheck(checks: DoctorCheck[], trigger: string): DoctorCheck {
  const found = checks.filter((check) => check.name === `trigger ${trigger} secrets`);
  assert.equal(found.length, 1, JSON.stringify(checks));
  return found[0]!;
}

test("the secrets check passes when secrets.env holds each secret a trigger names, and a trigger that names none or is off gets none", async () => {
  await checksWith("ALPHA_TOKEN=alpha-value\nBETA_TOKEN=beta-value\nHOOK_SIGNING=hook-value\n", (checks) => {
    assert.deepEqual(secretsCheck(checks, "ticket"), { name: "trigger ticket secrets", state: "ok", text: "ok" });
    assert.deepEqual(secretsCheck(checks, "hook"), { name: "trigger hook secrets", state: "ok", text: "ok" });
    const names = checks.map((check) => check.name);
    assert.equal(names.includes("trigger plain secrets"), false, JSON.stringify(names));
    assert.equal(
      names.some((name) => name.includes("idle")),
      false,
      JSON.stringify(names),
    );
  });
});

test("the secrets check names each missing secret and the file, and never a value", async () => {
  await checksWith("ALPHA_TOKEN=alpha-value-7f3c\nHOOK_SIGNING=\n", (checks, s) => {
    const ticket = secretsCheck(checks, "ticket");
    assert.equal(ticket.state, "failed");
    assert.ok(ticket.text.startsWith(`${s.project}: `), ticket.text);
    assert.ok(ticket.text.includes("BETA_TOKEN"), ticket.text);
    assert.equal(ticket.text.includes("ALPHA_TOKEN"), false, ticket.text);
    assert.ok(ticket.text.includes(join(s.home, "secrets.env")), ticket.text);
    const hook = secretsCheck(checks, "hook");
    assert.equal(hook.state, "failed");
    assert.ok(hook.text.includes("HOOK_SIGNING"), hook.text);
    assert.ok(hook.text.includes(join(s.home, "secrets.env")), hook.text);
    for (const check of checks) assert.equal(check.text.includes("alpha-value-7f3c"), false, check.text);
  });
});

test("the secrets check names every secret of a trigger when the home has no secrets.env", async () => {
  await checksWith(undefined, (checks, s) => {
    const ticket = secretsCheck(checks, "ticket");
    assert.equal(ticket.state, "failed");
    for (const name of ["ALPHA_TOKEN", "BETA_TOKEN", join(s.home, "secrets.env")]) assert.ok(ticket.text.includes(name), ticket.text);
  });
});

test("the secrets check fails with the file's path when secrets.env cannot be read", async () => {
  await checksWith(
    undefined,
    (checks, s) => {
      const ticket = secretsCheck(checks, "ticket");
      assert.equal(ticket.state, "failed");
      assert.ok(ticket.text.includes(join(s.home, "secrets.env")), ticket.text);
    },
    (s) => mkdirSync(join(s.home, "secrets.env"), { recursive: true }),
  );
});
