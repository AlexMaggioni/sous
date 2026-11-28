// Live test of the sources sous ships, against the real GitHub and Linear. Each only reads: it
// polls, gets one item, and runs sous trigger test, which writes nothing. It spends no model
// tokens. Each part is off by default and runs from packages/cli after pnpm build:
//
//   SOUS_LIVE_GITHUB=1 SOUS_LIVE_GITHUB_REPO=owner/name SOUS_GITHUB_TOKEN=$(gh auth token) \
//     node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/live/sources.test.ts
//
//   SOUS_LIVE_LINEAR=1 LINEAR_API_KEY=lin_api_... \
//     node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/live/sources.test.ts
//
// The GitHub part needs a repository with at least one pull request, open or closed. The Linear
// part needs a key that can read at least one ticket. The test prints what each call found.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, test } from "node:test";
import { checkEvent, testHome } from "@sous-run/engine/testing";
import { sous } from "../sous.js";

interface Event {
  id: string;
  key: string;
  kind: string;
  url: string;
  actor: { name: string; trust: string };
}
interface PollAnswer {
  cursor: { known?: Record<string, string> };
  events: Event[];
  more: boolean;
  next?: number;
}
interface GetAnswer {
  event: Event;
  matches: boolean;
  why?: string;
}
interface Source {
  answer(request: unknown, options: { env: NodeJS.ProcessEnv }): Promise<unknown>;
}

const SOURCES = join(import.meta.dirname, "..", "..", "sources");
const load = async (name: string) => (await import(pathToFileURL(join(SOURCES, `${name}.mjs`)).href)) as Source;

/** Ask the source, and check each event it gives as sous does in a round. */
async function ask<T>(source: Source, request: Record<string, unknown>): Promise<T> {
  const answer = (await source.answer({ protocol: 1, ...request }, { env: process.env })) as T & { events?: unknown[]; event?: unknown };
  for (const event of [...(answer.events ?? []), ...(answer.event ? [answer.event] : [])]) {
    const result = checkEvent(event);
    assert.ok("event" in result, `sous refuses the event: ${"error" in result ? result.error : ""}`);
  }
  return answer;
}

/** Poll from turn-on until the source has no more, and give the last answer with every event. */
async function turnOn(source: Source, watch: Record<string, unknown>): Promise<PollAnswer> {
  let cursor: unknown = null;
  let answer: PollAnswer;
  let calls = 0;
  do {
    answer = await ask<PollAnswer>(source, { verb: "poll", watch, cursor });
    cursor = answer.cursor;
    calls++;
  } while (answer.more && calls < 20);
  assert.equal(answer.more, false, "the first poll ends within 20 calls");
  return answer;
}

/** sous trigger test on a scratch home whose secrets.env holds the key, run as the person. */
async function triggerTest(source: string, watch: Record<string, unknown>, secrets: Record<string, string>) {
  const { paths, projectDir } = testHome();
  writeFileSync(paths.secrets, Object.entries(secrets).map(([key, value]) => `${key}=${value}\n`).join(""));
  const meta = { name: "live", description: "a live check", place: "none", on: { source, watch } };
  writeFileSync(join(projectDir, ".sous", "workflows", "live.js"), `export const meta = ${JSON.stringify(meta)}\nreturn 1\n`);
  return sous(paths, ["trigger", "test", "live", "--project", projectDir], { env: {} });
}

const GITHUB = process.env.SOUS_LIVE_GITHUB === "1";
const REPO = process.env.SOUS_LIVE_GITHUB_REPO ?? "";

