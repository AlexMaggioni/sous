// said: the words of a cron line in its common forms, for the page, and undefined for the rest.

import assert from "node:assert/strict";
import { test } from "node:test";
import { said } from "../src/cron.js";

test("said words each common form", () => {
  const forms: Record<string, string> = {
    "* * * * *": "every minute",
    "*/15 * * * *": "every 15 minutes",
    "5 * * * *": "every hour at minute 5",
    "0 9 * * *": "every day at 09:00",
    "30 17 * * 1-5": "every weekday at 17:30",
    "0 9 * * 1": "every Monday at 09:00",
    "0 9 15 * *": "on day 15 of each month at 09:00",
  };
  for (const [line, words] of Object.entries(forms)) assert.equal(said(line), words, line);
});

test("said takes day 0 and day 7 as Sunday", () => {
  assert.equal(said("0 9 * * 0"), "every Sunday at 09:00");
  assert.equal(said("0 9 * * 7"), "every Sunday at 09:00");
});

test("said gives undefined for a line of no common form, and for a line that does not parse", () => {
  for (const line of ["0 9 * * 1,3", "0 9 1 1 *", "*/7 9 * * *", "61 * * * *"]) assert.equal(said(line), undefined, line);
});
