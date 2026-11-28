import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { backoffMs, burstHit, decideEvent, holdFor, launchStep, nextPollMs, startKinds } from "../../../src/runs/triggers/decide.js";
import { checkEvent, type CheckedEvent } from "../../../src/runs/triggers/event.js";

const event = (over: Partial<CheckedEvent> = {}): CheckedEvent => ({
  id: "e1",
  key: "world/item/1",
  kind: "matched",
  at: "2026-11-26T10:00:00Z",
  actor: { name: "alex", trust: "self" },
  item: {},
  text: {},
  ...over,
});

describe("the from rule of decideEvent", () => {
  const passes = (from: Parameters<typeof decideEvent>[2]["from"], actor: CheckedEvent["actor"]) => decideEvent(event({ actor }), undefined, { from }, ["matched"]).what === "claim";

  it("lets the person and members in by default", () => {
    assert.equal(passes(undefined, { trust: "self" }), true);
    assert.equal(passes(undefined, { trust: "member" }), true);
    for (const trust of ["outside", "bot", "unknown"] as const) assert.equal(passes(undefined, { trust }), false, trust);
  });

  it("reads me, anyone, trust words and names", () => {
    assert.equal(passes("me", { trust: "member" }), false);
    assert.equal(passes("me", { trust: "self" }), true);
    assert.equal(passes("anyone", { trust: "unknown" }), true);
    assert.equal(passes(["bot"], { name: "renovate[bot]", trust: "bot" }), true);
    assert.equal(passes(["dependabot[bot]"], { name: "dependabot[bot]", trust: "bot" }), true);
    assert.equal(passes(["dependabot[bot]"], { name: "renovate[bot]", trust: "bot" }), false);
    assert.equal(passes(["sam"], { trust: "member" }), false, "a name needs the author's name");
  });

  it("names an author with no regard to case, and as the event cleans the name", () => {
    assert.equal(passes(["Alice"], { name: "alice", trust: "member" }), true);
    assert.equal(passes(["Dependabot[bot]"], { name: "dependabot[bot]", trust: "bot" }), true);
    // The event holds "Jane Doe" as Jane%20Doe, so the from name is written the same way.
    assert.equal(passes(["Jane Doe"], { name: "Jane%20Doe", trust: "member" }), true);
    assert.equal(passes(["Jane Dole"], { name: "Jane%20Doe", trust: "member" }), false);
  });

  it("lets in no other author whose name the event had to change", () => {
    const actor = (name: string) => {
      const result = checkEvent({ id: "e1", key: "linear:ENG-1", kind: "matched", at: "2026-11-27T00:00:00Z", actor: { name, trust: "outside" } });
      if ("error" in result) throw new Error(result.error);
      return result.event.actor;
    };
    for (const name of ["Jöhn", "J_hn", "J!hn", "J%C3%B6hn", "j%c3%b6hn"]) assert.equal(passes(["Jöhn"], actor(name)), name === "Jöhn", name);
    assert.equal(passes(["Jane Doe"], actor("Jane!Doe")), false);
    assert.equal(passes(["Jane_Doe"], actor("Jane Doe")), false);
    assert.equal(passes(["-rm"], actor("_rm")), false);
    assert.equal(passes(["-rm"], actor("-rm")), true);
    // A name too long to keep whole is cut, and a cut name matches no from name.
    const long = "a".repeat(300);
    assert.equal(passes([long], actor(long)), false);
    assert.equal(passes(["a".repeat(198)], actor(long)), false);
    assert.equal(passes(["a".repeat(200)], actor(long)), false);
    assert.equal(passes(["ö".repeat(30)], actor("ö".repeat(30))), true);
  });
});

