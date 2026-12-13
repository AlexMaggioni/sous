// Issues that share one update time, as a bulk edit gives, more than a page of the issue list. Some
// of them have 1000 label events each, so the polls read the tie over several polls. After each of
// the first 30 answers of the issue list, the first issue still at that time gets a comment, which
// moves it to the end of the list and the rest of the tie up one place. Every label event still
// comes, each once. The cases put a page's end at the issues the polls have read in three ways.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

/** The issues that share one update time, and the issues of them with 1000 label events. */
const CASES = [
  { tie: 150, heavy: [10] },
  { tie: 250, heavy: [10, 11, 12] },
  { tie: 120, heavy: [] },
];

/** The comments, one after each answer of the issue list. */
const TOUCHES = 30;

for (const { tie: TIE, heavy } of CASES) {
  test(`comments between the pages of a tie of ${TIE} issues, ${heavy.length} of them with 1000 label events, lose no label event`, async () => {
    const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map(), now: time(1060) };
    const stand = await serve(model);
    try {
      const base = await pollAt(connector, stand, null);
      for (let at = 0; at < TIE; at += 1) {
        model.issues.push({ ...issueOf(10 + at, 1000), labels: ["sous"] });
        model.labels.set(10 + at, [labelAdded(5000 + at, time(1000))]);
      }
      const old = heavy.flatMap((iid) => {
        const added = Array.from({ length: 999 }, (_, at) => labelAdded(100_000 * iid + at, time(999)));
        model.labels.get(iid)!.push(...added);
        return added;
      });
      let touches = 0;
      model.after = (path) => {
        if (touches === TOUCHES || !path.includes("/issues?updated_after=")) return;
        const tie = model.issues.filter((issue) => issue.updated_at === time(1000)).sort((a, b) => a.id - b.id);
        touches += 1;
        tie[0]!.updated_at = new Date(Date.parse(time(1100)) + touches).toISOString();
      };
      const ids: string[] = [];
      let cursor = base.cursor;
      for (let round = 0; round < 30; round += 1) {
        const answer = await pollAt(connector, stand, cursor);
        ids.push(...answer.deliveries.map((delivery) => delivery.id));
        cursor = answer.cursor;
      }
      assert.equal(touches, TOUCHES);
      assert.deepEqual(ids.filter((id) => ids.indexOf(id) !== ids.lastIndexOf(id)), []);
      const expected = [...Array.from({ length: TIE }, (_, at) => `label-${5000 + at}`), ...old.map((label) => `label-${label.id}`)];
      assert.deepEqual([...ids].sort(), expected.sort());
    } finally {
      await stand.close();
    }
  });
}
