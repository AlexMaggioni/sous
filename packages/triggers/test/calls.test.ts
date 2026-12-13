// The part's calls (triggers design 10): list, on, off, test, fire and log, as the server hands
// them to answer. test starts nothing and writes nothing; fire sends a delivery through every check
// now, under a fresh id.

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import type { TriggerLogLine, TriggerLogView, TriggerRow, TriggerTest } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";

const FILE = `triggers:
  nightly:
    clock: "0 3 * * *"
    workflow: update-deps
  deploy-hook:
    webhook: { bearer: HOOK_TOKEN }
    when:
      raw.environment: production
    workflow: smoke-test
    inputs:
      service: "{{ raw.service }}"
      owner: "{{ raw.owner.name }}"
    branch: "{{ fields.branch }}"
  ticket:
    connector: ./connectors/tracker
    workflow: implement-ticket
`;

const AT = new Date("2027-01-04T10:00:30.000Z");

/** A delivery to the deploy hook, for the service named. */
const deploy = (id: string, service = "api"): Delivery => ({
  id,
  source: "webhook",
  kind: "webhook",
  title: `Deploy of ${service}`,
  at: "2027-01-04T09:00:00.000Z",
  raw: { environment: "production", service },
});

/** Runs the body on a fresh setup, then closes it. */
async function within(body: (s: Setup) => Promise<void>, yaml = FILE): Promise<void> {
  const s = await setup(triggersPart, yaml, AT);
  try {
    await body(s);
  } finally {
    await s.close();
  }
}

/** The first 03:00 local time after `at`. */
function nextThreeOClock(at: Date): Date {
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate(), 3, 0);
  return day > at ? day : new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1, 3, 0);
}

/** Every file under the home, as relative paths. */
async function filesOf(home: string): Promise<string[]> {
  const entries = await readdir(home, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(home.length + 1))
    .sort();
}

test("list gives each trigger with its source, on or off, and its last log line; on and off switch them", async () => {
  await within(async (s) => {
    const rows = async () => (await s.call("GET", [], { query: { project: s.project } })).json as TriggerRow[];
    assert.deepEqual(
      (await rows()).map((row) => [row.name, row.source, row.on, row.workflow]),
      [
        ["nightly", "clock", false, "update-deps"],
        ["deploy-hook", "webhook", false, "smoke-test"],
        ["ticket", "connector", false, "implement-ticket"],
      ],
    );
    assert.deepEqual(await s.call("POST", ["on"], { body: { project: s.project, all: true } }), { status: 200, json: { names: ["nightly", "deploy-hook", "ticket"] } });
    const on = await rows();
    assert.deepEqual(
      on.map((row) => row.on),
      [true, true, true],
    );
    assert.equal(on[0]!.clock, "0 3 * * *");
    assert.equal(on[0]!.next, nextThreeOClock(AT).toISOString());
    assert.equal(on[1]!.next, undefined, "only a clock has a next minute");
    const onFile = JSON.parse(await readFile(join(s.home, "triggers", "on.json"), "utf8")) as unknown;
    assert.deepEqual(onFile, [
      { project: s.project, trigger: "nightly", at: AT.toISOString() },
      { project: s.project, trigger: "deploy-hook", at: AT.toISOString() },
      { project: s.project, trigger: "ticket", at: AT.toISOString() },
    ]);
    assert.deepEqual(await s.call("POST", ["off"], { body: { project: s.project, names: ["deploy-hook"] } }), { status: 200, json: { names: ["deploy-hook"] } });
    assert.deepEqual(
      (await rows()).map((row) => row.on),
      [true, false, true],
    );
    await s.call("POST", ["fire"], { body: { project: s.project, name: "deploy-hook", delivery: deploy("d-1") } });
    const last = (await rows())[1]!.last;
    assert.equal(last?.outcome, "started");
    assert.match(last?.delivery ?? "", /^d-1~fire-/);
    assert.deepEqual(await s.call("POST", ["off"], { body: { project: s.project, all: true } }), { status: 200, json: { names: ["nightly", "ticket"] } });
  });
});

test("on refuses a name the file lacks, and a file with a problem", async () => {
  await within(async (s) => {
    const unknown = await s.call("POST", ["on"], { body: { project: s.project, names: ["nightly", "weekly"] } });
    assert.equal(unknown.status, 400);
    assert.match((unknown.json as { error: string }).error, /weekly/);
    await s.write(`${FILE}  broken:\n    clock: "0 3 * * *"\n`);
    const broken = await s.call("POST", ["on"], { body: { project: s.project, names: ["nightly"] } });
    assert.equal(broken.status, 400);
    assert.match((broken.json as { error: string }).error, /broken: workflow is missing, and every trigger needs one\./);
    assert.equal((await s.call("POST", ["on"], { body: { project: s.project } })).status, 400, "no name and no all");
  });
});

