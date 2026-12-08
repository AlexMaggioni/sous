import { screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Run } from "../src/api/contract.ts";
import { RunPage } from "../src/pages/run.tsx";
import { homeWith, renderAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The head of a helper's own page (dynamic workflows DESIGN.md section 6, "On the page"): next to
// "Started" it says "Started by lead in run <id>: <why>", and the starter's run links to its page.
// A workflow whose file is in neither workflow folder reads "made for this run", and its name is
// no link, since the workflow page cannot open it.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const base = runs["r-7k2m"] as Run;

/** The meta line of the run's head, once the page has read the run from /api/runs/<id>. */
async function meta(run: Run): Promise<HTMLElement> {
  await renderAt(<RunPage id={run.id} search={{}} visited={0} />, `/runs/${run.id}`, homeWith([]), {
    gets: { [`/api/runs/${run.id}`]: run },
  });
  await screen.findByRole("heading", { level: 1, name: run.title });
  const found = document.querySelector(".run-top .meta");
  if (!(found instanceof HTMLElement)) throw new Error("the run head has no meta");
  return found;
}

/** The meta's span that starts with `words`, or undefined. */
const spanOf = (line: HTMLElement, words: string) => [...line.querySelectorAll(":scope > span")].find((span) => span.textContent?.startsWith(words));

/** r-7k2m as a helper that lead of r-top started, with the reason `why` when given. */
function helperRun(why?: string): Run {
  return { ...base, parent: { run: "r-top", member: "lead", name: "probe", ...(why === undefined ? {} : { why }) } };
}

test("a helper's head says who started it in which run, and why", async () => {
  const line = await meta(helperRun("Check the parser alone, before the fix."));
  expect(spanOf(line, "Started by lead")?.textContent).toBe("Started by lead in run r-top: Check the parser alone, before the fix.");
});

test("the starter's run links to its page", async () => {
  const line = await meta(helperRun("Check the parser alone, before the fix."));
  const link = spanOf(line, "Started by lead")?.querySelector("a");
  expect(link?.textContent).toBe("r-top");
  expect(link?.getAttribute("href")).toBe("/runs/r-top");
});

test("a helper started with no reason says only who started it", async () => {
  const line = await meta(helperRun());
  expect(spanOf(line, "Started by lead")?.textContent).toBe("Started by lead in run r-top");
});

test("a run no member started has no such line", async () => {
  const line = await meta(base);
  expect(line.textContent).toContain(base.id);
  expect(spanOf(line, "Started by")).toBeUndefined();
});

test("a workflow made for this run says so, and its name is no link", async () => {
  const line = await meta({ ...base, size: "workflow", workflow: { name: "fix-loop", file: "/work/web/plans/fix-loop.md", made: true } });
  const what = spanOf(line, "Workflow");
  expect(what?.textContent).toBe("Workflow fix-loop, made for this run");
  expect(what?.querySelector("a")).toBeNull();
});

test("a saved workflow's name links to its page in the run's project", async () => {
  const line = await meta({ ...base, size: "workflow", workflow: { name: "ticket", file: "/work/web/.sous/workflows/ticket.md" } });
  const what = spanOf(line, "Workflow");
  expect(what?.textContent).toBe("Workflow ticket");
  const href = new URL(what?.querySelector("a")?.getAttribute("href") ?? "", "http://127.0.0.1");
  expect(href.pathname).toBe("/workflows/ticket");
});
