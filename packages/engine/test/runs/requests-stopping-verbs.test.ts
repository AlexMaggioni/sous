// A step may rerun or resume a run it started, so while its own run stops a step could start
// again a child run the stop just stopped. Each command that starts a run is refused then.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { serveRequests } from "../../src/runs/requests.js";
import { RUN, answerOf, codeOf, fakeCli, sha256, tokenOf, writeRequest } from "../helpers/requests.js";
import { setup } from "./fixture.js";

describe("the commands that start a run while the run stops", () => {
  for (const argv of [
    ["run", "deploy", "--json"],
    ["rerun", "mwsvo56a-child1", "--json"],
    ["resume", "mwsvo56a-child1", "--json"],
  ]) {
    it(`refuses sous ${argv[0]} with run_stopping`, async () => {
      const { paths, projectDir } = setup({});
      const token = tokenOf();
      const { runCli, calls } = fakeCli();
      writeRequest(paths, token, "start", { argv, cwd: projectDir });
      const served = serveRequests(paths, RUN, { tokens: new Map([[sha256(token), token]]), isStopping: () => true, runCli, env: {} });
      try {
        const answer = await answerOf(paths, "start");
        assert.equal(answer.exit, 66);
        assert.equal(codeOf(answer), "run_stopping");
        assert.deepEqual(calls, []);
      } finally {
        await served.close();
      }
    });
  }
});
