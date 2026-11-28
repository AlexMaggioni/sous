import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { checkEvent } from "@sous-run/engine/testing";
import { ALICE, fakeLinear, ME, STATES, type FakeIssue, type FakeLinear } from "../helpers/fake-linear.js";

// The linear-issue source against a fake Linear that applies the source's own IssueFilter: its
// first poll, the events of later polls, its get, and the errors it reports.

interface Answer {
  cursor: { since?: string; startedAt?: string; known?: Record<string, string>; old?: string[]; pass?: unknown };
  events: Array<{ id: string; key: string; kind: string; actor: { name: string; trust: string }; item: Record<string, unknown>; text: Record<string, string>; url: string; at: string }>;
  more: boolean;
  next?: number;
}
interface GetAnswer {
  event?: Answer["events"][number];
  matches: boolean;
  why?: string;
}
interface Source {
  answer(request: unknown, options: { env: Record<string, string>; fetch: typeof fetch; now?: Date; clock?: () => number }): Promise<unknown>;
  DESCRIBE: { kinds: string[]; starts: string[]; watch: Record<string, string> };
  WaitError: new (message: string, wait: number) => Error & { wait: number };
  PAGES_PER_CALL: number;
  CALL_BUDGET_MS: number;
  RequestError: new (message: string) => Error;
}

const FILE = join(import.meta.dirname, "..", "..", "sources", "linear-issue.mjs");
const source = (await import(pathToFileURL(FILE).href)) as Source;

/** Each event the source gives must pass the check sous applies to it in a round. */
function checked<T>(answer: T): T {
  const events = (answer as { events?: unknown[] }).events ?? [];
  const one = (answer as { event?: unknown }).event;
  for (const event of one ? [...events, one] : events) {
    const result = checkEvent(event);
    assert.ok("event" in result, `sous refuses the event: ${"error" in result ? result.error : ""}`);
  }
  return answer;
}

function setup(watch: Record<string, unknown> = {}) {
  const linear = fakeLinear();
  const env = { LINEAR_API_KEY: linear.key, SOUS_LINEAR_API_URL: "https://api.linear.test/graphql" };
  const ask = async <T = Answer>(request: Record<string, unknown>) => checked((await source.answer({ protocol: 1, watch, ...request }, { env, fetch: linear.fetch, now: linear.clock })) as T);
  let cursor: unknown = null;
  /** One poll, with the cursor of the last, until the source has no more. */
  const poll = async () => {
    const events: Answer["events"] = [];
    let answer: Answer;
    do {
      answer = await ask({ verb: "poll", cursor });
      cursor = answer.cursor;
      events.push(...answer.events);
    } while (answer.more);
    return { ...answer, events };
  };
  return { linear, env, ask, poll };
}

/** Turn on: a first poll whose events sous drops, then a minute on the clock. */
async function turnedOn(linear: FakeLinear, poll: () => Promise<Answer>) {
  const first = await poll();
  assert.deepEqual(first.events, [], "the first poll reports no event");
  linear.tick(60_000);
  return first;
}

const kinds = (answer: Answer) => answer.events.map((event) => [event.kind, event.key]);
const key = (issue: FakeIssue) => `linear/issue/${issue.id}`;

describe("linear-issue describe", () => {
  it("names its kinds, the kind that starts a run, and its watch settings, with no key", async () => {
    const answer = (await source.answer({ protocol: 1, verb: "describe" }, { env: {}, fetch: fakeLinear().fetch })) as Source["DESCRIBE"];
    assert.deepEqual(answer.kinds, ["matched", "updated"]);
    assert.deepEqual(answer.starts, ["matched"]);
    assert.deepEqual(Object.keys(answer.watch), ["team", "assignee", "labels", "states", "project", "priority", "new", "filter"]);
  });

  it("refuses a verb it does not know with a RequestError", async () => {
    await assert.rejects(source.answer({ protocol: 1, verb: "list" }, { env: {}, fetch: fakeLinear().fetch }), (error: Error) => error instanceof source.RequestError);
  });
});

