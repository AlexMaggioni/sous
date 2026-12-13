import type { RunView } from "@sous-run/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";
import { runViews } from "./helpers/run-views.ts";

// The run page's thread pane: folding it to its rail and opening it again, with focus moving to the
// button that shows; the strip's Answer, which opens the pane on the box; and the rows of events
// that arrive while the page shows, which fade in.

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Opens the run page of `id` and returns its view root once the thread shows. */
async function pageOf(id: string, views?: Record<string, RunView>): Promise<HTMLElement> {
  openAt(`/runs/${id}`, undefined, views ? { views } : {});
  await screen.findByRole("complementary", { name: "Thread" });
  expect(router.state.location.pathname).toBe(`/runs/${id}`);
  return document.getElementById("runview")!;
}

/** Folds the thread with its button, and returns the rail. */
async function fold(user: ReturnType<typeof userEvent.setup>, root: HTMLElement): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  expect(root).toHaveClass("pane-closed");
  return screen.getByRole("complementary", { name: "Thread, folded" });
}

test("Fold the thread folds the pane to its rail, and focus moves to Open the thread", async () => {
  const user = userEvent.setup();
  const root = await pageOf("r-7k2m");
  expect(root).not.toHaveClass("pane-closed");
  const rail = await fold(user, root);
  expect(within(rail).getByRole("button", { name: "Open the thread" })).toHaveFocus();
});

test("each of the rail's buttons opens the pane, and focus moves to Fold the thread", async () => {
  const user = userEvent.setup();
  const root = await pageOf("r-3f9a");
  const count = runViews["r-3f9a"]!.events.length;
  for (const name of ["Open the thread", `${count} events`, "decide.1 waits for you"]) {
    const rail = await fold(user, root);
    const button = within(rail).queryByRole("button", { name }) ?? within(rail).getByTitle(name);
    await user.click(button);
    expect(root).not.toHaveClass("pane-closed");
    expect(screen.getByRole("button", { name: "Fold the thread" })).toHaveFocus();
  }
});

test("the rail's needs button shows the waiting icon only, named for the entry that waits", async () => {
  const user = userEvent.setup();
  const rail = await fold(user, await pageOf("r-3f9a"));
  const needs = within(rail).getByRole("button", { name: "decide.1 waits for you" });
  expect(needs).toHaveAttribute("title", "decide.1 waits for you");
  expect(needs).toHaveTextContent(/^$/);
  expect(needs.querySelector("svg")).not.toBeNull();
});

test("a run with nothing that waits has no needs button on its rail", async () => {
  const user = userEvent.setup();
  const rail = await fold(user, await pageOf("r-7k2m"));
  expect(rail.querySelector(".rail-needs")).toBeNull();
});

test("the strip's Answer opens the folded pane and focuses the box with no scroll", async () => {
  const user = userEvent.setup();
  const root = await pageOf("r-3f9a");
  await fold(user, root);
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  await user.click(root.querySelector<HTMLElement>(".peek.needs")!);
  expect(root).not.toHaveClass("pane-closed");
  const area = screen.getByRole("textbox", { name: "Your answer" });
  await waitFor(() => expect(area).toHaveFocus());
  const calls = focus.mock.contexts.flatMap((element, i) => (element === area ? [focus.mock.calls[i]![0]] : []));
  expect(calls).toEqual([{ preventScroll: true }]);
});

test("an event that arrives while the page shows fades in, and the events there at open do not", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const views: Record<string, RunView> = { ...runViews };
  const root = await pageOf("r-7k2m", views);
  const rows = () => [...root.querySelectorAll<HTMLElement>(".msgs [data-kind]")];
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  expect(rows().filter((row) => row.classList.contains("arrived"))).toEqual([]);

  const run = runViews["r-7k2m"]!;
  const last = run.events.at(-1)!;
  views["r-7k2m"] = { ...run, events: [...run.events, { kind: "note", text: "The reviewer read the tests.", seq: last.seq + 1, at: last.at, frame: "" }] };
  await vi.advanceTimersByTimeAsync(1000);
  const note = await within(root).findByText("The reviewer read the tests.");
  const row = note.closest<HTMLElement>("[data-kind]")!;
  expect(row).toHaveClass("arrived");
  expect(rows().filter((each) => each.classList.contains("arrived"))).toEqual([row]);
  // Once no other event came for a while, it counts as seen.
  await vi.advanceTimersByTimeAsync(500);
  await waitFor(() => expect(row).not.toHaveClass("arrived"));
});
