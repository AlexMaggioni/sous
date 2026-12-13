import { expect, test } from "vitest";
import { formatAgo } from "../src/format.ts";

// E's ago (app.js:11) floors the whole minutes, hours and days, so 6h 50m reads "6h ago". The page
// floors them too, in the past and in the future.

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const now = Date.parse("2026-12-05T12:00:00.000Z");

/** The time `ms` before now, or after it when `ms` is less than 0. */
const before = (ms: number) => new Date(now - ms);

/** E's ago of whole minutes, as app.js:11 writes it. */
const eAgo = (m: number) => (m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`);

test("6h 50m ago reads 6h ago, as E's ago floors the hours", () => {
  expect(formatAgo(before(6 * HOUR + 50 * MIN), now)).toBe("6h ago");
});

test("the minutes, hours and days in the past floor as E's ago does", () => {
  const cases = [59 * SEC, MIN + 59 * SEC, 34 * MIN + 50 * SEC, 59 * MIN + 59 * SEC, HOUR + 59 * MIN, 23 * HOUR + 59 * MIN, DAY + 23 * HOUR, 3 * DAY + 20 * HOUR];
  for (const ms of cases) expect(formatAgo(before(ms), now), `${ms} ms`).toBe(eAgo(Math.floor(ms / MIN)));
});

test("the minutes, hours and days in the future floor too", () => {
  expect(formatAgo(before(-(4 * MIN + 50 * SEC)), now)).toBe("in 4m");
  expect(formatAgo(before(-(2 * HOUR + 59 * MIN)), now)).toBe("in 2h");
  expect(formatAgo(before(-(DAY + 23 * HOUR)), now)).toBe("in 1d");
});

test("under a minute either way is just now", () => {
  expect(formatAgo(before(59 * SEC), now)).toBe("just now");
  expect(formatAgo(before(-59 * SEC), now)).toBe("just now");
});
