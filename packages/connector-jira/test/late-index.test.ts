// Jira's search index shows a change some seconds late, so an issue updated earlier can show up
// after one updated later. The poll keeps its cursor a margin behind the newest change it read,
// and gives each event once.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { checkAnswer } from "@sous-run/connector";
import { jira } from "../src/index.js";

const SETTINGS = { site: "https://acme.atlassian.net", api: "http://jira.test", project: "ENG" };
const SECRETS = { JIRA_EMAIL: "sam@acme.test", JIRA_API_TOKEN: "test-token" };
const ANA = { accountId: "5b10ac8d82e05b22cc7d4ef5", accountType: "atlassian", displayName: "Ana Lima" };

/** The newest change of the first poll: 2026-12-12 at 10:00:05 UTC. */
const NEWEST = Date.UTC(2026, 11, 12, 10, 0, 5);

/** Jira's form of a time, such as 2026-12-12T10:00:05.000+0000. */
const jiraTime = (ms: number) => new Date(ms).toISOString().replace("Z", "+0000");

/** An issue whose one change, at a time, adds a label. The change's id is 20000 and the issue's number, or the one given. */
function labeled(number: number, at: number, label: string, change = 20000 + number) {
  return {
    id: String(10000 + number),
    key: `ENG-${number}`,
    fields: {
      summary: `Issue ${number}`,
      status: { id: "1", name: "To Do" },
      labels: [label],
      creator: ANA,
      created: jiraTime(Date.UTC(2026, 10, 1)),
      updated: jiraTime(at),
      comment: { comments: [] },
    },
    changelog: {
      histories: [
        {
          id: String(change),
          author: ANA,
          created: jiraTime(at),
          items: [{ field: "labels", fieldtype: "jira", fieldId: "labels", from: null, fromString: "", to: null, toString: label }],
        },
      ],
    },
  };
}

type Issue = ReturnType<typeof labeled>;

let restore = () => {};
afterEach(() => restore());

/** A Jira whose search gives the issues its index shows now, newest first, on one page. */
function jiraWith(index: Issue[]): void {
  const original = globalThis.fetch;
  restore = () => void (globalThis.fetch = original);
  globalThis.fetch = async (input: string | URL | Request) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/api/3/search/jql");
    const issues = [...index].sort((a, b) => Date.parse(b.fields.updated.replace("+0000", "Z")) - Date.parse(a.fields.updated.replace("+0000", "Z")));
    return Response.json({ issues, isLast: true });
  };
}

/** One poll, checked as the protocol asks: its delivery ids and its cursor. */
async function poll(cursor: string | null): Promise<{ ids: string[]; cursor: string }> {
  const answer = await jira.poll({ settings: SETTINGS, cursor, secrets: SECRETS });
  assert.deepEqual(checkAnswer("poll", answer), []);
  return { ids: answer.deliveries.map((delivery) => delivery.id), cursor: answer.cursor };
}

test("a change the search shows after a later one comes on the next poll, once", async () => {
  const index = [labeled(0, Date.UTC(2026, 11, 1), "old")];
  jiraWith(index);
  const baseline = await poll(null);
  index.push(labeled(1, NEWEST, "first"));
  const first = await poll(baseline.cursor);
  assert.deepEqual(first.ids, ["history:20001:labeled:first"]);

  // ENG-2 changed two seconds before ENG-1, and the search shows it only now.
  index.push(labeled(2, NEWEST - 2000, "late"));
  const second = await poll(first.cursor);
  assert.deepEqual(second.ids, ["history:20002:labeled:late"]);

  const third = await poll(second.cursor);
  assert.deepEqual(third.ids, []);
});

test("an event given before a newer change moved the cursor is not given again", async () => {
  const index = [labeled(0, Date.UTC(2026, 11, 1), "old")];
  jiraWith(index);
  const baseline = await poll(null);
  index.push(labeled(1, NEWEST, "first"));
  const first = await poll(baseline.cursor);
  index.push(labeled(3, NEWEST + 60_000, "newer"));
  const second = await poll(first.cursor);
  assert.deepEqual(second.ids, ["history:20003:labeled:newer"]);
  const third = await poll(second.cursor);
  assert.deepEqual(third.ids, []);
});

test("the first poll after the baseline gives no change the baseline already saw", async () => {
  jiraWith([labeled(0, NEWEST, "zero"), labeled(9, NEWEST - 60_000, "nine")]);
  const baseline = await poll(null);
  const first = await poll(baseline.cursor);
  assert.deepEqual(first.ids, []);
});

test("the cursor keeps an event it gave while its issue is out of the search, so it is not given again", async () => {
  const index = [labeled(0, Date.UTC(2026, 11, 1), "old")];
  jiraWith(index);
  const baseline = await poll(null);
  const first = labeled(1, NEWEST, "sous");
  index.push(first);
  const gave = await poll(baseline.cursor);
  assert.deepEqual(gave.ids, ["history:20001:labeled:sous"]);

  // ENG-1 leaves the search a while, as when the setting's JQL stops matching it, and ENG-3 changes.
  index.splice(index.indexOf(first), 1);
  index.push(labeled(3, NEWEST + 40_000, "other"));
  const second = await poll(gave.cursor);
  assert.deepEqual(second.ids, ["history:20003:labeled:other"]);

  // ENG-1 comes back with a later change, and its change of the first poll is still in its changelog.
  const back = labeled(1, NEWEST + 60_000, "again", 20011);
  back.changelog.histories.push(...first.changelog.histories);
  index.push(back);
  const third = await poll(second.cursor);
  assert.deepEqual(third.ids, ["history:20011:labeled:again"]);
});
