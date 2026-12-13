import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { jira, name } from "../src/index.js";

test("the jira connector package gives its name", () => {
  assert.equal(name, "jira");
});

test("the definition's name and version are the package's", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  assert.deepEqual({ name: jira.name, version: jira.version }, { name: "jira", version: pkg.version });
});

test("the API token signs in to poll and report, and the webhook secret alone proves receive", () => {
  assert.deepEqual(jira.secrets, {
    poll: ["JIRA_EMAIL", "JIRA_API_TOKEN"],
    receive: ["JIRA_WEBHOOK_SECRET"],
    report: ["JIRA_EMAIL", "JIRA_API_TOKEN"],
  });
});
