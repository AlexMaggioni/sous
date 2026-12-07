import { expect, test } from "vitest";
import { formatMinute } from "../src/format.ts";

// A schedule's minute (schedules DESIGN.md, "Settled before the build"): HH:MM on the day of now in
// local time, else its date before it, and its year too when that is not now's year. Each time is
// local, so the test holds in any zone.

const now = new Date(2026, 11, 6, 16, 30);

test("a minute of now's day reads HH:MM", () => {
  expect(formatMinute(new Date(2026, 11, 6, 15, 0), now)).toBe("15:00");
});

test("a minute of another day of now's year carries its date and no year", () => {
  expect(formatMinute(new Date(2026, 11, 7, 9, 0), now)).toBe("Dec 7, 09:00");
});

test("a minute of another year carries its year after its date", () => {
  expect(formatMinute(new Date(2025, 11, 5, 9, 15), now)).toBe("Dec 5 2025, 09:15");
  expect(formatMinute(new Date(2027, 0, 2, 0, 5).toISOString(), now)).toBe("Jan 2 2027, 00:05");
});

test("a time it can't read gives nothing", () => {
  expect(formatMinute("not a time", now)).toBe("");
});