describe("the github-pr source on the real GitHub", { skip: !GITHUB && "set SOUS_LIVE_GITHUB=1 to run it" }, () => {
  test("polls from turn-on, polls again with no event, gets a pull request by URL and by key, and passes sous trigger test", async () => {
    assert.match(REPO, /^[^/\s]+\/[^/\s]+$/, "SOUS_LIVE_GITHUB_REPO names owner/name");
    assert.ok(process.env.SOUS_GITHUB_TOKEN, "SOUS_GITHUB_TOKEN is set");
    const source = await load("github-pr");
    const watch = { repo: REPO, draft: "any" };
    const first = await turnOn(source, watch);
    console.log(`turn-on: ${Object.keys(first.cursor.known ?? {}).length} open pull requests known, next ${first.next ?? "not set"}`);
    assert.deepEqual(first.events, [], "the first poll reports no event");
    const again = await ask<PollAnswer>(source, { verb: "poll", watch, cursor: first.cursor });
    console.log(`the next poll: ${again.events.length} events`);

    const list = await fetch(`https://api.github.com/repos/${REPO}/pulls?state=all&per_page=1`, { headers: { authorization: `Bearer ${process.env.SOUS_GITHUB_TOKEN}`, accept: "application/vnd.github+json" } });
    const [pull] = (await list.json()) as Array<{ html_url: string; id: number; state: string }>;
    assert.ok(pull, `${REPO} has a pull request`);
    const byUrl = await ask<GetAnswer>(source, { verb: "get", watch, url: pull.html_url });
    console.log(`get ${pull.html_url}: ${byUrl.event.key}, ${byUrl.event.actor.name} (${byUrl.event.actor.trust}), matches ${byUrl.matches}${byUrl.why ? `, ${byUrl.why}` : ""}`);
    assert.equal(byUrl.event.key, `github/pull/${pull.id}`);
    assert.equal(byUrl.matches, pull.state === "open");
    const byKey = await ask<GetAnswer>(source, { verb: "get", watch, key: byUrl.event.key });
    assert.equal(byKey.event.id, byUrl.event.id, "the key and the URL give the same event");

    const run = await triggerTest("github-pr", watch, { SOUS_GITHUB_TOKEN: process.env.SOUS_GITHUB_TOKEN! });
    console.log(run.out.trimEnd());
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /0 events\. This test wrote nothing\./);
  });
});

const LINEAR = process.env.SOUS_LIVE_LINEAR === "1";

describe("the linear-issue source on the real Linear", { skip: !LINEAR && "set SOUS_LIVE_LINEAR=1 to run it" }, () => {
  test("polls from turn-on, polls again, gets a ticket by URL and by key, and passes sous trigger test", async () => {
    assert.ok(process.env.LINEAR_API_KEY, "LINEAR_API_KEY is set");
    const source = await load("linear-issue");
    const all = {};
    const first = await turnOn(source, all);
    const known = Object.keys(first.cursor.known ?? {});
    console.log(`turn-on: ${known.length} open tickets known, next ${first.next ?? "not set"}`);
    assert.deepEqual(first.events, [], "the first poll reports no event");
    const again = await ask<PollAnswer>(source, { verb: "poll", watch: all, cursor: first.cursor });
    console.log(`the next poll: ${again.events.length} events`);
    assert.ok(known.length > 0, "the key can read at least one open ticket");

    const byKey = await ask<GetAnswer>(source, { verb: "get", watch: all, key: `linear/issue/${known[0]}` });
    console.log(`get ${byKey.event.key}: ${byKey.event.url}, ${byKey.event.actor.name} (${byKey.event.actor.trust}), matches ${byKey.matches}${byKey.why ? `, ${byKey.why}` : ""}`);
    assert.equal(byKey.matches, true, "an open ticket matches a watch with no condition");
    const byUrl = await ask<GetAnswer>(source, { verb: "get", watch: all, url: byKey.event.url });
    assert.equal(byUrl.event.id, byKey.event.id, "the key and the URL give the same event");
    const assigned = await ask<GetAnswer>(source, { verb: "get", watch: { labels: "sous-live-no-such-label" }, key: byKey.event.key });
    assert.equal(assigned.matches, false, "Linear applies the filter the source builds");

    const run = await triggerTest("linear-issue", { assignee: "me" }, { LINEAR_API_KEY: process.env.LINEAR_API_KEY! });
    console.log(run.out.trimEnd());
    assert.equal(run.code, 0, run.out);
  });
});
