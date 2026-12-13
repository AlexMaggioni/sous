// Templates (triggers design 3.3) and the run a trigger asks for (4.5). A template's {{ path }} is
// a dotted path into the delivery. A list or a map is written as JSON, and a path the delivery
// lacks gives empty text and is named once in the empty paths. An empty branch is the remote's
// default branch, and an empty item is no item (choice 21).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import { fill } from "../src/template.js";
import { runRequest } from "../src/request.js";
import { readTriggerFile } from "../src/file.js";

const DELIVERY: Delivery = {
  id: "d-1",
  source: "tracker",
  kind: "labeled",
  item: "tracker:12",
  actor: { name: "ada", bot: false },
  title: "Fix the login page",
  at: "2026-12-13T10:00:00Z",
  labels: ["sous", "bug"],
  fields: { label: "sous", count: 3, done: false, none: null },
  raw: { issue: { number: 12, tags: { a: 1 } }, list: [{ name: "first" }] },
};

test("a template fills each dotted path, with numbers and booleans as text and lists and maps as JSON", () => {
  assert.deepEqual(fill("{{ item }} by {{actor.name}}: {{ fields.label }}", DELIVERY), { text: "tracker:12 by ada: sous", empty: [] });
  assert.deepEqual(fill("#{{ raw.issue.number }} {{ fields.count }} {{ fields.done }} {{ actor.bot }}", DELIVERY), { text: "#12 3 false false", empty: [] });
  assert.deepEqual(fill("{{ labels }} {{ raw.issue.tags }}", DELIVERY), { text: '["sous","bug"] {"a":1}', empty: [] });
  assert.deepEqual(fill("{{ raw.list.0.name }}", DELIVERY), { text: "first", empty: [] });
  assert.deepEqual(fill("plain text, { not } a {{ template", DELIVERY), { text: "plain text, { not } a {{ template", empty: [] });
});

test("a path the delivery lacks gives empty text, and each one is named once in order", () => {
  const filled = fill("[{{ raw.service }}|{{ fields.none }}|{{ body }}|{{ raw.service }}|{{ raw.issue.number.deeper }}]", DELIVERY);
  assert.deepEqual(filled, { text: "[||||]", empty: ["raw.service", "fields.none", "body", "raw.issue.number.deeper"] });
});

/** The first trigger of a file that reads with no problem. */
function trigger(yaml: string) {
  const read = readTriggerFile(yaml);
  assert.deepEqual(read.problems, []);
  return read.triggers[0]!;
}

test("the run request carries the workflow, the inputs, from, handsOff, event.json, the tags and the title", () => {
  const hook = trigger(`triggers:
  ticket:
    connector: ./connectors/tracker
    workflow: implement-ticket
    inputs:
      ticket: "{{ item }}"
      count: 3
      service: "{{ raw.service }}"
    remote: upstream
    branch: "release/{{ fields.label }}"
`);
  const asked = runRequest({ project: "/work/app", hash: "0a1b2c3d", trigger: hook, delivery: DELIVERY });
  assert.deepEqual(asked.empty, ["raw.service"]);
  assert.deepEqual(asked.request, {
    project: "/work/app",
    workflow: "implement-ticket",
    inputs: { ticket: "tracker:12", count: "3", service: "" },
    from: { remote: "upstream", branch: "release/sous" },
    handsOff: true,
    files: [{ name: "event.json", text: JSON.stringify(DELIVERY, null, 2), about: "The delivery that started this run." }],
    tags: { "sous.trigger": "0a1b2c3d#ticket", "sous.item": "tracker:12", "sous.delivery": "d-1" },
    title: "ticket: Fix the login page",
  });
});

test("an empty branch is the remote's default branch, an empty item is no item, and no title is the trigger's name", () => {
  const nightly = trigger(`triggers:
  nightly:
    clock: "0 3 * * *"
    workflow: update-deps
    branch: "{{ fields.branch }}"
`);
  const tick: Delivery = { id: "nightly@2026-12-13T08:00:00.000Z", source: "clock", kind: "tick", item: "", at: "2026-12-13T08:00:00.000Z", raw: null };
  const asked = runRequest({ project: "/work/app", hash: "0a1b2c3d", trigger: nightly, delivery: tick });
  assert.deepEqual(asked.request.from, { remote: "origin" }, "no branch, so the remote's default branch");
  assert.deepEqual(asked.request.tags, { "sous.trigger": "0a1b2c3d#nightly", "sous.delivery": tick.id }, "no sous.item");
  assert.equal(asked.request.title, "nightly");
  assert.deepEqual(asked.request.inputs, {});
  assert.deepEqual(asked.empty, ["fields.branch"]);
});
