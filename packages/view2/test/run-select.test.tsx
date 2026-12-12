import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt } from "./helpers/app.tsx";

// The run page of E's r-7k2m with its real team graph: a click on the route from implementer to
// reviewer, on the reviewer's node and on the empty canvas each send their selection.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** The graph's element that `selector` finds, such as the reviewer's node. */
function graphPart(selector: string): HTMLElement {
  const found = document.querySelector(`#canvas ${selector}`);
  if (!(found instanceof HTMLElement)) throw new Error(`nothing in the graph at ${selector}`);
  return found;
}

test("a route, a member and the empty canvas each replace the history entry, so Back leaves the run page", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  const route = await screen.findByRole("button", { name: /^Route implementer to reviewer\b/ });
  const entries = window.history.length;

  await user.click(route);
  await waitFor(() => expect(router.state.location.search).toEqual({ from: "implementer", to: "reviewer" }));
  await user.click(graphPart('.node[data-member="reviewer"]'));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-7k2m/reviewer"));
  await user.click(graphPart(".react-flow__pane"));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-7k2m"));

  expect(window.history.length).toBe(entries);
});
