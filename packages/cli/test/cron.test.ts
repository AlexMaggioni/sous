// The cron reader: parseCron reads a line or names its problem, and next finds the first matching
// minute after a time, in local time. The file runs in New York time, so the daylight saving
// tests have a known skipped and repeated hour. Node reads TZ again when it changes, and the
// reader makes no Date when it loads.

process.env.TZ = "America/New_York";

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cron, next, parseCron } from "../src/cron.js";

const MINUTE = 60_000;

/** The parsed line, or a failed assertion that names its problem. */
function cron(line: string): Cron {
  const read = parseCron(line);
  assert.ok("cron" in read, `${line} should parse: ${JSON.stringify(read)}`);
  return read.cron;
}

/** The problem of a line that should not parse. */
function problem(line: string): string | undefined {
  const read = parseCron(line);
  return "problem" in read ? read.problem : undefined;
}

/** Each match of the line after `from` and up to `upTo`, in order. */
function matches(line: string, from: Date, upTo: Date): Date[] {
  const parsed = cron(line);
  const found: Date[] = [];
  for (let at = next(parsed, from); at && at <= upTo; at = next(parsed, at)) found.push(at);
  return found;
}

/** The numbers from `low` to `high` that are `step` apart. */
function range(low: number, high: number, step = 1): number[] {
  const list: number[] = [];
  for (let value = low; value <= high; value += step) list.push(value);
  return list;
}

test("each part of a field parses: *, a number, a list, a range and the steps", () => {
  // The hour from 10:00 to 10:59 on a Monday, read from the minute before it.
  const from = new Date(2027, 0, 4, 9, 59);
  const upTo = new Date(2027, 0, 4, 10, 59);
  const minutesOf = (field: string) => matches(`${field} * * * *`, from, upTo).map((at) => at.getMinutes());
  assert.deepEqual(minutesOf("*"), range(0, 59));
  assert.deepEqual(minutesOf("5"), [5]);
  assert.deepEqual(minutesOf("1,3,5"), [1, 3, 5]);
  assert.deepEqual(minutesOf("1-5"), range(1, 5));
  assert.deepEqual(minutesOf("*/15"), range(0, 59, 15));
  assert.deepEqual(minutesOf("10-40/10"), range(10, 40, 10));
});

test("day of week 7 is Sunday, the same as 0", () => {
  const from = new Date(2027, 0, 4, 12, 0);
  const seven = next(cron("0 0 * * 7"), from);
  const zero = next(cron("0 0 * * 0"), from);
  assert.ok(seven && zero);
  assert.equal(seven.getDay(), 0);
  assert.equal(seven.getTime(), zero.getTime());
});

test("a bad line gives its problem with the field and the reason", () => {
  const five = "A cron line has five: minute, hour, day of month, month and day of week.";
  const cases: [string, string][] = [
    ["* * * *", `the line has 4 fields. ${five}`],
    ["* * * * * *", `the line has 6 fields. ${five}`],
    ["0 24 * * *", "the hour field has 24, and hours go from 0 to 23."],
    ["60 * * * *", "the minute field has 60, and minutes go from 0 to 59."],
    ["0 0 0 * *", "the day of month field has 0, and days of the month go from 1 to 31."],
    ["0 0 * 13 *", "the month field has 13, and months go from 1 to 12."],
    ["0 0 * * 8", "the day of week field has 8, and days of the week go from 0 to 7."],
    ["*/0 * * * *", "the minute field has the step 0, and a step is 1 or more."],
    ["5/15 * * * *", "the minute field has 5/15, and a step goes after * or a range."],
    ["0 5-1 * * *", "the hour field has the range 5-1, which runs backward."],
    ["0 0 * * mon", "the day of week field has mon, and the fields take numbers."],
    ["0 0 1 jan *", "the month field has jan, and the fields take numbers."],
    ["@hourly", "the line has @hourly, and the fields take numbers."],
    ["1,,2 * * * *", "the minute field has an empty part."],
  ];
  for (const [line, message] of cases) assert.equal(problem(line), message, line);
});

test("next is strictly after from, so a from on a matching minute gives the following one", () => {
  const parsed = cron("15 10 * * *");
  const on = new Date(2027, 0, 4, 10, 15);
  assert.equal(next(parsed, on)?.getTime(), new Date(2027, 0, 5, 10, 15).getTime());
  assert.equal(next(parsed, new Date(on.getTime() + 30_000))?.getTime(), new Date(2027, 0, 5, 10, 15).getTime());
  assert.equal(next(parsed, new Date(on.getTime() - MINUTE))?.getTime(), on.getTime());
});

