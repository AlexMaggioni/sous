// A room whose member the person joined, resumed after the run failed. The member gave way, so the
// room went on without it and took its answer a round later. The resume replays the room's turns
// from the journal, and its transcript keeps the order the first run had.

import assert from "node:assert/strict";
import { it } from "node:test";
import { releaseHold, sessionHolds } from "../../src/runs/session-hold.js";
import { holdFile } from "../../src/runs/store.js";
import { createSteps } from "../../src/steps/steps.js";
import { testHome } from "../../src/testing.js";
import type { JournalEntry } from "../../src/workflow.js";
import { waitUntil } from "../helpers/async.js";
import { fakePlace, onFakes } from "../helpers/fake-steps.js";
import { journalResume } from "../helpers/journal-resume.js";
import { linesOf, plain, run, says, turn } from "../helpers/room-fakes.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

const BODY = `const a = session({ label: 'a', model: 'claude/haiku' })
const b = session({ label: 'b', model: 'codex/gpt-fake' })
const host = session({ label: 'host', model: 'claude/haiku' })
const t = await room({ name: 'join', goal: 'Go?', members: [a, b, host], decider: host }).talk()
const after = await host.send('After.', { retries: 0 })
return { t, after }`;

/** The room's messages in the order the log printed them, as "from: text". */
const said = (logs: string[]): string[] => logs.flatMap((line) => {
  const found = /^room join {2}(\S+) to all: (.*)$/.exec(line);
  return found ? [`${found[1]}: ${found[2]}`] : [];
});

it("keeps the transcript's first order when it resumes a room whose member the person joined", async () => {
  const { paths } = testHome();
  const RUN = "run-room-join-resume";
  const JOINER = process.ppid;
  const place = fakePlace([
    { system: "Task label: host\\b", match: "^After", fail: "boom", times: 1 },
    { system: "Task label: host\\b", match: "^After", answer: "ok" },
    turn("a", 1, says([], false)),
    turn("b", 1, { hold: "b-go", ...says([["all", "B speaks."]], false) }),
    turn("host", 1, says([], false, { decision: null })),
    turn("a", 2, says([["all", "A is back."]], true)),
    turn("host", 2, says([["all", "Decided."]], true, { decision: "go" })),
  ]);
  const steps = createSteps(onFakes(place, { holds: sessionHolds(paths, { pollMs: 10 }) }));
  const journal: JournalEntry[] = [];
  const logs: string[] = [];
  let file = "";
  const ran = run(place, BODY, {
    runId: RUN,
    onAgentJournal: (entry) => journal.push(entry),
    onLog: (message) => {
      logs.push(message);
      // The person leaves a's session once the room has gone on to its decision without a.
      if (message === "room join  host to all: Decided.") releaseHold(file, JOINER);
    },
  }, steps);
  try {
    await waitUntil(() => journal.some((entry) => entry.call?.label === "a"), "a's first turn ends");
    const session = linesOf(place, "a")[0]!.sessionId!;
    file = holdFile(paths, RUN, session);
    await steps.join(RUN, session, JOINER);
  } catch (error) {
    // Let b's held turn go and the run end, so a failed wait does not keep the file alive.
    place.gate("b-go");
    await ran.catch(() => undefined);
    throw error;
  }
  place.gate("b-go");
  await assert.rejects(ran, /boom/);
  const first = said(logs);
  assert.deepEqual(first, ["b: B speaks.", "host: Decided.", "a: A is back."], "the first run took a's answer after the decision");

  const before = place.lines().length;
  const again = await run(place, BODY, journalResume(journal));
  const live = place.lines().slice(before).map((line) => line.texts?.at(-1) ?? line.prompt);
  assert.deepEqual(live, ["After."], "the resume replays every turn of the room");
  const { t } = plain(again.result.result) as { t: { transcript: Array<{ from: string; text: string }> } };
  assert.deepEqual(t.transcript.map((entry) => `${entry.from}: ${entry.text}`), first, "the resumed transcript keeps the first order");
  assert.deepEqual(said(again.logs), first, "the resumed log keeps the first order");
});
