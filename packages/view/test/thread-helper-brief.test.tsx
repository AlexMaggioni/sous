import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Run } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The brief of a helper's run (dynamic workflows DESIGN.md section 6, "On the page"): the API sends
// it with its starter as its by, so the thread heads it with that member, as it heads the member's
// sous tell, in place of "You to". The brief of a run that the person started stays "You to".

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const at = (minute: number) => `2026-12-08T09:${String(minute).padStart(2, "0")}:00.000Z`;
const BRIEF = "Time the parser on the big fixture.";

/** r-7k2m, a run the person started, as the run `id` with only its brief, or as a helper that lead of r-top started when `parent` is set. */
function briefed(id: string, parent: boolean): void {
  const base = runs["r-7k2m"]!;
  const run: Run = {
    ...base,
    id,
    ...(parent ? { parent: { run: "r-top", member: "lead", name: "slow-helper" } } : {}),
    thread: [
      {
        kind: "brief",
        seq: 1,
        seqs: [1],
        from: "person",
        to: ["implementer"],
        text: BRIEF,
        at: at(1),
        steered: false,
        read: true,
        everyone: false,
        ...(parent ? { by: { run: "r-top", member: "lead" } } : {}),
      },
    ],
    needs: [],
  };
  runs[id] = run;
}

/** The head of the brief on the page of the run `id`. */
async function briefHead(id: string): Promise<string | null | undefined> {
  openAt(`/runs/${id}`);
  await waitFor(() => expect(router.state.location.pathname).toBe(`/runs/${id}`));
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  const row = (await within(pane).findByText(BRIEF)).closest(".msg");
  return row?.querySelector(".mh .to-l")?.textContent;
}

test("a helper's brief is headed with the member that started the helper", async () => {
  briefed("r-hb", true);
  expect(await briefHead("r-hb")).toBe("lead to");
});

test("the brief of a run the person started stays headed You to", async () => {
  briefed("r-pb", false);
  expect(await briefHead("r-pb")).toBe("You to");
});
