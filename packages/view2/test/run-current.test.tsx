import { screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { MessageEntry, Run } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// Coming back to a run whose cached answer the loader took as current. The loader reads a run again
// when its answer is a second old or more (router.tsx preload). An answer it kept was current as the
// visit started, even when the page mounts a moment later, past that second. So what the next read
// adds arrived during the visit, and fades in.

const base = runs["r-7k2m"];
if (!base) throw new Error("helpers/runs.ts has no r-7k2m");

afterEach(() => {
  runs["r-7k2m"] = base;
  vi.restoreAllMocks();
});

/** A message of one line from the implementer to the reviewer. */
function message(seq: number, text: string): MessageEntry {
  return { kind: "message", seq, seqs: [seq], from: "implementer", to: ["reviewer"], text, at: "2026-12-05T09:00:00.000Z", steered: false, read: true, everyone: false };
}

const BEFORE = "Added the export.";
const LATER = "Pushed the fix.";

test("an answer the loader kept counts as current, though the page mounts more than a second after it was read", async () => {
  // The clock moves only when the test moves it, so dataUpdatedAt and the loader's time are known.
  const start = Date.now();
  let now = start;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const run: Run = { ...base, thread: [message(1, BEFORE)] };
  runs["r-7k2m"] = run;
  openAt("/runs/r-7k2m");
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  expect(within(pane).getByText(BEFORE)).toBeInTheDocument();

  await router.navigate({ to: "/" });
  await screen.findByRole("heading", { level: 1, name: "Home" });

  // 950 ms after the read, the loader finds the answer under a second old and keeps it. The page
  // mounts 100 ms later, 1050 ms after the read. The run's next read adds a message.
  now = start + 950;
  runs["r-7k2m"] = { ...run, thread: [message(1, BEFORE), message(2, LATER)] };
  const loaded = router.subscribe("onLoad", () => {
    now = start + 1050;
  });
  await router.navigate({ to: "/runs/$id", params: { id: "r-7k2m" } });
  loaded();

  expect(now).toBe(start + 1050);
  const back = await screen.findByRole("complementary", { name: "Thread" });
  const later = await within(back).findByText(LATER);
  expect(later.closest(".msg")?.classList.contains("arrived")).toBe(true);
  expect(within(back).getByText(BEFORE).closest(".msg")?.classList.contains("arrived")).toBe(false);
});