describe("linear-issue poll", () => {
  it("starts from now: a ticket open at turn-on never gets matched, a new one does once", async () => {
    const { linear, poll } = setup({ assignee: "me" });
    const old = linear.add();
    linear.add({ assignee: ALICE });
    const first = await turnedOn(linear, poll);
    assert.deepEqual(Object.keys(first.cursor.known!), [old.id], "only the matching ticket is known");
    linear.change(old.id, { title: "a new title" });
    const fresh = linear.add({ title: "Fix the count", description: "It is off by one.", priority: 2, labels: { nodes: [{ name: "bug" }] } });
    const second = await poll();
    assert.deepEqual(kinds(second), [["matched", key(fresh)]]);
    const event = second.events[0]!;
    assert.equal(event.url, fresh.url);
    assert.deepEqual(event.actor, { name: "alice", trust: "member" });
    assert.deepEqual(event.text, { title: "Fix the count", description: "It is off by one." });
    assert.deepEqual(event.item, {
      identifier: fresh.identifier,
      number: fresh.number,
      team: "ENG",
      state: "Todo",
      stateType: "unstarted",
      priority: 2,
      labels: ["bug"],
      assignee: "me",
      project: "",
      branch: fresh.branchName,
    });
    assert.match(event.id, new RegExp(`^linear-issue-${fresh.id}-matched-[0-9a-f]{10}$`));
    linear.tick(60_000);
    assert.deepEqual((await poll()).events, [], "nothing changed, so nothing is reported");
  });

  it("reports updated when the status or the description of a known ticket changes, not the title", async () => {
    const { linear, poll } = setup();
    const a = linear.add();
    await turnedOn(linear, poll);
    const b = linear.add();
    const c = linear.add();
    await poll();
    linear.tick(60_000);
    linear.change(a.id, { state: STATES.doing });
    linear.change(b.id, { description: "More detail." });
    linear.change(c.id, { title: "only the title" });
    assert.deepEqual(kinds(await poll()), [
      ["updated", key(a)],
      ["updated", key(b)],
    ]);
  });

  it("reports matched when an open ticket starts to meet the conditions, such as a new label", async () => {
    const { linear, poll } = setup({ labels: ["bug", "Ready"] });
    const issue = linear.add({ labels: { nodes: [{ name: "bug" }] } });
    const first = await turnedOn(linear, poll);
    assert.deepEqual(first.cursor.known, {}, "it did not match at turn-on");
    linear.change(issue.id, { labels: { nodes: [{ name: "BUG" }, { name: "ready" }] } });
    assert.deepEqual(kinds(await poll()), [["matched", key(issue)]], "labels match in any case, and all of them must be there");
  });

  it("with new: true, leaves a ticket made before turn-on that starts to match", async () => {
    const { linear, poll } = setup({ labels: "bug", new: true });
    const old = linear.add();
    linear.tick(60_000);
    await turnedOn(linear, poll);
    linear.change(old.id, { labels: { nodes: [{ name: "bug" }] } });
    const fresh = linear.add({ labels: { nodes: [{ name: "bug" }] } });
    assert.deepEqual(kinds(await poll()), [["matched", key(fresh)]]);
  });

  it("gives no matched to a ticket that matched at turn-on, when it closes and opens again", async () => {
    const { linear, poll } = setup();
    const issue = linear.add();
    const first = await turnedOn(linear, poll);
    assert.deepEqual(first.cursor.old, [issue.id], "the cursor keeps the tickets that matched at turn-on");
    linear.change(issue.id, { state: STATES.done });
    const closed = await poll();
    assert.deepEqual(closed.events, []);
    assert.deepEqual(closed.cursor.known, {}, "the closed ticket leaves the known ids");
    const asked = linear.calls.filter((call) => call.operation === "Poll").at(-1)!.variables.filter;
    assert.match(JSON.stringify(asked), /"state":\{"type":\{"in":\["completed","canceled","duplicate"\]\}\}/, "the poll asked which tickets closed");
    linear.tick(60_000);
    linear.change(issue.id, { state: STATES.todo });
    const reopened = await poll();
    assert.deepEqual(reopened.events, [], "it matched at turn-on, so it never starts a run");
    assert.deepEqual(Object.keys(reopened.cursor.known!), [issue.id], "it is known again");
    linear.tick(60_000);
    linear.change(issue.id, { description: "More detail." });
    assert.deepEqual(kinds(await poll()), [["updated", key(issue)]]);
  });

  it("asks only for the closed tickets of the watched teams, or of every team when it names none", async () => {
    for (const [watch, team] of [[{ team: "ENG" }, true], [{}, false]] as const) {
      const { linear, poll } = setup(watch);
      await turnedOn(linear, poll);
      await poll();
      const asked = linear.calls.filter((call) => call.operation === "Poll").at(-1)!.variables.filter as { and: Array<{ or?: Array<{ and: unknown[] }> }> };
      const closed = asked.and[1]!.or![1]!.and;
      assert.deepEqual(closed.at(-1), { state: { type: { in: ["completed", "canceled", "duplicate"] } } });
      assert.equal(closed.length, team ? 2 : 1);
      if (team) assert.match(JSON.stringify(closed[0]), /"key":\{"eqIgnoreCase":"ENG"\}/);
    }
  });

  it("reports matched again for a ticket that matched after turn-on, then closed and opened again, and the claim dedupes it", async () => {
    const { linear, poll } = setup();
    await turnedOn(linear, poll);
    const issue = linear.add();
    assert.deepEqual(kinds(await poll()), [["matched", key(issue)]]);
    linear.tick(60_000);
    linear.change(issue.id, { state: STATES.canceled });
    const closed = await poll();
    assert.deepEqual([closed.events, closed.cursor.known], [[], {}]);
    linear.tick(60_000);
    linear.change(issue.id, { state: STATES.todo });
    // The same key comes again. sous's claim on linear/issue/<uuid> already exists, so no second run starts.
    assert.deepEqual(kinds(await poll()), [["matched", key(issue)]]);
  });

  it("forgets every known ticket that closes, past the first page of the poll", async () => {
    const { linear, poll } = setup({ assignee: "me" });
    await turnedOn(linear, poll);
    const issues = Array.from({ length: 300 }, () => linear.add());
    assert.equal((await poll()).events.length, 300);
    linear.tick(60_000);
    linear.add({ assignee: ALICE, state: STATES.done });
    for (const issue of issues) linear.change(issue.id, { state: STATES.done });
    const closed = await poll();
    assert.deepEqual(closed.events, []);
    assert.deepEqual(closed.cursor.known, {}, "all 300 closed tickets leave the known ids, with no cap");
  });

  it("forgets a ticket that closes into a status the watch names when it no longer meets the rest", async () => {
    const { linear, poll } = setup({ states: ["todo", "done"], assignee: "me", filter: { priority: { in: [0, 1] } } });
    await turnedOn(linear, poll);
    const kept = linear.add();
    const reassigned = linear.add();
    const reprioritized = linear.add();
    await poll();
    linear.tick(60_000);
    linear.change(kept.id, { state: STATES.done });
    linear.change(reassigned.id, { state: STATES.done, assignee: ALICE });
    linear.change(reprioritized.id, { state: STATES.done, priority: 3 });
    const stranger = linear.add({ state: STATES.done, assignee: ALICE });
    const answer = await poll();
    assert.deepEqual(kinds(answer), [["updated", key(kept)]], "only the ticket that still matches is reported");
    assert.deepEqual(Object.keys(answer.cursor.known!), [kept.id]);
    assert.ok(!Object.hasOwn(answer.cursor.known!, stranger.id));
  });

  it("keeps a ticket that closes into a status the watch names, and reports it updated", async () => {
    const { linear, poll } = setup({ states: ["Todo", "Done"] });
    const issue = linear.add();
    await turnedOn(linear, poll);
    linear.change(issue.id, { state: STATES.done });
    const answer = await poll();
    assert.deepEqual(kinds(answer), [["updated", key(issue)]]);
    assert.deepEqual(Object.keys(answer.cursor.known!), [issue.id]);
  });

  it("applies each condition: team, assignee, status, project, priority and a filter of Linear's own", async () => {
    const project = { id: "0f8e6c43-5b1a-4c55-9d7e-2b1f3a9c8d10", name: "Billing" };
    const checks: Array<[Record<string, unknown>, Partial<FakeIssue>, boolean]> = [
      [{ team: "eng" }, {}, true],
      [{ team: "Engineering" }, {}, true],
      [{ team: ["WEB", "OPS"] }, {}, false],
      [{ assignee: "me" }, { assignee: null }, false],
      [{ assignee: "alice@example.test" }, { assignee: ALICE }, true],
      [{ assignee: ["Alice Smith"] }, { assignee: ALICE }, true],
      [{ assignee: "alice" }, { assignee: ME }, false],
      [{}, { state: STATES.canceled }, false],
      [{ states: "in progress" }, { state: STATES.doing }, true],
      [{ states: "Todo" }, { state: STATES.doing }, false],
      [{ project: "billing" }, { project }, true],
      [{ project: project.id }, { project }, true],
      [{ project: "Billing" }, {}, false],
      [{ priority: ["urgent", "high"] }, { priority: 2 }, true],
      [{ priority: "normal" }, { priority: 3 }, true],
      [{ priority: 1 }, { priority: 0 }, false],
      [{ filter: { priority: { in: [4] } } }, { priority: 4 }, true],
      [{ filter: { priority: { in: [4] } } }, { priority: 1 }, false],
    ];
    for (const [watch, over, matches] of checks) {
      const { linear, poll } = setup(watch);
      await turnedOn(linear, poll);
      linear.add(over);
      assert.equal((await poll()).events.length, matches ? 1 : 0, `${JSON.stringify(watch)} with ${JSON.stringify(over)}`);
    }
  });

  it("tells who wrote it: self, an integration, a guest, a member, a bot with no creator, or unknown", async () => {
    const authors: Array<[Partial<FakeIssue>, string, string]> = [
      [{ creator: { ...ME, guest: false, app: false } }, "self", "me"],
      [{ creator: { name: "Sentry", displayName: "sentry", isMe: false, guest: false, app: true } }, "bot", "sentry"],
      [{ creator: { name: "Gus Guest", displayName: "gus", isMe: false, guest: true, app: false } }, "outside", "gus"],
      [{}, "member", "alice"],
      [{ creator: null, botActor: { name: "Zapier", type: "zapier" } }, "bot", "Zapier"],
      [{ creator: null }, "unknown", "unknown"],
    ];
    for (const [over, trust, name] of authors) {
      const { linear, poll } = setup();
      await turnedOn(linear, poll);
      linear.add(over);
      assert.deepEqual((await poll()).events[0]!.actor, { name, trust }, JSON.stringify(over));
    }
  });

  it("reads many pages: the first poll and a later one go on with more: true, and lose nothing", async () => {
    const { linear, ask } = setup();
    const total = source.PAGES_PER_CALL * 100 + 50;
    for (let i = 0; i < total; i++) linear.add();
    linear.tick(5 * 60_000);
    let answer = await ask({ verb: "poll", cursor: null });
    assert.equal(answer.more, true, "the first poll needs a second call");
    answer = await ask({ verb: "poll", cursor: answer.cursor });
    assert.equal(answer.more, false);
    assert.equal(Object.keys(answer.cursor.known!).length, total);
    linear.tick(60_000);
    for (let i = 0; i < total; i++) linear.add();
    const keys = new Set<string>();
    let calls = 0;
    let cursor = answer.cursor;
    do {
      answer = await ask({ verb: "poll", cursor });
      cursor = answer.cursor;
      calls++;
      for (const event of answer.events) keys.add(event.key);
    } while (answer.more);
    assert.equal(calls, Math.ceil(total / 50 / source.PAGES_PER_CALL));
    assert.equal(keys.size, total, "each new ticket is reported once");
    assert.equal(Object.keys(cursor.known!).length, total * 2);
  });

  it("answers more: true once a call has read pages for its time budget, and loses nothing", async () => {
    const { linear, env } = setup();
    const total = 450;
    for (let i = 0; i < total; i++) linear.add();
    linear.tick(5 * 60_000);
    // Each page takes a third of the budget, so a call reads three pages and answers.
    let time = 0;
    const slow = (async (input: string | URL | Request, init?: RequestInit) => {
      time += source.CALL_BUDGET_MS / 3;
      return linear.fetch(input as string, init);
    }) as typeof fetch;
    const ask = async (cursor: unknown) => (await source.answer({ protocol: 1, watch: {}, verb: "poll", cursor }, { env, fetch: slow, now: linear.clock, clock: () => time })) as Answer;
    let answer = await ask(null);
    assert.deepEqual([answer.more, linear.calls.length], [true, 3], "the first call read three pages of five");
    answer = await ask(answer.cursor);
    assert.equal(answer.more, false);
    assert.equal(Object.keys(answer.cursor.known!).length, total);
    linear.tick(60_000);
    for (let i = 0; i < total; i++) linear.add();
    const keys = new Set<string>();
    let cursor = answer.cursor;
    let calls = 0;
    do {
      answer = await ask(cursor);
      cursor = answer.cursor;
      calls++;
      for (const event of answer.events) keys.add(event.key);
    } while (answer.more);
    assert.equal(calls, Math.ceil(total / 50 / 3), "each call of the later poll read three pages of 50");
    assert.equal(keys.size, total, "each new ticket is reported once");
  });

  it("waits as long as Linear's Retry-After asks on a 429", async () => {
    const { env } = setup();
    const busy = (async () => new Response("Too Many Requests", { status: 429, headers: { "retry-after": "600" } })) as typeof fetch;
    await assert.rejects(source.answer({ protocol: 1, verb: "poll", watch: {}, cursor: null }, { env, fetch: busy }), (error: Error & { wait?: number }) => {
      assert.ok(error instanceof source.WaitError, error.message);
      assert.equal(error.wait, 600);
      return true;
    });
  });

  it("fails the poll when the rate limit is used up, with a wait until it resets", async () => {
    const { env } = setup();
    const reset = Date.now() + 900_000;
    const spent = (async () =>
      new Response(JSON.stringify({ errors: [{ message: "Rate limit exceeded", extensions: { code: "RATELIMITED" } }] }), {
        status: 400,
        headers: { "content-type": "application/json", "x-ratelimit-requests-remaining": "0", "x-ratelimit-requests-reset": String(reset) },
      })) as typeof fetch;
    await assert.rejects(source.answer({ protocol: 1, verb: "poll", watch: {}, cursor: null }, { env, fetch: spent }), (error: Error & { wait?: number }) => {
      assert.ok(error instanceof source.WaitError, error.message);
      assert.match(error.message, /rate limit for this key is used up/);
      assert.ok(error.wait! >= 900 && error.wait! <= 910, String(error.wait));
      return true;
    });
  });

  it("still asks for a wait when Linear sends a reset time that is not a time", async () => {
    const { env } = setup();
    for (const reset of ["soon", "1e20"]) {
      const spent = (async () =>
        new Response(JSON.stringify({ errors: [{ message: "Rate limit exceeded", extensions: { code: "RATELIMITED" } }] }), {
          status: 400,
          headers: { "content-type": "application/json", "x-ratelimit-requests-remaining": "0", "x-ratelimit-requests-reset": reset },
        })) as typeof fetch;
      await assert.rejects(source.answer({ protocol: 1, verb: "poll", watch: {}, cursor: null }, { env, fetch: spent }), (error: Error & { wait?: number }) => {
        assert.ok(error instanceof source.WaitError, `${reset}: ${error.message}`);
        assert.equal(error.wait, 60);
        return true;
      });
    }
  });

  it("asks sous to wait when few requests are left in the rate limit", async () => {
    const { linear, poll } = setup();
    linear.remaining = 20;
    const answer = await poll();
    assert.ok(answer.next! >= 1800, `next is ${answer.next}`);
  });
});