test("test starts nothing, writes nothing, and names each empty path", async () => {
  await within(async (s) => {
    const before = await filesOf(s.home);
    const answer = await s.call("POST", ["test"], { body: { project: s.project, name: "deploy-hook", delivery: deploy("d-1") } });
    assert.equal(answer.status, 200);
    const shown = answer.json as TriggerTest;
    assert.deepEqual(shown, {
      outcome: "started",
      delivery: deploy("d-1"),
      workflow: "smoke-test",
      inputs: { service: "api", owner: "" },
      remote: "origin",
      title: "deploy-hook: Deploy of api",
      empty: ["raw.owner.name", "fields.branch"],
    });
    const filtered = (await s.call("POST", ["test"], { body: { project: s.project, name: "deploy-hook", delivery: { ...deploy("d-2"), raw: { environment: "staging" } } } })).json as TriggerTest;
    assert.equal(filtered.outcome, "filtered");
    assert.equal(filtered.why, "when raw.environment does not hold.");
    const tick = (await s.call("POST", ["test"], { body: { project: s.project, name: "nightly" } })).json as TriggerTest;
    assert.equal(tick.delivery.id, `nightly@${new Date(Math.floor(AT.getTime() / 60_000) * 60_000).toISOString()}`);
    assert.equal(tick.delivery.kind, "tick");
    assert.equal(s.engine.starts.length, 0);
    assert.deepEqual(await filesOf(s.home), before);
  });
});

test("test and fire refuse a delivery that is not one, and a saved id the trigger lacks", async () => {
  await within(async (s) => {
    const bad = await s.call("POST", ["test"], { body: { project: s.project, name: "deploy-hook", delivery: { id: "d-1" } } });
    assert.equal(bad.status, 400);
    const missing = await s.call("POST", ["fire"], { body: { project: s.project, name: "deploy-hook", delivery: "d-9" } });
    assert.equal(missing.status, 400);
    assert.match((missing.json as { error: string }).error, /d-9/);
    const none = await s.call("POST", ["test"], { body: { project: s.project, name: "deploy-hook" } });
    assert.equal(none.status, 400, "no saved delivery yet");
    const unknown = await s.call("POST", ["test"], { body: { project: s.project, name: "weekly" } });
    assert.equal(unknown.status, 400);
    assert.equal(s.engine.starts.length, 0);
  });
});

test("fire replays a saved delivery by id under a fresh id, and starts a run", async () => {
  await within(async (s) => {
    // A first fire of a whole delivery is not saved; the clock's tick is.
    await s.call("POST", ["on"], { body: { project: s.project, names: ["nightly"] } });
    s.clock.now = new Date(2027, 0, 5, 3, 0, 5);
    await s.part.tick!();
    await waitFor(async () => (await s.log()).length === 1);
    const tickId = `nightly@${new Date(2027, 0, 5, 3, 0).toISOString()}`;
    s.clock.now = new Date(2027, 0, 5, 3, 1, 0);
    const fired = await s.call("POST", ["fire"], { body: { project: s.project, name: "nightly", delivery: tickId } });
    assert.equal(fired.status, 200);
    const line = fired.json as TriggerLogLine;
    assert.equal(line.outcome, "started");
    assert.equal(line.delivery, `${tickId}~fire-${s.clock.now.getTime()}`);
    assert.equal(line.run, "run-2");
    assert.equal(s.engine.starts[1]!.tags!["sous.delivery"], line.delivery);
    assert.equal(JSON.parse(s.engine.starts[1]!.files![0]!.text).id, line.delivery);
    const latest = (await s.call("POST", ["fire"], { body: { project: s.project, name: "nightly" } })).json as TriggerLogLine;
    assert.equal(latest.delivery, `nightly@${new Date(2027, 0, 5, 3, 1).toISOString()}~fire-${s.clock.now.getTime()}`, "a clock with no delivery named takes a tick of the minute now");
    const log = await s.log();
    assert.deepEqual(
      log.map((entry) => entry.outcome),
      ["started", "started", "started"],
    );
  });
});

test("fire still applies the bot and filter checks", async () => {
  await within(async (s) => {
    const bot = (await s.call("POST", ["fire"], { body: { project: s.project, name: "deploy-hook", delivery: { ...deploy("d-1"), actor: { name: "ci", bot: true } } } })).json as TriggerLogLine;
    assert.equal(bot.outcome, "bot");
    const filtered = (await s.call("POST", ["fire"], { body: { project: s.project, name: "deploy-hook", delivery: { ...deploy("d-2"), raw: {} } } })).json as TriggerLogLine;
    assert.equal(filtered.outcome, "filtered");
    assert.equal(filtered.why, "when raw.environment does not hold.");
    assert.equal(s.engine.starts.length, 0);
  });
});

