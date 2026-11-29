// The worker runs a step's request only when its first word is one of the cli's commands. The
// engine keeps that list, since it cannot import the cli, and this test keeps it the cli's.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CLI_VERBS } from "@sous-run/engine/testing";
import { ALIASES, COMMANDS } from "../src/commands/index.js";

describe("the commands a worker runs for a step", () => {
  it("are the cli's commands and their other names", () => {
    assert.deepEqual([...CLI_VERBS].sort(), [...Object.keys(COMMANDS), ...Object.keys(ALIASES)].sort());
  });
});
