// latest finds the last matching minute after one time and at or before another, for the round of
// the schedules. The file runs in New York time, so the daylight saving tests have a known skipped
// and repeated hour. Node reads TZ again when it changes, and the reader makes no Date when it loads.

process.env.TZ = "America/New_York";

import assert from "node:assert/strict";
import { test } from "node:test";
import { latest } from "../src/cron.js";
import { cron } from "./helpers/cron.js";

const MINUTE = 60_000;

/** The time `latest` gives, as an ISO string, so a failure shows both times in full. */
function last(line: string, after: Date, upTo: Date): string | undefined {
  return latest(cron(line), after, upTo)?.toISOString();
}

test("three missed hours give only the last top of the hour", () => {
  const after = new Date(2027, 0, 4, 15, 0);
  const upTo = new Date(2027, 0, 4, 18, 20);
  assert.equal(last("0 * * * *", after, upTo), new Date(2027, 0, 4, 18, 0).toISOString());
});

test("an after on a matching minute leaves it out, and an upTo on one takes it in", () => {
  const on = new Date(2027, 0, 4, 10, 15);
  const nextDay = new Date(2027, 0, 5, 10, 15);
  // From the matching minute to the minute before the next one, nothing matches.
  assert.equal(last("15 10 * * *", on, new Date(nextDay.getTime() - MINUTE)), undefined);
  assert.equal(last("15 10 * * *", on, nextDay), nextDay.toISOString());
  // A minute is in the range from its first second, so an upTo partway through it takes it in.
  assert.equal(last("15 10 * * *", new Date(on.getTime() - MINUTE), new Date(on.getTime() + 30_000)), on.toISOString());
  // An after partway through the minute is already past its start, so it leaves the minute out.
  assert.equal(last("15 10 * * *", new Date(on.getTime() + 30_000), new Date(on.getTime() + 50 * MINUTE)), undefined);
  // An upTo partway through the minute before the match does not reach the match.
  assert.equal(last("15 10 * * *", new Date(on.getTime() - 60 * MINUTE), new Date(on.getTime() - MINUTE + 30_000)), undefined);
});

test("a range with no matching minute gives undefined", () => {
  const after = new Date(2027, 0, 4, 13, 0);
  const upTo = new Date(2027, 0, 4, 23, 59);
  assert.equal(last("0 12 * * *", after, upTo), undefined);
  // The same line over a range that reaches the next noon finds it.
  assert.equal(last("0 12 * * *", after, new Date(2027, 0, 5, 12, 0)), new Date(2027, 0, 5, 12, 0).toISOString());
  // A range that ends where it starts holds no minute.
  assert.equal(last("* * * * *", after, after), undefined);
});

test("a minute in the hour that daylight saving skips never comes", () => {
  // On 2027-03-14 in New York the clock goes from 01:59 to 03:00, so 02:30 is not a time that day.
  assert.notEqual(new Date(2027, 2, 14, 2, 30).getHours(), 2);
  const dayBefore = new Date(2027, 2, 13, 2, 30);
  const after = new Date(2027, 2, 13, 12, 0);
  const evening = new Date(2027, 2, 14, 23, 0);
  assert.equal(last("30 2 * * *", after, evening), undefined);
  assert.equal(last("30 2 * * *", new Date(2027, 2, 12, 12, 0), evening), dayBefore.toISOString());
  // Each minute goes straight from 01:59 EST to 03:00 EDT.
  const skip = new Date("2027-03-14T07:00:00Z");
  assert.equal(skip.getHours(), 3);
  assert.equal(last("* * * * *", new Date(2027, 2, 14, 0, 0), new Date(skip.getTime() - 1)), "2027-03-14T06:59:00.000Z");
  assert.equal(last("* 2 * * *", new Date(2027, 2, 14, 0, 0), evening), undefined);
});

test("in the hour that daylight saving repeats, an after at the first 01:30 still finds the second", () => {
  // On 2027-11-07 in New York the clock goes from 01:59 EDT back to 01:00 EST.
  const first = new Date("2027-11-07T05:30:00Z");
  const second = new Date("2027-11-07T06:30:00Z");
  for (const at of [first, second]) assert.deepEqual([at.getDate(), at.getHours(), at.getMinutes()], [7, 1, 30]);
  // 06:40Z is 01:40 EST, in the second pass. Its local time also names 05:40Z, in the first pass.
  assert.equal(last("30 1 * * *", first, new Date("2027-11-07T06:40:00Z")), second.toISOString());
  assert.equal(last("30 1 * * *", first, new Date(2027, 10, 7, 12, 0)), second.toISOString());
  // Before the second pass, the last 01:30 is the first one.
  assert.equal(last("30 1 * * *", new Date(2027, 10, 6, 12, 0), new Date("2027-11-07T06:00:00Z")), first.toISOString());
  // After the second 01:30, that day has no other.
  assert.equal(last("30 1 * * *", second, new Date(2027, 10, 7, 23, 0)), undefined);
  // An hour field that matches only 01 still finds the second pass, from a time after the first.
  assert.equal(last("* 1 * * *", new Date("2027-11-07T05:59:00Z"), new Date(2027, 10, 7, 12, 0)), "2027-11-07T06:59:00.000Z");
});

test("a 25-year range with a rare line ends quickly", () => {
  // A walk over each minute of these two 25-year ranges takes about 2 seconds. The jumps over a
  // month, a day or an hour that cannot match take about 1 ms, so 200 ms tells them apart with room
  // for a busy machine. 0 0 31 2 * never matches, so its search crosses the whole range.
  const started = performance.now();
  const found = last("0 0 29 2 *", new Date(2027, 2, 1), new Date(2052, 2, 1));
  const none = last("0 0 31 2 *", new Date(2027, 2, 1), new Date(2052, 2, 1));
  const took = performance.now() - started;
  assert.equal(found, new Date(2052, 1, 29).toISOString());
  assert.equal(none, undefined);
  assert.ok(took < 200, `took ${took} ms`);
});
