// The worker runs only the cli's own commands for a step. The cli starts a worker on `_worker`
// before it checks a step's reach, so a request for it would start or resume any run.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { serveRequests } from "../../src/runs/requests.js";
import { RUN, answerOf, codeOf, fakeCli, sha256, tokenOf, writeRequest } from "../helpers/requests.js";
import { setup } from "./fixture.js";

describe("the commands a worker runs for its steps", () => {
  it("refuses a word that is not one of the cli's commands, and runs the commands and their other names", async () => {
    const { paths, projectDir } = setup({});
    const token = tokenOf();
    const { runCli, calls } = fakeCli({ stdout: "ran\n", stderr: "", exit: 0 });
    const refused = {
      worker: ["_worker", "mwsvo56a-other9", "resume", "--json"],
      hidden: ["_anything", "--json"],
      unknown: ["frobnicate", "--json"],
      flag: ["--version", "--json"],
    };
    for (const [id, argv] of Object.entries(refused)) writeRequest(paths, token, id, { argv, cwd: projectDir });
    writeRequest(paths, token, "empty", { argv: [], cwd: projectDir });
    writeRequest(paths, token, "alias", { argv: ["ls", "--json"], cwd: projectDir });
    writeRequest(paths, token, "dashed", { argv: ["send-back", RUN, "--json"], cwd: projectDir });
    const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => false, runCli, env: {} });
    try {
      for (const id of Object.keys(refused)) {
        const answer = await answerOf(paths, id);
        assert.equal(answer.exit, 66, id);
        assert.equal(codeOf(answer), "outside_grant", id);
      }
      assert.equal((await answerOf(paths, "empty")).exit, 66);
      assert.equal((await answerOf(paths, "alias")).exit, 0);
      assert.equal((await answerOf(paths, "dashed")).exit, 0);
      assert.deepEqual(calls.map((call) => call.argv[0]).sort(), ["ls", "send-back"]);
    } finally {
      await served.close();
    }
  });
});