describe("decideEvent", () => {
  const starts = ["matched"];

  it("claims an item with no claim when the kind starts a run and the author passes", () => {
    assert.deepEqual(decideEvent(event(), undefined, {}, starts), { what: "claim" });
  });

  it("calls the claim's own event own, and any other event on a claimed item a follow-up", () => {
    assert.deepEqual(decideEvent(event(), { event: { id: "e1" } }, {}, starts), { what: "own" });
    assert.deepEqual(decideEvent(event({ id: "e2" }), { event: { id: "e1" } }, {}, starts), { what: "follow-up" });
    assert.deepEqual(decideEvent(event(), {}, {}, starts), { what: "follow-up" }, "a claim a person made has no event");
  });

  it("a follow-up never claims, whatever its kind or author", () => {
    const decision = decideEvent(event({ id: "e2", actor: { trust: "outside" } }), { event: { id: "e1" } }, { from: "anyone" }, starts);
    assert.deepEqual(decision, { what: "follow-up" });
  });

  it("ignores a kind that starts no run, and an author who does not pass, with the reason", () => {
    const kind = decideEvent(event({ kind: "updated" }), undefined, {}, starts);
    assert.equal(kind.what, "ignored");
    assert.match((kind as { why: string }).why, /updated starts no run/);
    const author = decideEvent(event({ actor: { name: "stranger", trust: "outside" } }), undefined, {}, starts);
    assert.equal(author.what, "ignored");
    assert.match((author as { why: string }).why, /stranger \(outside\) does not pass from: "members"/);
  });

  it("starts on the entry's events, or on the source's when it names none", () => {
    assert.deepEqual(startKinds({}, ["matched"]), ["matched"]);
    assert.deepEqual(startKinds({ events: ["updated"] }, ["matched"]), ["updated"]);
  });
});

describe("the limits", () => {
  it("hold a claim while the trigger is held, or a limit is reached", () => {
    assert.equal(holdFor({}, {}, { active: 50, lastDay: 500 }), undefined, "no limits by default");
    assert.equal(holdFor({ held: "a burst of 9" }, {}, { active: 0, lastDay: 0 }), "a burst of 9");
    assert.match(holdFor({}, { maxActive: 2 }, { active: 2, lastDay: 0 })!, /maxActive: 2 of 2/);
    assert.equal(holdFor({}, { maxActive: 2 }, { active: 1, lastDay: 0 }), undefined);
    assert.match(holdFor({}, { perDay: 3 }, { active: 0, lastDay: 3 })!, /perDay: 3 of 3/);
  });

  it("hit the burst only above it", () => {
    assert.equal(burstHit({}, 1000), false);
    assert.equal(burstHit({ burst: 3 }, 3), false);
    assert.equal(burstHit({ burst: 3 }, 4), true);
  });
});

describe("the poll times", () => {
  it("back off from 5 seconds, doubling up to 15 minutes", () => {
    assert.deepEqual([1, 2, 3, 4].map(backoffMs), [5_000, 10_000, 20_000, 40_000]);
    assert.equal(backoffMs(30), 15 * 60_000);
  });

  it("poll every minute by default, never under 30 seconds, and later when the source asks", () => {
    assert.equal(nextPollMs({}, undefined), 60_000);
    assert.equal(nextPollMs({ every: "5s" }, undefined), 30_000);
    assert.equal(nextPollMs({ every: "5m" }, undefined), 300_000);
    assert.equal(nextPollMs({}, 120), 120_000);
    assert.equal(nextPollMs({}, 99_999), 15 * 60_000, "what the source asks is capped");
    assert.equal(nextPollMs({}, "soon"), 60_000);
  });
});

describe("launchStep", () => {
  const now = new Date("2026-11-26T10:00:00Z");
  it("calls a run started once the engine has its state or a live worker", () => {
    assert.equal(launchStep({}, { state: true, workerAlive: false }, now), "started");
    assert.equal(launchStep({}, { state: false, workerAlive: true }, now), "started");
  });
  it("waits 30 seconds after a launch, then launches again", () => {
    assert.equal(launchStep({ launchingAt: "2026-11-26T09:59:40Z" }, { state: false, workerAlive: false }, now), "wait");
    assert.equal(launchStep({ launchingAt: "2026-11-26T09:59:20Z" }, { state: false, workerAlive: false }, now), "launch");
    assert.equal(launchStep({}, { state: false, workerAlive: false }, now), "launch");
  });
});
