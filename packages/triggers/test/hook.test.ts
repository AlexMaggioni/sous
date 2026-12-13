// The webhook (triggers design 4.2 and 4.4): a POST to /hooks/<project>/<trigger> proves its sender
// with a named secret of ~/.sous/secrets.env, by bearer, token or signature, compared in constant
// time. The table of 4.2 gives each answer and its log line. `map` fills the delivery from the
// headers and the parsed body, and the delivery then goes through bot, duplicate and filtered to
// the run request, one at a time per trigger. The tests call the part's hook as the server does.

import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { TriggerRow } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { readTriggerFile } from "../src/file.js";
import { setup, type Setup } from "./helpers/part.js";

const BEARER = "bearer-7f3a9c";
const TOKEN = "token-51d2e8";
const SIGNING = "signing-key-0b44";
const VALUES = [BEARER, TOKEN, SIGNING];

/** The secrets file, in each form the engine's env files take. */
const SECRETS = `# The secrets of the hooks.
HOOK_BEARER=${BEARER}
export HOOK_TOKEN="${TOKEN}"

HOOK_SIGNING = '${SIGNING}'
`;

const FILE = `triggers:
  by-bearer:
    webhook: { bearer: HOOK_BEARER }
    workflow: deploy
    inputs:
      service: "{{ raw.service }}"
  by-token:
    webhook: { token: HOOK_TOKEN }
    workflow: deploy
  by-signature:
    webhook: { signature: HOOK_SIGNING }
    workflow: deploy
  by-header:
    webhook: { signature: HOOK_SIGNING, header: X-Hub-Signature, prefix: "v1=" }
    workflow: deploy
  mapped:
    webhook: { bearer: HOOK_BEARER }
    map:
      id: "{{ raw.delivery }}"
      item: "{{ raw.item }}"
      kind: "{{ headers.x-event }}"
      title: "Deploy of {{ raw.service }}"
      body: "{{ raw.notes }}"
      link: "{{ raw.url }}"
      at: "{{ raw.when }}"
      actor.name: "{{ raw.sender.login }}"
      actor.bot: "{{ raw.sender.bot }}"
      labels: "{{ raw.labels }}"
      fields.environment: "{{ raw.environment }}"
      fields.count: "{{ raw.count }}"
    when:
      fields.environment: production
    workflow: deploy
  left-off:
    webhook: { bearer: HOOK_BEARER }
    workflow: deploy
  nightly:
    clock: "0 3 * * *"
    workflow: deploy
  polled:
    connector: ./tracker
    poll: 1m
    workflow: deploy
`;

const ON = ["by-bearer", "by-token", "by-signature", "by-header", "mapped", "nightly", "polled"];
const AT = new Date("2027-01-04T10:00:30.000Z");

/** Runs the body on a fresh setup with the secrets and every trigger of ON turned on, then closes it. */
async function within(body: (s: Setup) => Promise<void>): Promise<void> {
  const s = await setup(triggersPart, FILE, AT);
  try {
    await s.secrets(SECRETS);
    assert.deepEqual(await s.call("POST", ["on"], { body: { project: s.project, names: ON } }), { status: 200, json: { names: ON } });
    await body(s);
  } finally {
    await s.close();
  }
}

const hmac = (key: string, body: string) => createHmac("sha256", key).update(body).digest("hex");
const sha256 = (body: string) => createHash("sha256").update(body).digest("hex");
const bearer = (value = BEARER) => ({ headers: { authorization: `Bearer ${value}` } });

/** A request of the hook, as the helper sends it. */
type Sent = NonNullable<Parameters<Setup["hook"]>[1]>;

/** A request with one header. */
const header = (name: string, value: string): Sent => ({ headers: { [name]: value } });

