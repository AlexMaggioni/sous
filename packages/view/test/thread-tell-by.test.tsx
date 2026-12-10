import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { MessageEntry, Run } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// A message a member sent with sous tell (dynamic workflows DESIGN.md section 6, "On the page"):
// the thread names that member in place of "You". The member that started this helper run is named
// alone, and a member of another run is named with its run. The person's own message stays "You to".

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const at = (minute: number) => `2026-12-08T09:${String(minute).padStart(2, "0")}:00.000Z`;

/** A message from the person to implementer, read, sent by `by` when given. */
function told(seq: number, text: string, by?: { run: string; member: string }): MessageEntry {
  return { kind: "message", seq, seqs: [seq], from: "person", to: ["implementer"], text, at: at(seq), steered: false, read: true, everyone: false, ...(by ? { by } : {}) };
}

// r-7k2m as a helper that lead of r-top started, with a tell from lead, one from scout of r-other,
// and one from the person.
const base = runs["r-7k2m"]!;
const helper: Run = {
  ...base,
  id: "r-tb",
  parent: { run: "r-top", member: "lead", name: "ticket" },
  thread: [
    { kind: "brief", seq: 1, seqs: [1], from: "person", to: ["implementer"], text: "Implement TK-142.", at: at(1), steered: false, read: true, everyone: false },
    told(2, "Keep the CSV columns in the table's order.", { run: "r-top", member: "lead" }),
    told(3, "The export also needs a header row.", { run: "r-other", member: "lead" }),
    told(4, "Skip the empty invoices.", { run: "r-other", member: "scout" }),
    told(5, "Use cents for the amounts."),
  ],
  needs: [],
};
runs["r-tb"] = helper;

/** Opens the helper run's page. */
async function openHelper(): Promise<void> {
  openAt("/runs/r-tb");
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-tb"));
}

/** The head of the thread's message that holds `text`. */
async function headOf(text: string): Promise<string | null | undefined> {
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  const row = (await within(pane).findByText(text)).closest(".msg");
  return row?.querySelector(".mh .to-l")?.textContent;
}

test("a tell from the member that started the run names that member", async () => {
  await openHelper();
  expect(await headOf("Keep the CSV columns in the table's order.")).toBe("lead to");
});

test("a tell from a member of another run names the member and its run", async () => {
  await openHelper();
  expect(await headOf("The export also needs a header row.")).toBe("lead of run r-other to");
  expect(await headOf("Skip the empty invoices.")).toBe("scout of run r-other to");
});

test("the person's own message stays headed You to", async () => {
  await openHelper();
  expect(await headOf("Use cents for the amounts.")).toBe("You to");
});
