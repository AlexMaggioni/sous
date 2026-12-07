// folderVariables names the variable that moves each program's login folder, in the adapters'
// order, so the cli can copy their values without writing the names itself.

import assert from "node:assert/strict";
import { test } from "node:test";
import { folderVariables } from "../src/index.js";

test("folderVariables gives Claude Code's folder variable, then Codex's", () => {
  assert.deepEqual(folderVariables(), ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]);
});
