import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { listClaims, loadRecord, previewOn, type Launcher } from "@sous-run/engine";
import { round, testHome } from "@sous-run/engine/testing";
import { fakeGithub } from "../helpers/fake-github.js";
import { fakeLinear } from "../helpers/fake-linear.js";
import { sous } from "../sous.js";

// The sources sous ships, run by sous itself: sous check, sous trigger test and on, the rounds of
// the service, and sous run --event, against a fake GitHub and a fake Linear on 127.0.0.1. The
// sources run as processes of their own and read their key and the fake's URL from secrets.env.

const SHIPPED = join(import.meta.dirname, "..", "..", "sources");
const PERSON: NodeJS.ProcessEnv = {};
const closers: Array<() => Promise<void>> = [];
after(async () => {
  for (const close of closers) await close();
});

function project(name: string, on: Record<string, unknown>, secrets: Record<string, string>) {
  const { paths, projectDir } = testHome();
  writeFileSync(paths.secrets, Object.entries(secrets).map(([key, value]) => `${key}=${value}\n`).join(""));
  const meta = { name, description: `${name} an item`, place: "none", on };
  writeFileSync(join(projectDir, ".sous", "workflows", `${name}.js`), `export const meta = ${JSON.stringify(meta)}\nreturn args.event.key\n`);
  const launched: string[] = [];
  const launch: Launcher = (_paths, runId, mode) => void launched.push(`${mode} ${runId}`);
  let clock = Date.now();
  return {
    paths,
    launched,
    run: (argv: string[]) => sous(paths, [...argv, "--project", projectDir], { env: PERSON, launch }),
    /** --terms and the hash of what the workflow says now, as the person types it after reading the terms. */
    terms: () => ["--terms", previewOn(paths, { workflow: name, projectDir, shipped: SHIPPED }).terms],
    round: async () => {
      clock += 10 * 60_000;
      const report = await round(paths, { launch, tell: () => {}, log: () => {}, now: new Date(clock), shipped: SHIPPED });
      assert.deepEqual(report.failed, [], "no trigger failed in the round");
      return report;
    },
  };
}

const json = <T>(run: { code: number; out: string }): T => {
  try {
    return JSON.parse(run.out) as T;
  } catch {
    throw new Error(`not JSON (exit ${run.code}): ${run.out}`);
  }
};
const started = (launched: string[]) => launched.filter((line) => line.startsWith("start ")).map((line) => line.split(" ")[1]!);

describe("the shipped github-pr source", () => {
  it("checks, tests, turns on, starts one run for a new pull request, and leaves an update and a hand-started item alone", async () => {
    const gh = fakeGithub(new Date());
    const server = await gh.listen();
    closers.push(server.close);
    gh.add(1001);
    const h = project("review", { source: "github-pr", watch: { repo: "acme/api", labels: "ready" } }, { SOUS_GITHUB_TOKEN: gh.token, SOUS_GITHUB_API_URL: server.url });

    const check = await h.run(["check", "review", "--json"]);
    assert.deepEqual(json<{ problems: string[] }>(check).problems, [], check.out);
    const test = json<{ tests: Array<{ on: boolean; problems: string[]; events: unknown[] }> }>(await h.run(["trigger", "test", "review", "--json"]));
    assert.deepEqual(test.tests.map((t) => [t.on, t.problems, t.events.length]), [[false, [], 0]]);

    const on = await h.run(["trigger", "on", "review", ...h.terms(), "--json"]);
    assert.equal(on.code, 0, on.out);
    const trigger = json<{ triggers: Array<{ id: string }> }>(on).triggers[0]!.id;
    await h.round();
    assert.deepEqual(h.launched, [], "the first poll starts nothing");

    gh.tick(60_000);
    gh.add(1002, { labels: [{ name: "ready" }], title: "Count the rows" });
    gh.add(1003);
    await h.round();
    const runs = started(h.launched);
    assert.equal(runs.length, 1, h.launched.join(", "));
    const record = loadRecord(h.paths, runs[0]!)!;
    assert.deepEqual(record.event, { key: "github/pull/1002", url: "https://github.com/acme/api/pull/2", trigger });
    assert.equal((record.args.event as { text: { title: string } }).text.title, "Count the rows");

    gh.tick(60_000);
    gh.change(1002, { head: { ...gh.pulls[1]!.head, sha: "f".repeat(40) } });
    await h.round();
    assert.equal(started(h.launched).length, 1, "a new commit on a claimed pull request starts no second run");

    gh.change(1001, { labels: [{ name: "ready" }] });
    const hand = await h.run(["run", "review", "--event", "https://github.com/acme/api/pull/1", "--json"]);
    assert.equal(hand.code, 0, hand.out);
    gh.tick(60_000);
    await h.round();
    assert.equal(started(h.launched).length, 2, `the hand run and no trigger run for the same item: ${h.launched.join(", ")}`);
    assert.deepEqual(
      listClaims(h.paths)
        .map((claim) => [claim.key, claim.by.kind])
        .sort(),
      [
        ["github/pull/1001", "person"],
        ["github/pull/1002", "trigger"],
      ],
    );
  });

  it("tells the person in sous check when the token is missing", async () => {
    const h = project("review", { source: "github-pr", watch: { repo: "acme/api" } }, {});
    const test = await h.run(["trigger", "test", "review"]);
    assert.equal(test.code, 1, test.out);
    assert.match(test.out, /the poll failed: .*SOUS_GITHUB_TOKEN is not set/);
  });
});

describe("the shipped linear-issue source", () => {
  it("turns on, starts one run for a ticket assigned to me with the bug label, and runs one by hand from its URL", async () => {
    const linear = fakeLinear(new Date());
    const server = await linear.listen();
    closers.push(server.close);
    const h = project("fix", { source: "linear-issue", watch: { assignee: "me", labels: "bug" } }, { LINEAR_API_KEY: linear.key, SOUS_LINEAR_API_URL: server.url });

    const check = await h.run(["check", "fix", "--json"]);
    assert.deepEqual(json<{ problems: string[] }>(check).problems, [], check.out);
    const on = await h.run(["trigger", "on", "fix", ...h.terms(), "--json"]);
    assert.equal(on.code, 0, on.out);
    const trigger = json<{ triggers: Array<{ id: string }> }>(on).triggers[0]!.id;
    await h.round();

    linear.tick(60_000);
    const bug = linear.add({ labels: { nodes: [{ name: "Bug" }] } });
    linear.add();
    const other = linear.add();
    await h.round();
    const runs = started(h.launched);
    assert.equal(runs.length, 1, h.launched.join(", "));
    assert.deepEqual(loadRecord(h.paths, runs[0]!)!.event, { key: `linear/issue/${bug.id}`, url: bug.url, trigger });

    const hand = await h.run(["run", "fix", "--event", other.url, "--json"]);
    assert.equal(hand.code, 0, hand.out);
    assert.ok(
      json<{ notes: string[] }>(hand).notes.some((note) => note.includes('lacks the label "bug"')),
      hand.out,
    );
    linear.tick(60_000);
    linear.change(other.id, { labels: { nodes: [{ name: "bug" }] } });
    await h.round();
    assert.equal(started(h.launched).length, 2, `the trigger leaves the ticket the person started: ${h.launched.join(", ")}`);
  });
});
