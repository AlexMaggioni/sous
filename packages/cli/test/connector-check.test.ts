// sous connector check <path> (triggers design 6.4 and 10): it resolves the path from the folder
// sous runs in, calls POST /triggers/check-connector through the server, and prints each check
// with its number, rule and status, each case with its status, then each failure. It exits 0 when
// the report is ok, 1 when it is not, and 2 on a wrong call. --json prints the call's answer.
// sous mcp gives the call as the tool check_connector.

import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ConnectorReport } from "@sous-run/sdk";
import { COMMANDS } from "../src/main.js";
import { world, type World } from "./helpers/world.js";

/** The root of the repository, where test/connectors/stand-in lies. */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const STAND_IN = resolve(ROOT, "test/connectors/stand-in");

/** The lines a report prints as, in the command's order: checks, cases, then failures. */
function reportLines(report: ConnectorReport): string[] {
  return [
    ...report.checks.map((check) => `check ${check.check}  ${check.status}  ${check.rule}`),
    ...report.cases.map((one) => `case ${one.file}  ${one.status}`),
    ...report.failures.map((failure) => `failure: ${failure}`),
  ];
}

/**
 * A connector folder in the world whose entry is the stand-in's, with its recordings, except that
 * 03-poll-restart.json expects one more delivery than the connector gives.
 */
function brokenConnector(w: World): string {
  const folder = join(w.dir, "broken-connector");
  cpSync(join(STAND_IN, "recordings"), join(folder, "recordings"), { recursive: true });
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "broken", type: "module", sousConnector: join(STAND_IN, "connector.mjs") }));
  const file = join(folder, "recordings", "03-poll-restart.json");
  const kase = JSON.parse(readFileSync(file, "utf8")) as { expect: { deliveries: unknown[] } };
  kase.expect.deliveries.push({ id: "99", kind: "opened", item: "stand-in:99" });
  writeFileSync(file, JSON.stringify(kase, null, 2));
  return folder;
}

test("sous connector check on the stand-in, a path from the folder sous runs in, prints each check and case and exits 0", async (t) => {
  const w = await world(t);
  const ran = await w.sousWith({ cwd: ROOT }, "connector", "check", "test/connectors/stand-in");
  assert.deepEqual([ran.code, ran.err], [0, ""], ran.out);
  const report = await w.client().triggers.checkConnector({ path: STAND_IN });
  assert.equal(report.ok, true);
  assert.deepEqual(ran.out.trimEnd().split("\n"), reportLines(report));
  assert.ok(ran.out.includes("check 1  passed  "), ran.out);
  assert.ok(ran.out.includes("case 01-poll-baseline.json  passed"), ran.out);
});

test("sous connector check prints the failure of a case whose recording expects a delivery the connector does not give, and exits 1", async (t) => {
  const w = await world(t);
  const folder = brokenConnector(w);
  const ran = await w.sousWith({ cwd: w.dir }, "connector", "check", "broken-connector");
  assert.deepEqual([ran.code, ran.err], [1, ""], ran.out);
  const report = await w.client().triggers.checkConnector({ path: folder });
  assert.equal(report.ok, false);
  assert.ok(report.failures.some((failure) => failure.startsWith("03-poll-restart.json")), JSON.stringify(report.failures));
  assert.deepEqual(ran.out.trimEnd().split("\n"), reportLines(report));
  assert.ok(ran.out.includes("case 03-poll-restart.json  failed"), ran.out);
});

test("sous connector check --json prints the call's answer as the client gives it", async (t) => {
  const w = await world(t);
  const folder = brokenConnector(w);
  const ran = await w.sousWith({ cwd: w.dir }, "connector", "check", folder, "--json");
  assert.deepEqual([ran.code, ran.err], [1, ""], ran.out);
  assert.deepEqual(JSON.parse(ran.out), await w.client().triggers.checkConnector({ path: folder }));
  const good = await w.sousWith({ cwd: ROOT }, "connector", "check", "--json", "test/connectors/stand-in");
  assert.deepEqual([good.code, good.err], [0, ""], good.out);
  assert.deepEqual(JSON.parse(good.out), await w.client().triggers.checkConnector({ path: STAND_IN }));
});

test("sous connector with a missing path or wrong words exits 2 with what is wrong, and starts no server", async (t) => {
  const w = await world(t);
  const wrong: Array<[string[], string]> = [
    [["connector", "check"], "connector check takes one connector folder."],
    [["connector", "check", "a", "b"], "connector check takes one connector folder."],
    [["connector"], "connector takes check."],
    [["connector", "list"], "connector takes check."],
    [["connector", "check", "a", "--limit", "3"], "Unknown option --limit."],
  ];
  for (const [args, message] of wrong) {
    const ran = await w.sous(...args);
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${message}\n`], args.join(" "));
  }
  assert.equal(w.server(), undefined, "a wrong call started a server");
});

test("the help and the list of commands name sous connector check", async (t) => {
  const w = await world(t);
  assert.ok(COMMANDS.includes("connector"), COMMANDS.join(", "));
  const help = await w.sous("help");
  assert.deepEqual([help.code, help.err], [0, ""]);
  assert.match(help.out, /^ {2}sous connector check <path> \[--json\] +Runs the conformance kit on a connector folder and its recordings\.$/m);
  assert.ok(help.out.includes("trigger list, test and log, and connector check: prints the API's answer as JSON."), help.out);
});

test("sous mcp gives the call as the tool check_connector, which answers as the call does", async (t) => {
  const w = await world(t);
  const child = w.start({}, "mcp");
  const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  const call = async (id: number, method: string, params: Record<string, unknown>) => {
    child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const answer = JSON.parse((await lines.next()).value as string) as { id: number; result: Record<string, unknown> };
    assert.equal(answer.id, id);
    return answer.result as { content: Array<{ text: string }>; isError?: boolean; tools?: Array<{ name: string; inputSchema: { required?: string[] } }> };
  };
  const { tools } = await call(1, "tools/list", {});
  const tool = tools!.find((one) => one.name === "check_connector");
  assert.deepEqual(tool?.inputSchema.required, ["path"]);
  const checked = await call(2, "tools/call", { name: "check_connector", arguments: { path: STAND_IN } });
  assert.equal(checked.isError, undefined, checked.content[0]!.text);
  assert.deepEqual(JSON.parse(checked.content[0]!.text), await w.client().triggers.checkConnector({ path: STAND_IN }));
  const relative = await call(3, "tools/call", { name: "check_connector", arguments: { path: "test/connectors/stand-in" } });
  assert.deepEqual(
    [relative.isError, relative.content[0]!.text],
    [true, 'The call needs path, the connector folder as an absolute path, and "test/connectors/stand-in" is not absolute.'],
  );
  const missing = await call(4, "tools/call", { name: "check_connector", arguments: {} });
  assert.deepEqual([missing.isError, missing.content[0]!.text], [true, "check_connector needs `path`, the connector folder as an absolute path."]);
  child.stdin!.end();
});