/** A trigger of each proof: the request that proves the sender of `body`, and requests that do not. */
const PROOFS: { trigger: string; secret: string; right: (body: string) => Sent; wrong: (body: string) => Sent[] }[] = [
  {
    trigger: "by-bearer",
    secret: "HOOK_BEARER",
    right: () => bearer(),
    wrong: () => [bearer("bearer-7f3a9d"), bearer("short"), { headers: { authorization: BEARER } }, { query: { token: BEARER } }, {}],
  },
  {
    trigger: "by-token",
    secret: "HOOK_TOKEN",
    right: () => ({ query: { token: TOKEN } }),
    wrong: () => [{ query: { token: "token-51d2e9" } }, { query: { token: "t" } }, { headers: { authorization: `Bearer ${TOKEN}` } }, {}],
  },
  {
    trigger: "by-signature",
    secret: "HOOK_SIGNING",
    right: (body) => header("X-Signature-256", `sha256=${hmac(SIGNING, body)}`),
    wrong: (body) => [
      header("X-Signature-256", `sha256=${hmac("signing-key-0b45", body)}`),
      header("X-Signature-256", `sha256=${hmac(SIGNING, `${body} `)}`),
      header("X-Signature-256", hmac(SIGNING, body)),
      header("X-Hub-Signature", `sha256=${hmac(SIGNING, body)}`),
      {},
    ],
  },
  {
    trigger: "by-header",
    secret: "HOOK_SIGNING",
    right: (body) => header("X-Hub-Signature", `v1=${hmac(SIGNING, body)}`),
    wrong: (body) => [
      header("X-Hub-Signature", `sha256=${hmac(SIGNING, body)}`),
      header("X-Signature-256", `v1=${hmac(SIGNING, body)}`),
      header("X-Hub-Signature", `v1=${hmac(TOKEN, body)}`),
      {},
    ],
  },
];

