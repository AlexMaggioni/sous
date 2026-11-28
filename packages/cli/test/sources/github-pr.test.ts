import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { checkEvent } from "@sous-run/engine/testing";
import { fakeGithub, type FakeGithub } from "../helpers/fake-github.js";

// The github-pr source against a fake GitHub: its first poll, the events of later polls, its get,
// and the errors it reports. The source is plain JavaScript that sous ships, so the test loads it
// by URL.

interface Answer {
  cursor: { since?: string; known?: Record<string, string>; pass?: unknown; me?: string; etag?: string };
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
  FIRST_POLL_PASSES: number;
  RequestError: new (message: string) => Error;
}

const FILE = join(import.meta.dirname, "..", "..", "sources", "github-pr.mjs");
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
  const gh = fakeGithub();
  const env = { SOUS_GITHUB_TOKEN: gh.token, SOUS_GITHUB_API_URL: "https://api.github.test" };
  const w = { repo: "acme/api", ...watch };
  const ask = async <T = Answer>(request: Record<string, unknown>) => checked((await source.answer({ protocol: 1, watch: w, ...request }, { env, fetch: gh.fetch, now: gh.clock })) as T);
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
  return { gh, env, ask, poll, cursor: () => cursor };
}

/** Wrap the fake's fetch so that `then` runs right after each answer to a URL that `match` finds.
 *  The answer is already written by then, so `then` changes what the next call sees. */
function afterEach(gh: FakeGithub, match: RegExp, then: () => void) {
  const real = gh.fetch;
  gh.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const answer = await real(input, init);
    if (match.test(String(input))) then();
    return answer;
  }) as typeof fetch;
}

/** Turn on: a first poll whose events sous drops, then a minute on the clock. */
async function turnedOn(gh: FakeGithub, poll: () => Promise<Answer>) {
  const first = await poll();
  assert.deepEqual(first.events, [], "the first poll reports no event");
  gh.tick(60_000);
  return first;
}

describe("github-pr describe", () => {
  it("names its kinds, the kind that starts a run, and its watch settings, with no token", async () => {
    const answer = (await source.answer({ protocol: 1, verb: "describe" }, { env: {}, fetch: fakeGithub().fetch })) as Source["DESCRIBE"];
    assert.deepEqual(answer.kinds, ["matched", "updated"]);
    assert.deepEqual(answer.starts, ["matched"]);
    assert.deepEqual(Object.keys(answer.watch), ["repo", "base", "labels", "author", "assignee", "reviewRequested", "draft", "new"]);
  });

  it("refuses a verb it does not know with a RequestError", async () => {
    await assert.rejects(source.answer({ protocol: 1, verb: "list" }, { env: {}, fetch: fakeGithub().fetch }), (error: Error) => error instanceof source.RequestError);
  });
});

