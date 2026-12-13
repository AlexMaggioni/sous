// A webhook trigger end to end (triggers design 4.2): the server that sous serve runs, with the
// triggers part, takes a POST at /hooks/<project>/<trigger> whatever its Host and with no token of
// the server, and the run it starts holds the delivery in event.json. The request goes through
// node:http, since fetch sends its own Host.

import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths, serve } from "@sous-run/engine";
import { createClient } from "@sous-run/sdk";
import { triggersPart } from "@sous-run/triggers";
import { git, world } from "./helpers/world.js";

const SIGNING = "signing-key-e2e-31";

/** Posts `body` to `url` with these headers and a Host of another name, and gives the status and the parsed answer. */
function post(url: string, headers: Record<string, string>, body: string): Promise<{ status: number; json: unknown }> {
  return new Promise((done, failed) => {
    const sent = request(url, { method: "POST", headers: { ...headers, host: "hooks.example.com", "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) } }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => done({ status: response.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown }));
      response.on("error", failed);
    });
    sent.on("error", failed);
    sent.end(body);
  });
}

test("a webhook with a wrong Host and no token of the server answers 202, and the run it starts holds the delivery in event.json", async (t) => {
  const w = await world(t);
  const bare = join(w.dir, "remote.git");
  git(w.dir, "init", "--quiet", "--bare", "--initial-branch=trunk", bare);
  git(w.projectDir, "remote", "add", "origin", bare);
  git(w.projectDir, "push", "--quiet", "origin", "main:trunk");
  w.write(".sous/workflows/deploy.yaml", "steps:\n  - id: a\n    run: echo a\n");
  w.write(".sous/triggers.yaml", "triggers:\n  deployed:\n    webhook: { signature: HOOK_SIGNING }\n    workflow: deploy\n");

  // A home of its own, so the world never takes server.json's pid, this process, for a server to kill.
  const home = join(w.dir, "served");
  mkdirSync(home);
  copyFileSync(join(w.home, "config.json"), join(home, "config.json"));
  writeFileSync(join(home, "secrets.env"), `HOOK_SIGNING=${SIGNING}\n`);
  const served = await serve({ home: homePaths(home), port: 0, every: 60_000, parts: [triggersPart()] });
  t.after(() => served.stop());
  const client = createClient({ url: served.url, token: served.token });

  const project = realpathSync(w.projectDir);
  const hash = createHash("sha256").update(project).digest("hex").slice(0, 8);
  assert.deepEqual(await client.triggers.on({ project, names: ["deployed"] }), { names: ["deployed"] });
  const [row] = await client.triggers.list({ project });
  assert.equal(row!.address, `${served.url}/hooks/${hash}/deployed`);

  const body = JSON.stringify({ service: "api", sha: "abc123" });
  const signature = `sha256=${createHmac("sha256", SIGNING).update(body).digest("hex")}`;
  const answer = await post(row!.address!, { "x-signature-256": signature, "x-delivery-id": "e2e-1" }, body);
  assert.equal(answer.status, 202, JSON.stringify(answer.json));
  const { outcome, run } = answer.json as { outcome: string; run: string };
  assert.equal(outcome, "started");

  const ended = await client.runs.wait(run, { every: 100, timeout: 60_000 });
  assert.equal(ended.status, "done", JSON.stringify(ended));
  const event = JSON.parse(readFileSync(join(home, "runs", run, "attached", "event.json"), "utf8")) as Record<string, unknown>;
  assert.deepEqual([event.id, event.source, event.kind, event.raw], ["e2e-1", "webhook", "webhook", { service: "api", sha: "abc123" }]);
});