test("log gives the lines newest last, by project or trigger, with a limit, and each run's status now", async () => {
  await within(async (s) => {
    for (const id of ["d-1", "d-2", "d-3"]) await s.call("POST", ["fire"], { body: { project: s.project, name: "deploy-hook", delivery: deploy(id) } });
    await s.call("POST", ["fire"], { body: { project: s.project, name: "nightly" } });
    s.engine.statuses.set("run-1", "done");
    s.engine.statuses.set("run-3", "running");
    const lines = (await s.call("GET", ["log"], { query: { project: s.project } })).json as TriggerLogView[];
    assert.deepEqual(
      lines.map((line) => [line.trigger, line.run, line.status]),
      [
        ["deploy-hook", "run-1", "done"],
        ["deploy-hook", "run-2", "gone"],
        ["deploy-hook", "run-3", "running"],
        ["nightly", "run-4", "gone"],
      ],
    );
    const limited = (await s.call("GET", ["log"], { query: { project: s.project, trigger: "deploy-hook", limit: "2" } })).json as TriggerLogView[];
    assert.deepEqual(
      limited.map((line) => line.run),
      ["run-2", "run-3"],
    );
    const other = (await s.call("GET", ["log"], { query: { project: "/no/such/project" } })).json as TriggerLogView[];
    assert.deepEqual(other, []);
  });
});

test("a trigger whose file has a problem stops, logs the problem once, and fails a doctor check", async () => {
  await within(async (s) => {
    await s.call("POST", ["on"], { body: { project: s.project, names: ["nightly"] } });
    assert.deepEqual(await s.part.checks!(), []);
    await s.write(FILE.replace("workflow: update-deps", "workflow: update-deps\n    poll: 1m"));
    for (const minute of [0, 1, 2]) {
      s.clock.now = new Date(2027, 0, 5, 3, minute, 5);
      await s.part.tick!();
    }
    const log = await s.log();
    assert.deepEqual(log, [{ at: new Date(2027, 0, 5, 3, 0, 5).toISOString(), project: s.project, trigger: "nightly", outcome: "problem", why: "nightly: poll is only for a connector trigger." }]);
    assert.deepEqual(await s.part.checks!(), [{ name: "trigger nightly", state: "failed", text: `${s.project}: nightly: poll is only for a connector trigger.` }]);
    const rows = (await s.call("GET", [], { query: { project: s.project } })).json as TriggerRow[];
    assert.equal(rows[0]!.problem, "nightly: poll is only for a connector trigger.");
    assert.equal(s.engine.starts.length, 0);
    await s.write(FILE);
    s.clock.now = new Date(2027, 0, 5, 3, 3, 5);
    await s.part.tick!();
    assert.deepEqual(await s.part.checks!(), []);
  });
});

test("a trigger removed from the file stops but stays on, and the clock never fires a webhook or connector trigger", async () => {
  await within(async (s) => {
    await s.call("POST", ["on"], { body: { project: s.project, all: true } });
    await s.write(FILE.replace(/ {2}nightly:\n(?: {4}.*\n)+/, ""));
    s.clock.now = new Date(2027, 0, 5, 3, 0, 5);
    await s.part.tick!();
    await s.part.stop();
    assert.equal(s.engine.starts.length, 0);
    const rows = (await s.call("GET", [], { query: { project: s.project } })).json as TriggerRow[];
    assert.deepEqual(
      rows.map((row) => [row.name, row.on]),
      [
        ["deploy-hook", true],
        ["ticket", true],
      ],
    );
    const onFile = JSON.parse(await readFile(join(s.home, "triggers", "on.json"), "utf8")) as Array<{ trigger: string }>;
    assert.deepEqual(
      onFile.map((entry) => entry.trigger).sort(),
      ["deploy-hook", "nightly", "ticket"],
      "only off turns a trigger off (choice 41)",
    );
  });
});

test("an unknown call answers 404", async () => {
  await within(async (s) => {
    assert.equal((await s.call("GET", ["nothing"])).status, 404);
    assert.equal((await s.call("DELETE", ["on"])).status, 404);
    assert.equal((await s.call("GET", [])).status, 400, "list needs a project");
  });
});

/** Waits until the check holds, for up to 5 seconds. */
async function waitFor(check: () => Promise<boolean>): Promise<void> {
  const end = Date.now() + 5000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("The wait ran out.");
    await new Promise((done) => setTimeout(done, 20));
  }
}
