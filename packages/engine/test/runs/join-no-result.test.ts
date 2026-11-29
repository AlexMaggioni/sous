// sous never sees the text of a turn the person had in a session they stepped into. So on a step
// with no schema, a done report from that session with no result is refused with bad_result, and
// the reply says to put the answer in result. The step goes on with its next turn once they leave.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinToken } from "../../src/runs/join-endpoint.js";
import { readHolder } from "../../src/runs/session-hold.js";
import { holdFile, readState } from "../../src/runs/store.js";
import { readActivity } from "../../src/runs/records.js";
import { call, inSession, ONE_TURN, sessionRunner, start, targetOf } from "../helpers/joined.js";
import { setup } from "./fixture.js";

describe("a done report with no result from the joined session of a step with no schema", () => {
  it("is refused with bad_result and a reply that asks for the answer in result", async () => {
    const { paths, projectDir } = setup({ one: ONE_TURN });
    const { runId, worker } = start(paths, projectDir, sessionRunner(undefined, "by the program"));
    const target = await targetOf(paths, runId);
    const token = joinToken();
    let reply: { text: string; isError: boolean } | undefined;
    await inSession(paths, target, token, worker, async () => {
      const url = readHolder(holdFile(paths, runId, "s-impl"))?.url ?? "";
      reply = await call(url, token, "report", { status: "done" });
    });
    assert.equal(reply?.isError, true, `the report was taken: ${reply?.text}`);
    assert.match(reply?.text ?? "", /\bin result\b/, "the reply says where the answer goes");
    const results = readActivity(paths, runId).filter((line) => line.kind === "tool-result" && line.tool === "mcp__sous__report");
    assert.deepEqual(results.map((line) => line.text), [reply?.text], "the activity has the refusal");
    const rows = readState(paths, runId)?.journal ?? [];
    const made = rows.flatMap((row) => [...(row.toolCalls ?? []), ...((row as { joined?: typeof row.toolCalls }).joined ?? [])]);
    assert.deepEqual(made.map((one) => [one.tool, one.reply.accepted, "code" in one.reply ? one.reply.code : null]), [["report", false, "bad_result"]]);
    assert.equal(readState(paths, runId)?.result, "by the program", "the step's next turn ran on its program");
  });
});
