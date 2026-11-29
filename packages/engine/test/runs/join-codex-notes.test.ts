// sous join on Codex runs the check a step runs on the person's own Codex config, and notes a
// configured MCP server named sous that would merge into sous's server, as a step does.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { joinProgram } from "../../src/runs/join-program.js";
import { joinTarget } from "../../src/runs/join.js";
import { loadRecord, updateRecord } from "../../src/runs/records.js";
import { ONE_TURN, REF, sessionRunner, start } from "../helpers/joined.js";
import { setup } from "./fixture.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../test/fakes");
const PROTOCOL = { url: "http://127.0.0.1:50000/mcp/0123456789abcdef0123456789abcdef", token: "tok-joined-1", instructions: "sous's lines." };

describe("sous join on Codex", () => {
  it("notes the person's configured MCP server named sous, which Codex would merge into sous's", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN }, { codexPath: join(FAKES, "codex") });
    const { runId, worker } = start(paths, projectDir, sessionRunner("done", "built", { ...REF, backendId: "codex", poolKey: "codex", cwd: projectDir }));
    await worker;
    const target = joinTarget(paths, runId, "impl");
    const dir = mkdtempSync(join(tmpdir(), "sous-join-codex-"));
    const home = join(dir, "codex");
    mkdirSync(home);
    writeFileSync(join(home, "config.toml"), '[mcp_servers.sous]\ncommand = "node"\n');
    // The run's Codex account is the folder with the person's config, which the program opens with.
    const accounts = loadRecord(paths, runId)?.accounts;
    updateRecord(paths, runId, { accounts: { ...accounts, codex: { ...accounts?.codex, name: accounts?.codex?.name ?? "default", folder: home } } });
    const env = { ...process.env, FAKE_LOG: join(dir, "fake.log"), FAKE_RULES: join(dir, "rules.json") };
    writeFileSync(env.FAKE_RULES, "[]");
    const program = joinProgram(paths, target, (name) => join(dir, name), env, PROTOCOL);
    assert.deepEqual(await program.check(), [
      `Your Codex config has an MCP server named sous that sets "command", which sous's own server sous does not set. Codex merges the two, so sous's tools may not work in this session. Rename your server sous in your Codex config.`,
    ]);
  });
});
