import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { claimFileOf, keyHash } from "../../../src/runs/triggers/store.js";
import { claimHasRun, createClaim, listClaims, readClaim, readClaimByHash, updateClaim, type Claim } from "../../../src/runs/triggers/items.js";
import { testHome } from "../../../src/testing.js";

// One claim file per item key, made once with a link and never replaced. "One item, one run"
// rests on it.

const claim = (key: string, runId: string, at = "2026-11-26T10:00:00.000Z"): Claim => ({
  key,
  claimedAt: at,
  by: { kind: "trigger", trigger: "review-1a2b", workflow: "/p/.sous/workflows/review.js", projectDir: "/p" },
  runId,
  state: "claimed",
  again: [],
});

describe("a claim", () => {
  it("is made once: a second claim of the key, by any caller, changes nothing", () => {
    const { paths } = testHome();
    assert.equal(createClaim(paths, claim("github/pull/1", "run-a")), true);
    assert.equal(createClaim(paths, { ...claim("github/pull/1", "run-b"), by: { kind: "person" } }), false);
    assert.equal(readClaim(paths, "github/pull/1")?.runId, "run-a");
    assert.equal(readClaim(paths, "github/pull/2"), undefined);
  });

  it("lives at items/<first two hex>/<sha256 of the key>.json, with no temporary file left", () => {
    const { paths } = testHome();
    createClaim(paths, claim("linear/issue/7f3c", "run-a"));
    const hash = keyHash("linear/issue/7f3c");
    const file = claimFileOf(paths, hash);
    assert.equal(file, join(paths.home, "items", hash.slice(0, 2), `${hash}.json`));
    assert.deepEqual(readdirSync(dirname(file)), [`${hash}.json`]);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).runId, "run-a");
    assert.equal(readClaimByHash(paths, hash)?.key, "linear/issue/7f3c");
  });

  it("changes in place, and keeps its key and run id", () => {
    const { paths } = testHome();
    createClaim(paths, claim("k/1", "run-a"));
    const started = updateClaim(paths, "k/1", (c) => ({ ...c, state: "started", startedAt: "2026-11-26T10:01:00.000Z" }));
    assert.equal(started.state, "started");
    assert.equal(readClaim(paths, "k/1")?.startedAt, "2026-11-26T10:01:00.000Z");
    assert.throws(() => updateClaim(paths, "k/1", (c) => ({ ...c, runId: "run-b" })), /keeps its key and run id/);
    assert.equal(readClaim(paths, "k/1")?.runId, "run-a");
    assert.throws(() => updateClaim(paths, "k/2", (c) => c), /no claim/);
  });

  it("that a person broke still takes its key, and sous does not write over it", () => {
    const { paths } = testHome();
    const file = claimFileOf(paths, keyHash("k/1"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "{ edited by hand");
    assert.equal(createClaim(paths, claim("k/1", "run-a")), false);
    const read = readClaim(paths, "k/1");
    assert.equal(read?.state, "skipped");
    assert.equal(read?.key, "k/1");
    assert.equal(read?.runId, "");
    assert.throws(() => updateClaim(paths, "k/1", (c) => ({ ...c, state: "started" })), /does not parse/);
    assert.equal(readFileSync(file, "utf8"), "{ edited by hand");
  });

  it("lists oldest first, and names its runs", () => {
    const { paths } = testHome();
    createClaim(paths, claim("k/late", "run-late", "2026-11-26T11:00:00.000Z"));
    createClaim(paths, { ...claim("k/early", "run-early", "2026-11-26T09:00:00.000Z"), again: [{ runId: "run-again", at: "2026-11-26T12:00:00.000Z" }] });
    const all = listClaims(paths);
    assert.deepEqual(all.map((c) => c.key), ["k/early", "k/late"]);
    assert.equal(claimHasRun(all[0]!, "run-early"), true);
    assert.equal(claimHasRun(all[0]!, "run-again"), true);
    assert.equal(claimHasRun(all[0]!, "run-late"), false);
  });
});

describe("two processes that claim the same 200 keys at once", () => {
  it("each key gets one claim, and no key is won by both", async () => {
    const { paths } = testHome();
    const fixture = join(import.meta.dirname, "..", "..", "fixtures", "triggers", "claimer.ts");
    const start = (name: string) => {
      const child = spawn(process.execPath, ["--import", "tsx", fixture, paths.home, name, "200"], { stdio: ["pipe", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      const ready = new Promise<void>((resolve) => child.stdout.on("data", () => out.includes("READY") && resolve()));
      const done = once(child, "exit");
      return { child, ready, done, out: () => out };
    };
    const a = start("a");
    const b = start("b");
    await Promise.all([a.ready, b.ready]);
    a.child.stdin.write("GO\n");
    b.child.stdin.write("GO\n");
    await Promise.all([a.done, b.done]);

    const won = (out: string) => out.split("\n").filter((line) => line.startsWith("world/"));
    const wonA = won(a.out());
    const wonB = won(b.out());
    assert.equal(wonA.length + wonB.length, 200, "every key was won once");
    assert.deepEqual(wonA.filter((key) => wonB.includes(key)), [], "no key was won twice");
    const claims = listClaims(paths);
    assert.equal(claims.length, 200);
    for (const c of claims) {
      const winner = wonA.includes(c.key) ? "a" : "b";
      assert.equal(c.runId, `${winner}-${c.key.split("/").pop()}`, "the file holds the winner's run id");
    }
  });
});

describe("two processes that change one claim at once", () => {
  it("lose no change: each one's 200 runs are in the again list", async () => {
    const { paths } = testHome();
    createClaim(paths, claim("world/item/1", "first"));
    const fixture = join(import.meta.dirname, "..", "..", "fixtures", "triggers", "claim-changer.ts");
    const start = (name: string) => {
      const child = spawn(process.execPath, ["--import", "tsx", fixture, paths.home, name, "world/item/1", "200"], { stdio: ["pipe", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      const ready = new Promise<void>((resolve) => child.stdout.on("data", () => out.includes("READY") && resolve()));
      return { child, ready, done: once(child, "exit") };
    };
    const a = start("a");
    const b = start("b");
    await Promise.all([a.ready, b.ready]);
    a.child.stdin.write("GO\n");
    b.child.stdin.write("GO\n");
    const [[codeA], [codeB]] = await Promise.all([a.done, b.done]);
    assert.deepEqual([codeA, codeB], [0, 0]);
    const again = readClaim(paths, "world/item/1")!.again.map((entry) => entry.runId);
    assert.equal(again.length, 400, "no change wrote over another");
    for (const name of ["a", "b"]) assert.deepEqual(again.filter((runId) => runId.startsWith(`${name}-`)), Array.from({ length: 200 }, (_, i) => `${name}-${i}`));
    assert.deepEqual(readdirSync(dirname(claimFileOf(paths, keyHash("world/item/1")))), [`${keyHash("world/item/1")}.json`], "no lock file stays");
  });
});