/** Waits until `check` holds, for 5 seconds at most. */
async function until(what: string, check: () => boolean): Promise<void> {
  const end = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > end) assert.fail(`Waited 5 seconds for ${what}.`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

test("each proof passes with the right secret, and a wrong or missing proof or a secret the file lacks answers 401, logged refused", async () => {
  await within(async (s) => {
    let sent = 0;
    for (const proof of PROOFS) {
      const body = JSON.stringify({ service: "api", n: (sent += 1) });
      const right = await s.hook([s.hash, proof.trigger], { ...proof.right(body), body });
      assert.deepEqual(right, { status: 202, json: { outcome: "started", run: `run-${s.engine.starts.length}` } }, `${proof.trigger} with the right proof`);

      for (const wrong of proof.wrong(body)) {
        const before = (await s.log()).length;
        const answer = await s.hook([s.hash, proof.trigger], { ...wrong, body: JSON.stringify({ n: (sent += 1) }) });
        assert.equal(answer.status, 401, `${proof.trigger} with ${JSON.stringify(wrong)}`);
        assert.equal((answer.json as { outcome?: unknown }).outcome, "refused");
        const lines = (await s.log()).slice(before);
        assert.equal(lines.length, 1, "one log line");
        assert.deepEqual([lines[0]!.outcome, lines[0]!.trigger, lines[0]!.project, lines[0]!.delivery], ["refused", proof.trigger, s.project, undefined]);
        assert.match(String(lines[0]!.why), /^[A-Z].*\.$/, "the line says why, in a sentence");
      }

      await s.secrets(SECRETS.split("\n").filter((line) => !line.includes(proof.secret)).join("\n"));
      const before = (await s.log()).length;
      const missing = await s.hook([s.hash, proof.trigger], { ...proof.right(body), body: JSON.stringify({ n: (sent += 1) }) });
      assert.equal(missing.status, 401, `${proof.trigger} when secrets.env lacks ${proof.secret}`);
      const [line] = (await s.log()).slice(before);
      assert.equal(line!.outcome, "refused");
      assert.match(String(line!.why), new RegExp(`\\b${proof.secret}\\b`), "the line names the secret");
      await s.secrets(SECRETS);
    }
    const written = `${await readFile(join(s.home, "triggers", "log.jsonl"), "utf8")}${JSON.stringify(s.engine.starts)}`;
    for (const value of VALUES) assert.ok(!written.includes(value), "no secret's value is in the log or a run request");
    assert.equal(s.engine.starts.length, PROOFS.length, "only the proven requests start runs");
  });
});

test("an address that matches no project, no trigger, or has more or fewer parts answers 404 and logs nothing", async () => {
  await within(async (s) => {
    const other = s.hash === "0badc0de" ? "0badc0df" : "0badc0de";
    for (const path of [[other, "by-bearer"], [s.hash, "nope"], [s.hash], [s.hash, "by-bearer", "more"], [], ["by-bearer"]]) {
      const answer = await s.hook(path, { ...bearer(), body: "{}" });
      assert.equal(answer.status, 404, JSON.stringify(path));
    }
    assert.deepEqual(await s.log(), []);
    assert.equal(s.engine.starts.length, 0);
  });
});

test("a trigger that is off, a clock, a connector that polls and a trigger whose file has a problem answer 404, logged refused with why", async () => {
  await within(async (s) => {
    const refused = async (trigger: string) => {
      const before = (await s.log()).length;
      const answer = await s.hook([s.hash, trigger], { ...bearer(), body: "{}" });
      assert.equal(answer.status, 404, trigger);
      assert.deepEqual(answer.json, { error: "No trigger takes this hook." }, "the sender learns no more than for an address that matches nothing");
      const lines = (await s.log()).slice(before);
      assert.deepEqual(
        lines.map((line) => [line.outcome, line.trigger]),
        [["refused", trigger]],
      );
      return String(lines[0]!.why);
    };
    assert.match(await refused("left-off"), /\boff\b/);
    assert.match(await refused("nightly"), /\bclock\b/);
    assert.match(await refused("polled"), /\bpoll/);
    await s.write(`${FILE}  broken:\n    webhook: { bearer: HOOK_BEARER }\n`);
    assert.match(await refused("by-bearer"), /workflow is missing/);
    assert.equal(s.engine.starts.length, 0);
  });
});

test("a body that is not JSON answers 400 and a method other than POST answers 405, each logged refused", async () => {
  await within(async (s) => {
    for (const [sent, status] of [[{ ...bearer(), body: "{not json" }, 400], [{ ...bearer(), body: "" }, 400], [{ ...bearer(), method: "GET" }, 405], [{ ...bearer(), method: "PUT", body: "{}" }, 405]] as const) {
      const before = (await s.log()).length;
      const answer = await s.hook([s.hash, "by-bearer"], sent);
      assert.equal(answer.status, status, JSON.stringify(sent));
      assert.equal((answer.json as { outcome?: unknown }).outcome, "refused");
      const lines = (await s.log()).slice(before);
      assert.deepEqual(
        lines.map((line) => line.outcome),
        ["refused"],
      );
    }
    assert.equal(s.engine.starts.length, 0);
  });
});

test("a delivery taken answers 202 with its outcome; its id is X-Delivery-Id, else the SHA-256 of the body, so a repeated body is a duplicate", async () => {
  await within(async (s) => {
    const body = JSON.stringify({ service: "api" });
    const first = await s.hook([s.hash, "by-bearer"], { ...bearer(), body });
    assert.deepEqual(first, { status: 202, json: { outcome: "started", run: "run-1" } });
    const start = s.engine.starts[0]!;
    const delivery = { id: sha256(body), source: "webhook", kind: "webhook", at: AT.toISOString(), raw: { service: "api" } };
    assert.deepEqual(JSON.parse(start.files![0]!.text), delivery, "event.json holds the delivery");
    assert.deepEqual([start.workflow, start.inputs, start.tags!["sous.delivery"], start.tags!["sous.trigger"]], ["deploy", { service: "api" }, sha256(body), `${s.hash}#by-bearer`]);

    const again = await s.hook([s.hash, "by-bearer"], { ...bearer(), body });
    assert.deepEqual(again, { status: 202, json: { outcome: "duplicate" } });
    assert.equal(s.engine.starts.length, 1);

    const headed = await s.hook([s.hash, "by-bearer"], { headers: { ...bearer().headers, "X-Delivery-Id": "delivery-7" }, body: JSON.stringify({ service: "web" }) });
    assert.deepEqual(headed, { status: 202, json: { outcome: "started", run: "run-2" } });
    assert.equal(s.engine.starts[1]!.tags!["sous.delivery"], "delivery-7");
    const sameId = await s.hook([s.hash, "by-bearer"], { headers: { ...bearer().headers, "x-delivery-id": "delivery-7" }, body: JSON.stringify({ service: "db" }) });
    assert.deepEqual(sameId, { status: 202, json: { outcome: "duplicate" } });

    const lines = await s.log();
    assert.deepEqual(
      lines.map((line) => [line.outcome, line.delivery, line.run]),
      [
        ["started", sha256(body), "run-1"],
        ["duplicate", sha256(body), undefined],
        ["started", "delivery-7", "run-2"],
        ["duplicate", "delivery-7", undefined],
      ],
    );
    const saved = (await readFile(join(s.home, "triggers", "saved", `${s.hash}-by-bearer.jsonl`), "utf8")).trim().split("\n");
    assert.deepEqual(
      saved.map((line) => (JSON.parse(line) as { id: string }).id),
      [sha256(body), "delivery-7"],
      "the deliveries are saved once each",
    );
  });
});

test("map fills the delivery from the headers and the body, an empty value falls back, and bot and filtered stop it", async () => {
  await within(async (s) => {
    const full = {
      delivery: "d-1",
      item: "deploy:api",
      service: "api",
      notes: "Ship it.",
      url: "https://ci.example/1",
      when: "2027-01-04T09:59:00.000Z",
      sender: { login: "ana", bot: false },
      labels: ["deploy", "api"],
      environment: "production",
      count: 3,
    };
    const taken = await s.hook([s.hash, "mapped"], { headers: { ...bearer().headers, "X-Event": "deployment" }, body: JSON.stringify(full) });
    assert.deepEqual(taken, { status: 202, json: { outcome: "started", run: "run-1" } });
    assert.deepEqual(JSON.parse(s.engine.starts[0]!.files![0]!.text), {
      id: "d-1",
      source: "webhook",
      kind: "deployment",
      item: "deploy:api",
      title: "Deploy of api",
      body: "Ship it.",
      link: "https://ci.example/1",
      at: "2027-01-04T09:59:00.000Z",
      actor: { name: "ana", bot: false },
      labels: ["deploy", "api"],
      fields: { environment: "production", count: "3" },
      raw: full,
    });
    assert.equal(s.engine.starts[0]!.tags!["sous.item"], "deploy:api");

    const bare = { service: "web", environment: "production", labels: "deploy, web ,", when: "not a time" };
    const fallen = await s.hook([s.hash, "mapped"], { headers: { ...bearer().headers, "x-delivery-id": "hdr-7" }, body: JSON.stringify(bare) });
    assert.deepEqual(fallen, { status: 202, json: { outcome: "started", run: "run-2" } });
    assert.deepEqual(JSON.parse(s.engine.starts[1]!.files![0]!.text), {
      id: "hdr-7",
      source: "webhook",
      kind: "webhook",
      title: "Deploy of web",
      at: AT.toISOString(),
      labels: ["deploy", "web"],
      fields: { environment: "production" },
      raw: bare,
    });
    assert.equal(s.engine.starts[1]!.tags!["sous.item"], undefined, "an empty item is no item");

    const fromBot = await s.hook([s.hash, "mapped"], { ...bearer(), body: JSON.stringify({ ...full, delivery: "d-2", sender: { login: "deploy-bot", bot: true } }) });
    assert.deepEqual(fromBot, { status: 202, json: { outcome: "bot" } });
    const textBot = await s.hook([s.hash, "mapped"], { ...bearer(), body: JSON.stringify({ ...full, delivery: "d-3", sender: { login: "deploy-bot", bot: "true" } }) });
    assert.deepEqual(textBot, { status: 202, json: { outcome: "bot" } });
    const notBot = await s.hook([s.hash, "mapped"], { ...bearer(), body: JSON.stringify({ ...full, delivery: "d-4", sender: { login: "ana", bot: "yes" } }) });
    assert.deepEqual(notBot, { status: 202, json: { outcome: "started", run: "run-3" } }, "only the text true makes a bot");

    const staging = await s.hook([s.hash, "mapped"], { ...bearer(), body: JSON.stringify({ ...full, delivery: "d-5", environment: "staging" }) });
    assert.deepEqual(staging, { status: 202, json: { outcome: "filtered" } });
    const lines = await s.log();
    assert.deepEqual(
      lines.map((line) => [line.outcome, line.delivery]),
      [
        ["started", "d-1"],
        ["started", "hdr-7"],
        ["bot", "d-2"],
        ["bot", "d-3"],
        ["started", "d-4"],
        ["filtered", "d-5"],
      ],
    );
    assert.match(String(lines[2]!.why), /deploy-bot/);
    assert.match(String(lines[5]!.why), /fields\.environment/);
    assert.equal(s.engine.starts.length, 3);
  });
});

test("the deliveries of one trigger go one at a time, and the hook answers once the delivery's outcome is known", async () => {
  await within(async (s) => {
    let release: () => void = () => {};
    const held = new Promise<void>((done) => (release = done));
    s.engine.answer = async (_start, index) => {
      if (index === 0) await held;
      return { status: 200, json: { id: `run-${index + 1}` } };
    };
    const answered: string[] = [];
    const first = s.hook([s.hash, "by-bearer"], { ...bearer(), body: '{"n":1}' }).then((got) => (answered.push("first"), got));
    const second = s.hook([s.hash, "by-bearer"], { ...bearer(), body: '{"n":2}' }).then((got) => (answered.push("second"), got));
    await until("the first start", () => s.engine.starts.length === 1);
    await new Promise((done) => setTimeout(done, 200));
    assert.equal(s.engine.starts.length, 1, "the second delivery waits for the first");
    assert.deepEqual(answered, [], "neither hook answers before its outcome is known");
    release();
    assert.deepEqual(await first, { status: 202, json: { outcome: "started", run: "run-1" } });
    assert.deepEqual(await second, { status: 202, json: { outcome: "started", run: "run-2" } });
    assert.deepEqual(answered, ["first", "second"]);
    assert.deepEqual(
      s.engine.starts.map((start) => (JSON.parse(start.files![0]!.text) as { raw: unknown }).raw),
      [{ n: 1 }, { n: 2 }],
    );
  });
});

test("the list gives each webhook trigger its full address, the server's address and /hooks/<project>/<trigger>", async () => {
  await within(async (s) => {
    const rows = (await s.call("GET", [], { query: { project: s.project } })).json as TriggerRow[];
    const addresses = Object.fromEntries(rows.map((row) => [row.name, row.address]));
    assert.deepEqual(addresses, {
      "by-bearer": `${s.engine.url}/hooks/${s.hash}/by-bearer`,
      "by-token": `${s.engine.url}/hooks/${s.hash}/by-token`,
      "by-signature": `${s.engine.url}/hooks/${s.hash}/by-signature`,
      "by-header": `${s.engine.url}/hooks/${s.hash}/by-header`,
      mapped: `${s.engine.url}/hooks/${s.hash}/mapped`,
      "left-off": `${s.engine.url}/hooks/${s.hash}/left-off`,
      nightly: undefined,
      polled: undefined,
    });
  });
});

test("the file reader refuses a webhook trigger with no proof key", () => {
  for (const webhook of ["{}", "{ header: X-Sig }", "true"]) {
    const read = readTriggerFile(`triggers:\n  t:\n    webhook: ${webhook}\n    workflow: w\n`);
    assert.deepEqual(read.problems, ["t: webhook takes one of bearer, token or signature, each the name of a secret."], webhook);
  }
});
