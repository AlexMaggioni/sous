// A package name with an @ and no version after it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connectorEntry } from "../src/connector-entry.js";
import { tempFolder } from "./helpers/stand-in.js";

test("a package name with an @ and no version gets its own sentence", () => {
  for (const [setting, name] of [
    ["example@", "example"],
    ["@scope/example@", "@scope/example"],
  ]) {
    const found = connectorEntry(setting, tempFolder(), tempFolder());
    assert.deepEqual(found, {
      problem: `The connector "${setting}" names no version after the @. Give an exact version, such as ${name}@1.2.3.`,
    });
  }
});
