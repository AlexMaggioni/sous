// The kinds of design 6.5 after choice 38's follow-up: unassigned for each removed assignee, and a
// change the kind list does not name keeps GitLab's own word (review warning 5).

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDelivery } from "@sous-run/connector";
import { eventDelivery, hookDeliveries } from "../src/index.js";
import { recording } from "./helpers/replay.js";

const assigned = recording("14-receive-assigned.json").body as { changes: Record<string, unknown> };
const lee = { name: "Lee Park", username: "lee", avatar_url: null };
const kim = { name: "Kim Ito", username: "kim", avatar_url: null };

test("an Issue Hook that removes an assignee gives unassigned, with the assignee in fields", () => {
  const body = { ...assigned, changes: { ...assigned.changes, assignees: { previous: [lee, kim], current: [lee] } } };
  const deliveries = hookDeliveries(body, { project: "acme/app" });
  assert.deepEqual(
    deliveries.map(({ id, kind, fields }) => ({ id, kind, fields })),
    [{ id: "issue-1004-2026-12-12T09:40:00.000Z-unassigned-kim", kind: "unassigned", fields: { state: "opened", assignee: "kim" } }],
  );
  for (const delivery of deliveries) assert.deepEqual(checkDelivery(delivery), []);
});

test("an issue event of an action the kind list does not name keeps GitLab's word as its kind", () => {
  const delivery = eventDelivery(
    {
      id: 220,
      action_name: "deleted",
      target_iid: 3,
      target_type: "Issue",
      target_title: "Add dark mode",
      created_at: "2026-12-11T10:20:00.000Z",
      author: { id: 7, name: "Dana Ruiz", username: "dana" },
    },
    { project: "acme/app" },
  );
  assert.equal(delivery?.id, "event-220");
  assert.equal(delivery?.kind, "deleted");
  assert.deepEqual(checkDelivery(delivery!), []);
});

test("an Issue Hook of an action the kind list does not name keeps GitLab's word as its kind", () => {
  const body = { ...assigned, object_attributes: { ...(assigned as unknown as { object_attributes: object }).object_attributes, action: "move" } };
  const deliveries = hookDeliveries(body, { project: "acme/app" });
  assert.deepEqual(
    deliveries.map(({ id, kind }) => ({ id, kind })),
    [{ id: "issue-1004-2026-12-12T09:40:00.000Z-move", kind: "move" }],
  );
  for (const delivery of deliveries) assert.deepEqual(checkDelivery(delivery), []);
});