test("when both day fields are restricted either matches, and when one is * only the other counts", () => {
  const from = new Date(2026, 11, 31, 12, 0);
  const upTo = new Date(2027, 11, 31, 12, 0);
  /** Each midnight of 2027 whose day passes the test, found by walking the days. */
  const midnights = (keep: (day: Date) => boolean) =>
    range(1, 365)
      .map((day) => new Date(2027, 0, day))
      .filter(keep)
      .map((day) => day.getTime());
  const times = (line: string) => matches(line, from, upTo).map((at) => at.getTime());

  const either = times("0 0 13 * 5");
  assert.deepEqual(either, midnights((day) => day.getDate() === 13 || day.getDay() === 5));
  const days = either.map((time) => new Date(time));
  assert.ok(days.some((day) => day.getDay() === 5 && day.getDate() !== 13), "a Friday that is not the 13th");
  assert.ok(days.some((day) => day.getDate() === 13 && day.getDay() !== 5), "a 13th that is not a Friday");

  assert.deepEqual(times("0 0 13 * *"), midnights((day) => day.getDate() === 13));
  assert.deepEqual(times("0 0 * * 5"), midnights((day) => day.getDay() === 5));
});

test("*/1 in a day field counts as restricted", () => {
  const from = new Date(2027, 0, 1, 12, 0);
  const tomorrow = new Date(2027, 0, 2).getTime();
  assert.equal(next(cron("0 0 13 * */1"), from)?.getTime(), tomorrow);
  assert.equal(next(cron("0 0 */1 * 5"), from)?.getTime(), tomorrow);
});

test("a line that matches nothing in five years gives undefined, and fast", () => {
  // A walk over each minute of five years takes about 250 ms. The jumps over a day or an hour that
  // cannot match take under 1 ms, so 50 ms tells them apart with room for a busy machine.
  const started = performance.now();
  assert.equal(next(cron("0 0 30 2 *"), new Date(2027, 0, 1)), undefined);
  const took = performance.now() - started;
  assert.ok(took < 50, `took ${took} ms`);
});

test("the 29th of February is found within five years, and not beyond them", () => {
  assert.equal(next(cron("0 0 29 2 *"), new Date(2027, 2, 1))?.getTime(), new Date(2028, 1, 29).getTime());
  // 2100 is not a leap year, so after 2096 the next 29 February is in 2104, eight years on.
  assert.equal(new Date(2100, 1, 29).getMonth(), 2);
  assert.equal(next(cron("0 0 29 2 *"), new Date(2096, 2, 1)), undefined);
});

test("a minute in the hour that daylight saving skips never comes", () => {
  // On 2027-03-14 in New York the clock goes from 01:59 to 03:00, so 02:30 is not a time that day.
  assert.notEqual(new Date(2027, 2, 14, 2, 30).getHours(), 2);
  const at = next(cron("30 2 * * *"), new Date(2027, 2, 14, 0, 0));
  assert.ok(at);
  assert.deepEqual([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()], [2027, 2, 15, 2, 30]);
});

test("a minute in the hour that daylight saving repeats comes twice, an hour apart", () => {
  // On 2027-11-07 in New York the clock goes from 01:59 back to 01:00.
  const parsed = cron("30 1 * * *");
  const first = next(parsed, new Date(2027, 10, 7, 0, 0));
  assert.ok(first);
  const second = next(parsed, first);
  assert.ok(second);
  for (const at of [first, second]) assert.deepEqual([at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()], [10, 7, 1, 30]);
  assert.equal(second.getTime() - first.getTime(), 60 * MINUTE);
  assert.equal(next(parsed, second)?.toISOString(), "2027-11-08T06:30:00.000Z", "after the second 01:30, the next is the day after");
});

test("next from a time in the second pass of the repeated hour is after it, not an hour back", () => {
  // 06:20Z is 01:20 EST, in the second pass. Its local time also names 05:20Z, in the first pass.
  assert.equal(next(cron("*/15 * * * *"), new Date("2027-11-07T06:20:00Z"))?.toISOString(), "2027-11-07T06:30:00.000Z");
  assert.equal(next(cron("30 1 * * *"), new Date("2027-11-07T06:30:00Z"))?.toISOString(), "2027-11-08T06:30:00.000Z");
  assert.equal(next(cron("* * * * *"), new Date("2027-11-07T06:59:30Z"))?.toISOString(), "2027-11-07T07:00:00.000Z");
});
