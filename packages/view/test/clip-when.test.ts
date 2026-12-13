import { expect, test } from "vitest";
import { clipWhen } from "../src/run/layout.ts";

// clipWhen cuts an exit's when for its label, its button and the thread. A cut that ends on a
// sentence's period, a comma or a space drops them before the ellipsis, so the label never reads
// as four dots. The whens of the shipped ticket workflow are the cases the README's images show.

test("a cut that ends on a period drops it before the ellipsis", () => {
  expect(clipWhen("The plan needs changes. The note says which.")).toBe("The plan needs changes…");
  expect(clipWhen("A finding is a blocker. Your message lists each one.")).toBe("A finding is a blocker…");
});

test("a cut that ends on other punctuation or spaces drops them too", () => {
  expect(clipWhen("Wait for all the tests, then review.")).toBe("Wait for all the tests…");
  expect(clipWhen("Wait for all the test, then review.")).toBe("Wait for all the test…");
  expect(clipWhen("Stop the run here now!?  Nothing more.")).toBe("Stop the run here now…");
});

test("punctuation and spaces inside the cut stay", () => {
  expect(clipWhen("The tests pass; ship it to the people.")).toBe("The tests pass; ship it…");
  expect(clipWhen("Ask first:   then go on with the work")).toBe("Ask first:   then go on…");
});

test("a cut in a word keeps the word's letters, as before", () => {
  expect(clipWhen("The change needs more work.")).toBe("The change needs more w…");
});

test("a when of 24 characters or fewer shows whole, its period kept", () => {
  expect(clipWhen("No finding is a blocker.")).toBe("No finding is a blocker.");
  expect(clipWhen("The tests pass.")).toBe("The tests pass.");
});