describe("linear-issue get", () => {
  it("finds a ticket by its URL or its key, and says why one does not match", async () => {
    const { linear, ask } = setup({ labels: "bug" });
    const bug = linear.add({ labels: { nodes: [{ name: "bug" }] } });
    const plain = linear.add();
    const byUrl = await ask<GetAnswer>({ verb: "get", url: bug.url });
    assert.equal(byUrl.matches, true);
    assert.equal(byUrl.event!.key, key(bug));
    assert.equal(byUrl.event!.kind, "matched");
    const byKey = await ask<GetAnswer>({ verb: "get", key: key(plain) });
    assert.deepEqual([byKey.matches, byKey.why], [false, 'it lacks the label "bug"']);
    linear.change(bug.id, { state: STATES.done });
    assert.equal((await ask<GetAnswer>({ verb: "get", key: key(bug), url: bug.url })).why, "it is Done");
    linear.change(bug.id, { state: STATES.todo, archivedAt: linear.clock.toISOString() });
    assert.equal((await ask<GetAnswer>({ verb: "get", key: key(bug) })).why, "it is archived");
  });

  it("leaves to Linear what watch.filter means, and says so", async () => {
    const { linear, ask } = setup({ filter: { priority: { in: [1] } } });
    const issue = linear.add({ priority: 3 });
    assert.deepEqual(await ask<GetAnswer>({ verb: "get", key: key(issue) }).then((answer) => [answer.matches, answer.why]), [false, "it does not meet watch.filter"]);
  });

  it("finds a ticket by its key before the URL's identifier, so a ticket that moved team is still found", async () => {
    const { linear, ask } = setup();
    const issue = linear.add();
    const oldUrl = issue.url;
    linear.change(issue.id, { identifier: "WEB-7", team: { key: "WEB", name: "Web" }, url: "https://linear.app/acme/issue/WEB-7/ticket-1" });
    Object.assign(issue, { previousIdentifiers: ["ENG-1"] });
    linear.calls.length = 0;
    const answer = await ask<GetAnswer>({ verb: "get", key: key(issue), url: oldUrl });
    assert.equal(answer.event!.key, key(issue));
    assert.equal(answer.event!.item.identifier, "WEB-7");
    assert.deepEqual(linear.calls.find((call) => call.operation === "One")!.variables, { id: issue.id }, "it asked Linear by the UUID");
    assert.deepEqual(await ask({ verb: "get", url: oldUrl }), { matches: false, why: "Linear has no ticket ENG-1, or the key cannot read it" }, "a URL alone still goes by its identifier");
  });

  it("refuses a URL that names another ticket than the key, a link elsewhere, and a ticket Linear lacks", async () => {
    const { linear, ask } = setup();
    const a = linear.add();
    const b = linear.add();
    await assert.rejects(ask({ verb: "get", key: key(b), url: a.url }), new RegExp(`is the ticket ${a.id}, not the item linear/issue/${b.id}`));
    await assert.rejects(ask({ verb: "get", url: "https://github.com/acme/api/issues/1" }), /not a link to a Linear ticket/);
    await assert.rejects(ask({ verb: "get", key: "github/pull/1" }), /not a key of this source/);
  });

  it("answers that a ticket Linear lacks is gone, by its URL or its key, with no event", async () => {
    const { linear, ask } = setup();
    const a = linear.add();
    assert.deepEqual(await ask({ verb: "get", url: "https://linear.app/acme/issue/ENG-99" }), { matches: false, why: "Linear has no ticket ENG-99, or the key cannot read it" });
    linear.issues.splice(linear.issues.indexOf(a), 1);
    assert.deepEqual(await ask({ verb: "get", key: key(a), url: a.url }), { matches: false, why: `Linear has no ticket ${a.id}, or the key cannot read it` });
  });
});