describe("github-pr poll", () => {
  it("starts from now: a pull request open at turn-on never gets matched, a new one does once", async () => {
    const { gh, poll } = setup();
    gh.add(1001);
    gh.add(1002, { labels: [{ name: "bug" }] });
    const first = await turnedOn(gh, poll);
    assert.deepEqual(Object.keys(first.cursor.known!).sort(), ["1001", "1002"]);
    assert.equal(first.cursor.me, "me-login");
    gh.change(1001, { title: "edited" });
    gh.add(1003, { title: "Fix the count", body: "It is off by one." });
    const second = await poll();
    assert.deepEqual(
      second.events.map((event) => [event.kind, event.key]),
      [["matched", "github/pull/1003"]],
    );
    const event = second.events[0]!;
    assert.equal(event.url, "https://github.com/acme/api/pull/3");
    assert.deepEqual(event.actor, { name: "bob", trust: "member" });
    assert.deepEqual(event.text, { title: "Fix the count", body: "It is off by one." });
    assert.deepEqual(event.item, { repo: "acme/api", number: 3, head: gh.pulls[2]!.head.sha, branch: "branch-3", base: "main", draft: false, labels: [], author: "bob", fork: false });
    assert.match(event.id, /^github-pull-1003-matched-[0-9a-f]{7}$/);
    gh.tick(60_000);
    const third = await poll();
    assert.deepEqual(third.events, [], "nothing changed, so nothing is reported");
  });

  it("reports updated for a new head commit of a known pull request, open at turn-on or matched since", async () => {
    const { gh, poll } = setup();
    gh.add(1001);
    await turnedOn(gh, poll);
    gh.add(1002);
    await poll();
    gh.tick(60_000);
    gh.change(1001, { head: { ...gh.pulls[0]!.head, sha: "b".repeat(40) } });
    gh.change(1002, { head: { ...gh.pulls[1]!.head, sha: "c".repeat(40) } });
    gh.change(1002, { title: "only the title" });
    const answer = await poll();
    assert.deepEqual(
      answer.events.map((event) => [event.kind, event.key, event.id.slice(-7)]),
      [
        ["updated", "github/pull/1001", "bbbbbbb"],
        ["updated", "github/pull/1002", "ccccccc"],
      ],
    );
  });

  it("reports matched when an open pull request starts to meet the conditions, such as a new label", async () => {
    const { gh, poll } = setup({ labels: ["bug", "Ready"] });
    gh.add(1001, { labels: [{ name: "bug" }] });
    const first = await turnedOn(gh, poll);
    assert.deepEqual(first.cursor.known, {}, "it did not match at turn-on");
    gh.change(1001, { labels: [{ name: "BUG" }, { name: "ready" }] });
    assert.deepEqual((await poll()).events.map((event) => event.kind), ["matched"], "labels match in any case, and all of them must be there");
  });

  it("with new: true, leaves a pull request opened before turn-on that starts to match", async () => {
    const { gh, poll } = setup({ labels: "bug", new: true });
    gh.add(1001);
    gh.tick(60_000);
    await turnedOn(gh, poll);
    gh.change(1001, { labels: [{ name: "bug" }] });
    gh.add(1002, { labels: [{ name: "bug" }] });
    assert.deepEqual((await poll()).events.map((event) => event.key), ["github/pull/1002"]);
  });

  it("gives no matched to a pull request that matched at turn-on, when it closes and opens again", async () => {
    const { gh, poll } = setup();
    gh.add(1001);
    await turnedOn(gh, poll);
    gh.change(1001, { state: "closed" });
    const closed = await poll();
    assert.deepEqual(closed.events, []);
    assert.deepEqual(closed.cursor.known, {}, "a closed pull request leaves known");
    gh.tick(60_000);
    gh.change(1001, { state: "open" });
    const reopened = await poll();
    assert.deepEqual(reopened.events, [], "it matched at turn-on, so it never gets matched");
    assert.deepEqual(Object.keys(reopened.cursor.known!), ["1001"]);
    gh.tick(60_000);
    gh.change(1001, { head: { ...gh.pulls[0]!.head, sha: "f".repeat(40) } });
    assert.deepEqual((await poll()).events.map((event) => event.kind), ["updated"], "a new head commit after that is an update");
  });

  it("reports matched again for a pull request that matched after turn-on, then closed and opened again, and the claim dedupes it", async () => {
    const { gh, poll } = setup();
    await turnedOn(gh, poll);
    gh.add(1001);
    assert.deepEqual((await poll()).events.map((event) => event.kind), ["matched"]);
    gh.tick(60_000);
    gh.change(1001, { state: "closed" });
    assert.deepEqual((await poll()).events, []);
    gh.tick(60_000);
    gh.change(1001, { state: "open" });
    const again = await poll();
    // The key is the same, and sous already holds its claim, so this event starts nothing.
    assert.deepEqual(
      again.events.map((event) => [event.kind, event.key]),
      [["matched", "github/pull/1001"]],
    );
  });

  it("forgets a pull request that matched at turn-on once it is merged, so the cursor stays small", async () => {
    const { gh, poll } = setup();
    gh.add(1001);
    gh.add(1002);
    const first = await turnedOn(gh, poll);
    assert.deepEqual((first.cursor as { old?: string[] }).old!.sort(), ["1001", "1002"]);
    gh.change(1001, { state: "closed", merged_at: gh.clock.toISOString() });
    gh.change(1002, { state: "closed" });
    const after = await poll();
    assert.deepEqual((after.cursor as { old?: string[] }).old, ["1002"], "a merged pull request cannot open again, a closed one can");
  });

  it("applies each condition: draft, base, author, assignee and a review asked of a person or a team", async () => {
    const checks: Array<[Record<string, unknown>, Partial<Parameters<FakeGithub["add"]>[1]>, boolean]> = [
      [{}, { draft: true }, false],
      [{ draft: true }, { draft: true }, true],
      [{ draft: "any" }, { draft: true }, true],
      [{ base: ["main", "release"] }, { base: { ref: "release", repo: { full_name: "acme/api" } } }, true],
      [{ base: "main" }, { base: { ref: "dev", repo: { full_name: "acme/api" } } }, false],
      [{ author: "me" }, { user: { login: "Me-Login", type: "User" } }, true],
      [{ author: ["alice", "carol"] }, {}, false],
      [{ assignee: "me" }, { assignees: [{ login: "me-login" }] }, true],
      [{ assignee: "me" }, { assignees: [{ login: "alice" }] }, false],
      [{ reviewRequested: "me" }, { requested_reviewers: [{ login: "me-login" }] }, true],
      [{ reviewRequested: "acme/core" }, { requested_teams: [{ slug: "core" }] }, true],
      [{ reviewRequested: "acme/core" }, { requested_teams: [{ slug: "web" }] }, false],
    ];
    for (const [watch, pull, matches] of checks) {
      const { gh, poll } = setup(watch);
      await turnedOn(gh, poll);
      gh.add(1001, pull);
      assert.equal((await poll()).events.length, matches ? 1 : 0, `${JSON.stringify(watch)} with ${JSON.stringify(pull)}`);
    }
  });

  it("tells who wrote it: self, a bot, a member, an outside person, or unknown", async () => {
    const authors: Array<[Partial<Parameters<FakeGithub["add"]>[1]>, string]> = [
      [{ user: { login: "me-login", type: "User" }, author_association: "OWNER" }, "self"],
      [{ user: { login: "dependabot[bot]", type: "Bot" }, author_association: "NONE" }, "bot"],
      [{ author_association: "COLLABORATOR" }, "member"],
      [{ author_association: "FIRST_TIME_CONTRIBUTOR" }, "outside"],
      [{ author_association: "CONTRIBUTOR" }, "outside"],
      [{ author_association: "MANNEQUIN" }, "unknown"],
    ];
    for (const [pull, trust] of authors) {
      const { gh, poll } = setup();
      await turnedOn(gh, poll);
      gh.add(1001, pull);
      assert.equal((await poll()).events[0]!.actor.trust, trust, JSON.stringify(pull));
    }
  });

  it("marks a pull request from a fork, and from a fork that is gone", async () => {
    const { gh, poll } = setup();
    await turnedOn(gh, poll);
    gh.add(1001, { head: { sha: "d".repeat(40), ref: "patch", repo: { full_name: "eve/api" } } });
    gh.add(1002, { head: { sha: "e".repeat(40), ref: "patch", repo: null } });
    assert.deepEqual((await poll()).events.map((event) => event.item.fork), [true, true]);
  });

  it("sends the ETag of its last read, and a 304 changes nothing", async () => {
    const { gh, poll } = setup();
    await turnedOn(gh, poll);
    gh.add(1001);
    const read = await poll();
    assert.ok(read.cursor.etag, "the cursor keeps the ETag");
    gh.tick(60_000);
    const before = gh.calls.length;
    const again = await poll();
    assert.deepEqual(again.events, []);
    assert.deepEqual(again.cursor, read.cursor, "a 304 keeps the cursor");
    assert.equal(gh.calls[before]!.etag, read.cursor.etag);
  });

  it("reads many pages: the first poll and a later one go on with more: true, and lose nothing", async () => {
    const { gh, ask } = setup();
    const total = source.PAGES_PER_CALL * 100 + 50;
    for (let i = 0; i < total; i++) gh.add(10_000 + i);
    gh.tick(5 * 60_000);
    // The first poll reads the 11 pages of open pull requests twice, so it needs three calls.
    let answer = await ask({ verb: "poll", cursor: null });
    assert.equal(answer.more, true, "the first poll needs a second call");
    answer = await ask({ verb: "poll", cursor: answer.cursor });
    assert.equal(answer.more, true, "the first poll needs a third call");
    answer = await ask({ verb: "poll", cursor: answer.cursor });
    assert.equal(answer.more, false);
    assert.equal(Object.keys(answer.cursor.known!).length, total);
    gh.tick(60_000);
    for (let i = 0; i < total; i++) gh.add(100_000 + i);
    const keys = new Set<string>();
    let calls = 0;
    let cursor = answer.cursor;
    do {
      answer = await ask({ verb: "poll", cursor });
      cursor = answer.cursor;
      calls++;
      for (const event of answer.events) keys.add(event.key);
    } while (answer.more);
    assert.equal(calls, 2);
    assert.equal(keys.size, total, "each new pull request is reported once");
    assert.equal(Object.keys(cursor.known!).length, total * 2);
  });

  it("answers more: true once a call has read pages for its time budget, and loses nothing", async () => {
    const { gh, env } = setup();
    const total = 450;
    for (let i = 0; i < total; i++) gh.add(10_000 + i);
    gh.tick(5 * 60_000);
    // Each page takes a third of the budget, so a call reads three pages and answers.
    let time = 0;
    const slow = (async (input: string | URL | Request, init?: RequestInit) => {
      time += source.CALL_BUDGET_MS / 3;
      return gh.fetch(input as string, init);
    }) as typeof fetch;
    const ask = async (cursor: unknown) => (await source.answer({ protocol: 1, watch: { repo: "acme/api" }, verb: "poll", cursor }, { env, fetch: slow, now: gh.clock, clock: () => time })) as Answer;
    const pages = () => gh.calls.filter((call) => call.path.includes("/pulls?")).length;
    let answer = await ask(null);
    assert.deepEqual([answer.more, pages()], [true, 2], "the first call read /user and two pages");
    let calls = 1;
    while (answer.more) {
      answer = await ask(answer.cursor);
      calls++;
    }
    assert.equal(Object.keys(answer.cursor.known!).length, total);
    assert.ok(calls > 2, "the first poll took more than one call");
    gh.tick(60_000);
    for (let i = 0; i < total; i++) gh.add(100_000 + i);
    const keys = new Set<string>();
    let cursor = answer.cursor;
    calls = 0;
    do {
      answer = await ask(cursor);
      cursor = answer.cursor;
      calls++;
      for (const event of answer.events) keys.add(event.key);
    } while (answer.more);
    assert.ok(calls > 1, "the later poll took more than one call");
    assert.equal(keys.size, total, "each new pull request is reported once");
  });

  it("misses no open pull request at turn-on when another one closes between two pages", async () => {
    const { gh, poll } = setup();
    for (let id = 1850; id <= 2000; id++) gh.add(id);
    // Page 1 holds 2000 down to 1901. Once it is read, 1950 closes, so 1900 moves up to page 1.
    let closed = false;
    afterEach(gh, /state=open.*&page=1$/, () => {
      if (closed) return;
      closed = true;
      gh.change(1950, { state: "closed" });
    });
    await turnedOn(gh, poll);
    const pull = gh.pulls.find((each) => each.id === 1900)!;
    gh.change(1900, { head: { ...pull.head, sha: "a".repeat(40) } });
    assert.deepEqual(
      (await poll()).events.map((event) => [event.kind, event.key]),
      [["updated", "github/pull/1900"]],
      "1900 was open at turn-on, so a new head commit is an update and never a match",
    );
  });

  it("fails the first poll when a pull request closes during every read of the open list, and says the limit", async () => {
    const { gh, poll } = setup();
    for (let id = 1001; id <= 1020; id++) gh.add(id);
    let next = 1001;
    afterEach(gh, /state=open.*&page=1$/, () => gh.change(next++, { state: "closed" }));
    await assert.rejects(poll(), new RegExp(`left the list during each of ${source.FIRST_POLL_PASSES} reads of its open pull requests`));
  });

  it("misses no pull request in a later poll when another one moves to another base between two pages", async () => {
    const { gh, poll } = setup({ base: "main" });
    await turnedOn(gh, poll);
    for (let id = 2000; id < 2150; id++) gh.add(id);
    // Page 1 holds 2149 down to 2050. Once it is read, 2149 moves to the base dev.
    let moved = false;
    afterEach(gh, /state=all.*&page=1$/, () => {
      if (moved) return;
      moved = true;
      gh.tick(1000);
      gh.change(2149, { base: { ref: "dev", repo: { full_name: "acme/api" } } });
    });
    const keys = (await poll()).events.map((event) => event.key).sort();
    const all = gh.pulls.map((pull) => `github/pull/${pull.id}`).sort();
    assert.deepEqual(keys, all, "each pull request read on main is matched once, 2049 too");
    assert.ok(!gh.calls.some((call) => call.path.includes("state=all") && call.path.includes("base=")), "a later poll reads every base");
  });

  it("fails the poll and the get when GitHub names the repository otherwise, after a rename or a transfer", async () => {
    const renamed = /GitHub now names the repository acme\/api-v2, not acme\/api\..*Change watch\.repo to "acme\/api-v2"/;
    const moved = { base: { ref: "main", repo: { full_name: "acme/api-v2" } }, head: { sha: "c".repeat(40), ref: "patch", repo: { full_name: "acme/api-v2" } } };
    const { gh, ask, poll } = setup();
    gh.add(1001);
    await turnedOn(gh, poll);
    // GitHub still answers at the old path, and every pull request carries the new name.
    gh.change(1001, moved);
    gh.add(1002, moved);
    await assert.rejects(poll(), renamed);
    await assert.rejects(ask({ verb: "get", key: "github/pull/1002" }), renamed);
    await assert.rejects(ask({ verb: "get", url: "https://github.com/acme/api/pull/2" }), renamed);
    const fresh = setup();
    fresh.gh.add(1001, moved);
    await assert.rejects(fresh.poll(), renamed, "the first poll fails too");
  });

  it("fails when GitHub answers 200 with a body that is not JSON, such as a proxy's page, and moves no cursor", async () => {
    const { gh, ask, poll } = setup();
    gh.add(1001);
    await turnedOn(gh, poll);
    gh.add(1002);
    const real = gh.fetch;
    for (const text of ["<html><body>Sign in to the proxy</body></html>", ""]) {
      const proxied = (match: RegExp) => (async (input: string | URL | Request, init?: RequestInit) => (match.test(String(input)) ? new Response(text, { status: 200, headers: { "content-type": "text/html" } }) : real(input, init))) as typeof fetch;
      gh.fetch = proxied(/\/pulls\?/);
      await assert.rejects(poll(), /GitHub answered 200 for \/repos\/acme\/api\/pulls\?state=all.*, but not with a JSON list/, `a later poll, with ${JSON.stringify(text)}`);
      await assert.rejects(ask({ verb: "poll", cursor: null }), /but not with a JSON list/, "a first poll");
      await assert.rejects(ask({ verb: "get", key: "github/pull/1002" }), /but not with a JSON list/, "a get by key");
      gh.fetch = proxied(/\/pulls\/\d+$/);
      await assert.rejects(ask({ verb: "get", url: "https://github.com/acme/api/pull/2" }), /GitHub answered 200 for \/repos\/acme\/api\/pulls\/2, but not with a JSON object/, "a get by URL");
      gh.fetch = proxied(/\/user$/);
      await assert.rejects(ask({ verb: "poll", cursor: null }), /GitHub answered 200 for \/user, but not with a JSON object/, "the token's owner");
    }
    gh.fetch = real;
    assert.deepEqual((await poll()).events.map((event) => event.key), ["github/pull/1002"], "the failed polls moved no cursor");
  });

  it("fails the poll on GitHub's secondary rate limit, with the wait it asks for", async () => {
    const { gh, env } = setup();
    const limited = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname;
      if (path === "/user") return gh.fetch(input, init);
      return new Response(JSON.stringify({ message: "You have exceeded a secondary rate limit." }), { status: 403, headers: { "content-type": "application/json", "retry-after": "120", "x-ratelimit-remaining": "3000" } });
    }) as typeof fetch;
    const waits = (message: RegExp, seconds: number) => (error: Error & { wait?: number }) => error instanceof source.WaitError && message.test(error.message) && error.wait === seconds;
    await assert.rejects(source.answer({ protocol: 1, verb: "poll", watch: { repo: "acme/api" }, cursor: null }, { env, fetch: limited, now: gh.clock }), waits(/secondary rate limit asks this token to wait 120 seconds/, 120));
    const noHeader = (async () => new Response(JSON.stringify({ message: "You have exceeded a secondary rate limit." }), { status: 429, headers: { "content-type": "application/json" } })) as typeof fetch;
    await assert.rejects(source.answer({ protocol: 1, verb: "poll", watch: { repo: "acme/api" }, cursor: null }, { env, fetch: noHeader, now: gh.clock }), waits(/secondary rate limit asks this token to wait 60 seconds/, 60));
  });

  it("fails the poll when the rate limit is used up, with a wait until it resets", async () => {
    const { env } = setup();
    const reset = Math.ceil(Date.now() / 1000) + 1200;
    const spent = (async () => new Response(JSON.stringify({ message: "API rate limit exceeded" }), { status: 403, headers: { "content-type": "application/json", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } })) as typeof fetch;
    await assert.rejects(source.answer({ protocol: 1, verb: "poll", watch: { repo: "acme/api" }, cursor: null }, { env, fetch: spent }), (error: Error & { wait?: number }) => {
      assert.ok(error instanceof source.WaitError, error.message);
      assert.match(error.message, /rate limit for this token is used up/);
      assert.ok(error.wait! >= 1200 && error.wait! <= 1210, String(error.wait));
      return true;
    });
  });

  it("asks sous to wait when few calls are left in the rate limit", async () => {
    const { gh, poll } = setup();
    gh.remaining = 20;
    const answer = await poll();
    assert.ok(answer.next! >= 1800, `next is ${answer.next}`);
  });
});

