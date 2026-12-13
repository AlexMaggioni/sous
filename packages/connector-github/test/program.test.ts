// Runs the built connector as sous runs it: `node <sousConnector> <verb>`, the request on stdin,
// one JSON answer on stdout. `pnpm test` builds the package first.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkAnswer } from "@sous-run/connector";
import { name } from "../src/index.js";
import { readCase } from "./helpers/cases.js";
import { replay } from "./helpers/replay.js";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string; sousConnector: string };
const entry = fileURLToPath(new URL(`../${manifest.sousConnector}`, import.meta.url));

/** Runs the program with a verb and a request, in an environment of PATH and the given names. */
function run(verb: string, request: unknown, env: Record<string, string> = {}): Promise<{ code: number | null; answer: Record<string, unknown>; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [entry, verb], { env: { PATH: process.env.PATH ?? "", ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.on("error", fail);
    child.on("close", (code) => {
      const lines = stdout.split("\n").filter(Boolean);
      assert.equal(lines.length, 1, `stdout: ${stdout}\nstderr: ${stderr}`);
      done({ code, answer: JSON.parse(lines[0]) as Record<string, unknown>, stderr });
    });
    child.stdin.end(JSON.stringify(request));
  });
}

test("describe gives the name, the package's version, the three verbs and the secrets", async () => {
  const { code, answer } = await run("describe", {});
  assert.equal(code, 0);
  assert.deepEqual(answer, { name, version: manifest.version, verbs: ["poll", "receive", "report"], secrets: ["GITHUB_TOKEN", "GITHUB_WEBHOOK_SECRET"] });
  assert.deepEqual(checkAnswer("describe", answer), []);
});

test("the program polls with the token from its environment", async () => {
  const one = readCase("02-poll-kinds.json");
  const baseline = readCase("01-poll-baseline.json");
  const server = await replay(one.exchanges!);
  try {
    const { code, answer, stderr } = await run("poll", { settings: { repo: "acme/app", api: server.api }, cursor: (baseline.expect as { cursor: string }).cursor }, { GITHUB_TOKEN: "test-token" });
    assert.equal(code, 0, stderr);
    assert.deepEqual(checkAnswer("poll", answer), []);
    assert.equal(answer.cursor, "15500000111");
  } finally {
    await server.close();
  }
});

test("a poll with no token is an error that names it", async () => {
  const { code, answer } = await run("poll", { settings: { repo: "acme/app" }, cursor: null });
  assert.equal(code, 1);
  assert.match(String(answer.error), /GITHUB_TOKEN/);
});

test("receive needs the webhook secret alone, and no token", async () => {
  const body = Buffer.from(JSON.stringify({ zen: "Hi." }), "utf8");
  const signature = `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`;
  const request = { settings: {}, headers: { "X-Hub-Signature-256": signature, "X-GitHub-Event": "ping", "X-GitHub-Delivery": "d-1" }, query: {}, body64: body.toString("base64") };
  const { code, answer, stderr } = await run("receive", request, { GITHUB_WEBHOOK_SECRET: "s3cret" });
  assert.equal(code, 0, stderr);
  assert.deepEqual(answer, { accept: true, deliveries: [] });
});
