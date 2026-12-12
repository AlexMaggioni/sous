import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Run, ThreadEntry } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// A hands-off run's line for a helper's question (dynamic workflows DESIGN.md section 5.5): the
// question went to the member that started the helper, which answers it in the person's place. The
// thread says so, and does not say that nobody could answer.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const at = (minute: number) => `2026-12-08T09:${String(minute).padStart(2, "0")}:00.000Z`;

const QUESTION = "Which database?";

// r-7k2m as a hands-off run whose member implementer started the helper migrator, which asked.
const base = runs["r-7k2m"]!;
const refused: ThreadEntry = { kind: "refused", from: "migrator", nobody: QUESTION, starter: "implementer", at: at(2) };
runs["r-rh"] = {
  ...base,
  id: "r-rh",
  handsOff: true,
  thread: [
    { kind: "brief", seq: 1, seqs: [1], from: "person", to: ["implementer"], text: "Implement TK-142.", at: at(1), steered: false, read: true, everyone: false },
    refused,
  ],
  needs: [],
} satisfies Run;

test("a helper's question in a hands-off run names the member that answers in the person's place", async () => {
  openAt("/runs/r-rh");
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-rh"));
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  const said = await within(pane).findByText("migrator asked you, and implementer answers in your place, since this run is hands-off.");
  const row = said.closest(".line");
  expect(row).toBeInstanceOf(HTMLElement);
  expect(within(row as HTMLElement).getByText(QUESTION)).toHaveClass("muted");
  expect(within(pane).queryByText(/nobody could answer/)).toBeNull();
});
