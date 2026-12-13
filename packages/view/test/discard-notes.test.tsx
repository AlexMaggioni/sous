import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { acts, openAt } from "./helpers/app.tsx";
import { runViews } from "./helpers/run-views.ts";

// The notes of a discard (decision 104): DELETE /runs/<id> answers { notes }, the lines sous adds
// to the reply, such as a teardown script that failed. The page goes home, as it did, and shows
// the notes in a toast, where it reports its other acts, under "Run <id> is gone.". Unlike the
// other toasts, which go after 4 seconds, it stays until the person dismisses it. With no notes,
// the page shows nothing more than it did.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const NOTES = [
  "The teardown script .sous/teardown.sh failed with exit code 2. Its output:\n\ndocker is not running",
  "The teardown script .sous/teardown.sh failed with exit code 1. Its output:\n\n(none)",
];

/** Opens the done run r-8c1d, discards it with the head's Discard and the dialog's, and waits until the page is home. */
async function discard(user: ReturnType<typeof userEvent.setup>, notes?: string[]): Promise<void> {
  openAt("/runs/r-8c1d", undefined, notes ? { notes } : {});
  const main = await screen.findByRole("main");
  const title = await within(main).findByRole("heading", { level: 1, name: runViews["r-8c1d"]!.title });
  await user.click(within(title.closest<HTMLElement>(".run-top")!).getByRole("button", { name: "Discard" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Discard this run?" });
  await user.click(within(dialog).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "DELETE", path: "/api/v1/runs/r-8c1d" })]));
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
}

test("a discard whose answer has notes goes home and shows each note under Run r-8c1d is gone., and the toast stays until Dismiss", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await discard(user, NOTES);
  const toast = await screen.findByRole("dialog", { name: "Run r-8c1d is gone." });
  expect(Array.from(toast.querySelectorAll(".toast-notes p"), (note) => note.textContent)).toEqual(NOTES);

  // The other toasts go after 4 seconds. This one is still there after 10.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(toast).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Run r-8c1d is gone." })).toBe(toast);

  await user.click(within(toast).getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Run r-8c1d is gone." })).toBeNull());
});

test("a discard whose answer has no notes goes home and shows no toast", async () => {
  const user = userEvent.setup();
  await discard(user);
  await screen.findByRole("heading", { level: 1, name: "Home" });
  expect(document.querySelector(".toast")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});
