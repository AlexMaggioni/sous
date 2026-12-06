// liveRun's setStatus takes a member out of joined: after "joined", "idle" and "working" each show
// in runOf, since runOf reads a live hold before anything else.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runOf } from "../src/api.js";
import { homePaths } from "../src/home.js";
import { fixtureHome } from "./helpers/fixture-home.js";
import { liveRun } from "./helpers/live-fixture.js";

test("liveRun's setStatus moves a joined member to idle, then to working", (t) => {
  const fixture = fixtureHome(t);
  const home = homePaths(fixture.world.home);
  const live = liveRun(fixture.world, "r-3f9a");
  const state = () => runOf(home, "r-3f9a")!.members.find((one) => one.name === "verifier")?.state;

  live.setStatus("verifier", "joined");
  assert.equal(state(), "joined");
  live.setStatus("verifier", "idle");
  assert.equal(state(), "idle");
  live.setStatus("verifier", "joined");
  assert.equal(state(), "joined");
  live.setStatus("verifier", "working");
  assert.equal(state(), "working");
});
