import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";

// Selections on the run page of r-7k2m with its real graph: a click on a step, on an exit's label
// and on the empty canvas each replace the history entry, and Escape closes the step panel and gives
// focus back to the step's node without scrolling.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** The graph's element that `selector` finds, once it shows. */
async function graphPart(selector: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector(`#canvas ${selector}`);
    if (!(found instanceof HTMLElement)) throw new Error(`nothing in the graph at ${selector}`);
    return found;
  });
}

test("a step, an exit and the empty canvas each replace the history entry, so Back leaves the run page", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  const step = await graphPart('button.node.step[data-step="review"]');
  const entries = window.history.length;

  await user.click(step);
  await waitFor(() => expect(router.state.location.search).toEqual({ step: "review" }));
  await user.click(screen.getByRole("button", { name: /^Exit review from implement to review\./ }));
  await waitFor(() => expect(router.state.location.search).toEqual({ from: "implement", to: "review" }));
  await user.click(await graphPart(".react-flow__pane"));
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m"));

  expect(window.history.length).toBe(entries);
});

test("Escape closes the step panel and gives focus back to its step's node without scrolling", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m?step=review");
  await waitFor(() => expect(document.querySelector(".step-pop")).not.toBeNull());
  const node = await graphPart('button.node.step[data-step="review"]');
  const focus = vi.spyOn(HTMLElement.prototype, "focus");

  await user.keyboard("{Escape}");
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m"));
  await waitFor(() => expect(document.querySelector(".step-pop")).toBeNull());
  expect(node).toHaveFocus();
  const calls = focus.mock.contexts.flatMap((element, i) => (element === node ? [focus.mock.calls[i]![0]] : []));
  expect(calls).toEqual([{ preventScroll: true }]);
});
