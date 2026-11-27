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
  event: Answer["events"][number];
  matches: boolean;
  why?: string;
}
interface Source {
  answer(request: unknown, options: { env: Record<string, string>; fetch: typeof fetch; now?: Date }): Promise<unknown>;
  DESCRIBE: { kinds: string[]; starts: string[]; watch: Record<string, string> };
  PAGES_PER_CALL: number;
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

  it("forgets a closed pull request, and one opened again counts as a new match", async () => {
    const { gh, poll } = setup();
    gh.add(1001);
    await turnedOn(gh, poll);
    gh.change(1001, { state: "closed" });
    const closed = await poll();
    assert.deepEqual(closed.events, []);
    assert.deepEqual(closed.cursor.known, {});
    gh.tick(60_000);
    gh.change(1001, { state: "open" });
    assert.deepEqual((await poll()).events.map((event) => event.kind), ["matched"]);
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
    let answer = await ask({ verb: "poll", cursor: null });
    assert.equal(answer.more, true, "the first poll needs a second call");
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
    assert.equal(byUrl.event.key, "github/pull/1001");
    assert.equal(byUrl.event.kind, "matched");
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

  it("says when a pull request is in another repository than the watch", async () => {
    const { gh, ask } = setup({ repo: "acme/web" });
    gh.add(1001);
    const answer = await ask<GetAnswer>({ verb: "get", url: "https://github.com/acme/api/pull/1" });
    assert.deepEqual([answer.matches, answer.why], [false, "it is in acme/api, not acme/web"]);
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
