import { screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Run } from "../src/api/contract.ts";
import { RunPage } from "../src/pages/run.tsx";
import { homeWith, renderAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The status word of a waiting run's head (dynamic workflows DESIGN.md 5.4): a helper's question
// that is no approval went to the member that started it, so the head names that member, as
// `sous status` says "asked lead". A run whose question waits for the person still says Needs you.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const base = runs["r-7k2m"] as Run;

/** The status word in the meta line of the run's head, once the page has read the run. */
async function statusWord(run: Run): Promise<string | null | undefined> {
  await renderAt(<RunPage id={run.id} search={{}} visited={0} />, `/runs/${run.id}`, homeWith([]), {
    gets: { [`/api/runs/${run.id}`]: run },
  });
  await screen.findByRole("heading", { level: 1, name: run.title });
  return document.querySelector(".run-top .meta > span > b")?.textContent;
}

test("a helper whose question went to its starter waits for that member, not for you", async () => {
  const helper: Run = { ...base, status: "waiting", needsYou: false, parent: { run: "r-top", member: "lead", name: "probe" } };
  expect(await statusWord(helper)).toBe("Waits for lead");
});

test("a waiting run no member started says Needs you", async () => {
  expect(await statusWord({ ...base, status: "waiting", needsYou: true })).toBe("Needs you");
});

test("a helper that waits for your approval says Needs you", async () => {
  expect(await statusWord({ ...base, status: "waiting", needsYou: true, parent: { run: "r-top", member: "lead", name: "probe" } })).toBe("Needs you");
});
