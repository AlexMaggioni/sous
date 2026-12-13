// The program sous runs, src/main.ts, as sous runs it: `node <entry> <verb>`, the request on stdin
// and the secrets in its environment.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { connector } from "../src/index.js";
import { recording } from "./helpers/replay.js";

const folder = fileURLToPath(new URL("..", import.meta.url));
const entry = fileURLToPath(new URL("../src/main.ts", import.meta.url));

/** The exit code and JSON answer of the program run with a verb, a request and an environment. */
function run(verb: string, request: unknown, env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, ["--import", "tsx", entry, verb], {
    cwd: folder,
    input: JSON.stringify(request),
    env: { PATH: process.env.PATH ?? "", ...env },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(result.error, undefined);
  return { code: result.status, answer: JSON.parse(result.stdout) as unknown };
}

test("describe names the connector, its verbs and the secrets of each verb", () => {
  assert.equal(connector.name, "gitlab");
  assert.deepEqual(run("describe", {}), {
    code: 0,
    answer: { name: connector.name, version: connector.version, verbs: ["poll", "receive", "report"], secrets: ["GITLAB_TOKEN", "GITLAB_WEBHOOK_SECRET"] },
  });
});

test("receive needs only the webhook secret, and answers the deliveries of a hook", () => {
  const it = recording("10-receive-opened.json");
  const request = {
    settings: it.settings,
    headers: { ...it.headers, "x-gitlab-token": "test-secret" },
    query: {},
    body64: Buffer.from(JSON.stringify(it.body)).toString("base64"),
  };
  const { code, answer } = run("receive", request, { GITLAB_WEBHOOK_SECRET: "test-secret" });
  assert.equal(code, 0);
  assert.deepEqual(
    (answer as { deliveries: { id: string }[] }).deliveries.map((delivery) => delivery.id),
    it.expect!.deliveries!.map((delivery) => delivery.id),
  );
});

test("a poll with no token answers an error that names the secret", () => {
  const { code, answer } = run("poll", { settings: { project: "acme/app" }, cursor: null });
  assert.equal(code, 1);
  assert.match((answer as { error: string }).error, /GITLAB_TOKEN/);
});