describe("linear-issue get of a ticket in a team the watch leaves out", () => {
  it("answers that it fails the watch, with no event, so an agent's dry run reads no other team's words", async () => {
    const { linear, ask } = setup({ team: "ENG" });
    const issue = linear.add({ team: { key: "OPS", name: "Operations" }, title: "a private plan" });
    assert.deepEqual(await ask({ verb: "get", key: key(issue) }), { matches: false, why: 'it is in the team OPS, not "ENG"' });
    const mine = linear.add();
    assert.equal((await ask<GetAnswer>({ verb: "get", key: key(mine) })).event!.key, key(mine), "a ticket of the watched team still has its event");
  });
});

describe("linear-issue errors", () => {
  it("needs the key, a key Linear takes, and right watch values", async () => {
    const linear = fakeLinear();
    const url = "https://api.linear.test/graphql";
    const call = (watch: unknown, env: Record<string, string>) => source.answer({ protocol: 1, verb: "poll", watch, cursor: null }, { env, fetch: linear.fetch });
    await assert.rejects(call({}, {}), /LINEAR_API_KEY is not set/);
    await assert.rejects(call({}, { LINEAR_API_KEY: "lin_api_wrong", SOUS_LINEAR_API_URL: url }), /Linear refused LINEAR_API_KEY/);
    await assert.rejects(call({ priority: "soon" }, { LINEAR_API_KEY: linear.key }), /watch\.priority takes/);
    await assert.rejects(call({ team: [""] }, { LINEAR_API_KEY: linear.key }), /watch\.team takes a word/);
    await assert.rejects(call({ new: "yes" }, { LINEAR_API_KEY: linear.key }), /watch\.new takes true or false/);
    await assert.rejects(call({ filter: [] }, { LINEAR_API_KEY: linear.key }), /watch\.filter takes a Linear IssueFilter/);
  });

  it("reports what Linear says of a filter it refuses", async () => {
    const { ask } = setup({ filter: { colour: { eq: "red" } } });
    await assert.rejects(ask({ verb: "poll", cursor: null }), /Linear answered: Field "colour" is not defined/);
  });

  it("sends a personal key as it is and an OAuth token after Bearer", async () => {
    const linear = fakeLinear();
    linear.key = "Bearer oauth-token";
    const answer = (await source.answer({ protocol: 1, verb: "poll", watch: {}, cursor: null }, { env: { LINEAR_API_KEY: "oauth-token" }, fetch: linear.fetch })) as Answer;
    assert.equal(answer.more, false);
  });

  it("refuses a cursor it did not write", async () => {
    const { ask } = setup();
    await assert.rejects(ask({ verb: "poll", cursor: { since: "2026-01-01T00:00:00Z" } }), /not one this source wrote/);
  });
});
