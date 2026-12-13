// What a connector trigger's webhook answers when receive cannot take it: a failed call or a
// secrets.env that does not read answers 503 with an `error` line (choice 29), and so does a
// connector that has no receive. One receive runs at a time per trigger, in the trigger's lane.

import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const SECRET = "receiver-secret-4d2b";
const RECEIVER = fileURLToPath(new URL("./fixtures/receiver", import.meta.url));
const POLL_ONLY = fileURLToPath(new URL("./fixtures/poll-only", import.meta.url));

/** The answer of an address that matches no trigger, which a 404 refusal gives too. */
const NO_HOOK = { status: 404, json: { error: "No trigger takes this hook." } };

/** A trigger file with one receiving trigger, `hooked`, of the connector `connector`. */
function receiverFile(dir: string, mode: string, connector = RECEIVER, secrets = ["RECEIVER_SECRET"]): string {
  return `triggers:
  hooked:
    connector: ${JSON.stringify(connector)}
    settings: ${JSON.stringify({ dir, mode })}
    secrets: ${JSON.stringify(secrets)}
    workflow: build
`;
}

async function turnOn(s: Setup): Promise<void> {
  assert.deepEqual(await s.call("POST", ["on"], { body: { project: s.project, names: ["hooked"] } }), { status: 200, json: { names: ["hooked"] } });
}

const send = (s: Setup) => s.hook([s.hash, "hooked"], { body: JSON.stringify({ ids: ["one"] }) });

/** The receive calls the fixture logged in `dir`. */
async function calls(dir: string): Promise<string[]> {
  const text = await readFile(join(dir, "calls.log"), "utf8").catch(() => "");
  return text.split("\n").filter(Boolean);
}

test("a receive that fails answers 503 with an error line, and neither holds the secret", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, receiverFile(dir, "fail"), T0);
  await s.secrets(`RECEIVER_SECRET=${SECRET}\n`);
  try {
    await turnOn(s);
    const answer = await send(s);
    assert.equal(answer.status, 503);
    assert.equal((answer.json as { outcome?: string }).outcome, "error");
    assert.ok(!JSON.stringify(answer.json).includes(SECRET), JSON.stringify(answer.json));
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["error"]);
    assert.match(String(lines[0]!.why), /The service refused \*\*\*\./);
    assert.ok(!String(lines[0]!.why).includes(SECRET));
    assert.equal(s.engine.starts.length, 0);
  } finally {
    await s.close();
  }
});

test("a receive that refuses with the secret in its why logs it as ***", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, receiverFile(dir, "refuse"), T0);
  await s.secrets(`RECEIVER_SECRET=${SECRET}\n`);
  try {
    await turnOn(s);
    assert.deepEqual(await send(s), { status: 401, json: { outcome: "refused" } });
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["refused"]);
    assert.match(String(lines[0]!.why), /The proof is not \*\*\*\./);
  } finally {
    await s.close();
  }
});

test("a secrets.env that cannot be read answers 503 with an error line that names the file", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, receiverFile(dir, "accept"), T0);
  const file = join(s.home, "secrets.env");
  try {
    await turnOn(s);
    await mkdir(file, { recursive: true });
    const answer = await send(s);
    assert.equal(answer.status, 503);
    assert.equal((answer.json as { outcome?: string }).outcome, "error");
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["error"]);
    assert.ok(String(lines[0]!.why).includes(file), String(lines[0]!.why));
    assert.deepEqual(await calls(dir), []);
  } finally {
    await rm(file, { recursive: true, force: true });
    await s.close();
  }
});

test("a secret the trigger names and secrets.env lacks answers 503 with an error line that names it", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, receiverFile(dir, "accept"), T0);
  await s.secrets("OTHER=1\n");
  try {
    await turnOn(s);
    assert.equal((await send(s)).status, 503);
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["error"]);
    assert.match(String(lines[0]!.why), /RECEIVER_SECRET/);
  } finally {
    await s.close();
  }
});

test("a connector folder with a problem answers 503 with an error line that names the problem", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, receiverFile(dir, "accept", join(dir, "missing")), T0);
  await s.secrets(`RECEIVER_SECRET=${SECRET}\n`);
  try {
    await turnOn(s);
    assert.equal((await send(s)).status, 503);
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["error"]);
    assert.ok(String(lines[0]!.why).includes(join(dir, "missing")), String(lines[0]!.why));
  } finally {
    await s.close();
  }
});

test("a connector trigger whose connector has no receive answers 503 with the connector's error line", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, receiverFile(dir, "accept", POLL_ONLY, []), T0);
  try {
    await turnOn(s);
    const answer = await send(s);
    assert.equal(answer.status, 503);
    assert.equal((answer.json as { outcome?: string }).outcome, "error");
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["error"]);
    assert.match(String(lines[0]!.why), /has no verb receive/);
    assert.equal(s.engine.starts.length, 0);
  } finally {
    await s.close();
  }
});

test("two webhooks of one trigger at once call receive one at a time", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, receiverFile(dir, "accept"), T0);
  await s.secrets(`RECEIVER_SECRET=${SECRET}\n`);
  try {
    await turnOn(s);
    await writeFile(join(dir, "hold"), "");
    const first = s.hook([s.hash, "hooked"], { body: JSON.stringify({ ids: ["one"] }) });
    const second = s.hook([s.hash, "hooked"], { body: JSON.stringify({ ids: ["two"] }) });
    await until(async () => (await calls(dir)).length >= 1, "the first receive");
    // Long enough for a second receive's process to start and log, were it not held back.
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal((await calls(dir)).length, 1);
    await rm(join(dir, "hold"));
    const answers = await Promise.all([first, second]);
    assert.deepEqual(answers.map((answer) => answer.status), [202, 202]);
    // Two receives at once would log start, start, end, end.
    assert.deepEqual(await calls(dir), ["start", "end", "start", "end"]);
  } finally {
    await rm(join(dir, "hold"), { force: true });
    await s.close();
  }
});

test("a trigger turned off while its receive is under way takes none of its deliveries", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, receiverFile(dir, "accept"), T0);
  await s.secrets(`RECEIVER_SECRET=${SECRET}\n`);
  try {
    await turnOn(s);
    await writeFile(join(dir, "hold"), "");
    const answer = send(s);
    await until(async () => (await calls(dir)).length === 1, "the receive");
    await s.call("POST", ["off"], { body: { project: s.project, names: ["hooked"] } });
    await rm(join(dir, "hold"));
    assert.deepEqual(await answer, NO_HOOK);
    assert.equal(s.engine.starts.length, 0);
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["refused"]);
  } finally {
    await rm(join(dir, "hold"), { force: true });
    await s.close();
  }
});
