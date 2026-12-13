import assert from "node:assert/strict";
import { test } from "node:test";
import { issueDeliveries, jiraTime, textOf, type Context } from "../src/index.js";

test("jiraTime puts a colon in Jira's zone and keeps the rest", () => {
  assert.equal(jiraTime("2026-12-11T10:00:00.000+0000"), "2026-12-11T10:00:00.000+00:00");
  assert.equal(jiraTime("2026-12-11T15:30:00.000+0530"), "2026-12-11T15:30:00.000+05:30");
  assert.equal(jiraTime("2026-12-11T10:00:00.000Z"), "2026-12-11T10:00:00.000Z");
});

test("textOf gives the plain text of an Atlassian document", () => {
  const doc = {
    type: "doc",
    version: 1,
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Hello " }, { type: "mention", attrs: { id: "1", text: "@Ana" } }, { type: "hardBreak" }, { type: "text", text: "line two" }] },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "a point" }] }] }] },
    ],
  };
  assert.equal(textOf(doc), "Hello @Ana\nline two\na point");
  assert.equal(textOf(null), "");
  assert.equal(textOf("plain text from API v2"), "plain text from API v2");
});

const context: Context = { site: "https://acme.atlassian.net", self: null, categories: new Map([["1", "new"], ["3", "indeterminate"], ["10001", "done"]]) };
const issue = (items: unknown[]) => ({
  id: "10003",
  key: "ENG-3",
  fields: { summary: "S", status: { id: "3", name: "In Progress" }, labels: [], created: "2026-12-01T00:00:00.000+0000", updated: "2026-12-11T11:00:00.000+0000" },
  changelog: { histories: [{ id: "7", author: { accountId: "a", accountType: "atlassian", displayName: "A" }, created: "2026-12-11T11:00:00.000+0000", items }] },
});
const item = (field: string, from: string | null, fromString: string | null, to: string | null, toString: string | null) => ({ field, fieldtype: "jira", fieldId: field, from, fromString, to, toString });

test("a status change maps by the categories of its two statuses", () => {
  const kinds = (from: string, to: string) => issueDeliveries(issue([item("status", from, "x", to, "y")]), context).filter((d) => d.id.startsWith("history:")).map((d) => d.kind);
  assert.deepEqual(kinds("1", "10001"), ["closed"]);
  assert.deepEqual(kinds("10001", "3"), ["reopened"]);
  assert.deepEqual(kinds("1", "3"), ["updated"]);
});

test("a resolution change beside a status change gives no delivery of its own", () => {
  const deliveries = issueDeliveries(issue([item("resolution", null, null, "1", "Done"), item("status", "1", "To Do", "10001", "Done")]), context);
  assert.deepEqual(deliveries.filter((d) => d.id.startsWith("history:")).map((d) => d.id), ["history:7:status"]);
});

test("a field change with no kind of its own is updated, with the field's id", () => {
  const [change] = issueDeliveries(issue([item("priority", "3", "Medium", "2", "High")]), context).filter((d) => d.id.startsWith("history:"));
  assert.deepEqual({ id: change.id, kind: change.kind, fields: change.fields }, { id: "history:7:priority", kind: "updated", fields: { field: "priority", state: "In Progress" } });
});