describe("github-pr get", () => {
  it("finds a pull request by its URL or its key, and says why one does not match", async () => {
    const { gh, ask } = setup({ labels: "bug" });
    gh.add(1001, { labels: [{ name: "bug" }] });
    gh.add(1002);
    const byUrl = await ask<GetAnswer>({ verb: "get", url: "https://github.com/acme/api/pull/1" });
    assert.equal(byUrl.matches, true);
    assert.equal(byUrl.event!.key, "github/pull/1001");
    assert.equal(byUrl.event!.kind, "matched");
    const byKey = await ask<GetAnswer>({ verb: "get", key: "github/pull/1002" });
    assert.deepEqual([byKey.matches, byKey.why], [false, 'it lacks the label "bug"']);
    gh.change(1001, { state: "closed", merged_at: gh.clock.toISOString() });
    assert.equal((await ask<GetAnswer>({ verb: "get", key: "github/pull/1001", url: "https://github.com/acme/api/pull/1" })).why, "it is merged");
  });

  it("refuses a URL that names another pull request than the key, and a key it cannot find", async () => {
    const { gh, ask } = setup();
    gh.add(1001);
    gh.add(1002);
    await assert.rejects(ask({ verb: "get", key: "github/pull/1002", url: "https://github.com/acme/api/pull/1" }), /is pull request 1001, not the item github\/pull\/1002/);
    await assert.rejects(ask({ verb: "get", key: "github/pull/9" }), /Give its URL instead/);
    await assert.rejects(ask({ verb: "get", url: "https://gitlab.com/acme/api/-/merge_requests/1" }), /not a link to a GitHub pull request/);
  });

  it("takes a link on the host of GitHub Enterprise when SOUS_GITHUB_API_URL names one", async () => {
    const gh = fakeGithub();
    gh.add(1001);
    // GitHub Enterprise Server puts its API under /api/v3, which the fake does not.
    const server = ((input: string, init?: RequestInit) => gh.fetch(String(input).replace("/api/v3/", "/"), init)) as typeof fetch;
    const get = (url: string, api: string) =>
      source.answer({ protocol: 1, verb: "get", watch: { repo: "acme/api" }, url }, { env: { SOUS_GITHUB_TOKEN: gh.token, SOUS_GITHUB_API_URL: api }, fetch: server, now: gh.clock }) as Promise<GetAnswer>;
    gh.change(1001, { html_url: "https://ghe.example.com/acme/api/pull/1" });
    assert.equal((await get("https://ghe.example.com/acme/api/pull/1", "https://ghe.example.com/api/v3")).event!.key, "github/ghe.example.com/pull/1001");
    gh.change(1001, { html_url: "https://acme.ghe.com/acme/api/pull/1" });
    assert.equal((await get("https://acme.ghe.com/acme/api/pull/1", "https://api.acme.ghe.com")).event!.key, "github/acme.ghe.com/pull/1001");
    await assert.rejects(get("https://other.example.com/acme/api/pull/1", "https://ghe.example.com/api/v3"), /not a link to a GitHub pull request, such as https:\/\/ghe\.example\.com\//);
  });

  it("gives a pull request on GitHub Enterprise a key of its host, so it never shares a claim with one on github.com of the same id", async () => {
    const com = fakeGithub();
    com.add(1001);
    const ghe = fakeGithub();
    ghe.add(1001);
    ghe.change(1001, { html_url: "https://ghe.example.com/acme/api/pull/1" });
    const enterprise = ((input: string, init?: RequestInit) => ghe.fetch(String(input).replace("/api/v3/", "/"), init)) as typeof fetch;
    const onCom = (request: Record<string, unknown>) => source.answer({ protocol: 1, watch: { repo: "acme/api" }, ...request }, { env: { SOUS_GITHUB_TOKEN: com.token }, fetch: com.fetch, now: com.clock }) as Promise<GetAnswer>;
    const onGhe = (request: Record<string, unknown>) =>
      source.answer({ protocol: 1, watch: { repo: "acme/api" }, ...request }, { env: { SOUS_GITHUB_TOKEN: ghe.token, SOUS_GITHUB_API_URL: "https://ghe.example.com/api/v3" }, fetch: enterprise, now: ghe.clock }) as Promise<GetAnswer>;

    const a = await onCom({ verb: "get", url: "https://github.com/acme/api/pull/1" });
    const b = await onGhe({ verb: "get", url: "https://ghe.example.com/acme/api/pull/1" });
    assert.equal(a.event!.key, "github/pull/1001");
    assert.equal(b.event!.key, "github/ghe.example.com/pull/1001");
    assert.notEqual(a.event!.id, b.event!.id, "the event ids differ too");
    assert.equal((await onGhe({ verb: "get", key: "github/ghe.example.com/pull/1001" })).event!.key, "github/ghe.example.com/pull/1001", "a get by its key");
    await assert.rejects(onGhe({ verb: "get", key: "github/pull/1001" }), /no pull request with id 1001/, "a github.com key on an Enterprise trigger finds nothing");
    // The Enterprise API answers a github.com link with its own pull request of the same owner, name and number.
    await assert.rejects(onGhe({ verb: "get", url: "https://github.com/acme/api/pull/1" }), /is on github\.com, but this trigger reads the pull requests of ghe\.example\.com/);
  });

  it("answers that a pull request is gone when its repository answers and it does not, with no event", async () => {
    const { gh, ask } = setup();
    gh.add(1001);
    const answer = await ask<GetAnswer>({ verb: "get", key: "github/pull/1999", url: "https://github.com/acme/api/pull/7" });
    assert.deepEqual(answer, { matches: false, why: "GitHub has no pull request acme/api#7 now" });
  });

  it("fails the get when the token cannot read the repository, so the claim waits rather than being skipped", async () => {
    const { ask } = setup({ repo: "acme/gone" });
    await assert.rejects(ask({ verb: "get", url: "https://github.com/acme/gone/pull/1" }), /found nothing at \/repos\/acme\/gone\b/);
  });

  it("says when a pull request is in another repository than the watch", async () => {
    const { gh, ask } = setup({ repo: "acme/web" });
    gh.add(1001);
    const answer = await ask<GetAnswer>({ verb: "get", url: "https://github.com/acme/api/pull/1" });
    // No event: an agent's dry run may ask, and the token must not read it another repository's words.
    assert.deepEqual(answer, { matches: false, why: "it is in acme/api, not acme/web" });
  });

  it("refuses an owner or a name of . or .., which fetch would read as a step up the path", async () => {
    const { gh, ask } = setup();
    gh.add(1001);
    for (const url of ["https://github.com/acme/../pull/12", "https://github.com/../api/pull/12", "https://github.com/acme/./pull/12"]) {
      await assert.rejects(ask({ verb: "get", url }), /not a link to a GitHub pull request/, url);
    }
  });
});

describe("github-pr errors", () => {
  it("needs the token, a repo of one owner/name, and a token GitHub takes", async () => {
    const gh = fakeGithub();
    const call = (watch: unknown, env: Record<string, string>) => source.answer({ protocol: 1, verb: "poll", watch, cursor: null }, { env, fetch: gh.fetch });
    await assert.rejects(call({ repo: "acme/api" }, {}), /SOUS_GITHUB_TOKEN is not set/);
    await assert.rejects(call({ repo: ["acme/api", "acme/web"] }, { SOUS_GITHUB_TOKEN: "x" }), /one on entry for each/);
    await assert.rejects(call({ repo: "acme/api", draft: "yes" }, { SOUS_GITHUB_TOKEN: "x" }), /watch\.draft takes/);
    await assert.rejects(call({ repo: "acme/api" }, { SOUS_GITHUB_TOKEN: "wrong", SOUS_GITHUB_API_URL: "https://api.github.test" }), /GitHub refused SOUS_GITHUB_TOKEN \(401: Bad credentials\)/);
    await assert.rejects(call({ repo: "acme/gone" }, { SOUS_GITHUB_TOKEN: gh.token, SOUS_GITHUB_API_URL: "https://api.github.test" }), /found nothing at \/repos\/acme\/gone/);
  });

  it("refuses a cursor it did not write", async () => {
    const { ask } = setup();
    await assert.rejects(ask({ verb: "poll", cursor: { since: "2026-01-01T00:00:00Z" } }), /not one this source wrote/);
  });
});
