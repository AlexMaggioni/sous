import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt, posts } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// While a POST is out, its button is disabled (DESIGN.md section 5), and Cmd+Enter or Ctrl+Enter does
// what that button does, so neither key posts again until the answer comes back.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const QUESTION = "Do you mean the invoices in the current filter, or every invoice of the account?";

// E's r-7k2m, whose reviewer asks the person a question.
runs["r-7k2m"] = { ...runs["r-7k2m"]!, needs: [{ member: "reviewer", kind: "question", seq: 3, text: QUESTION, at: "2026-12-05T09:03:00.000Z" }] };

/**
 * Opens the run page of `id` with each POST held open until the returned release runs, and gives
 * its box's textarea, found by `label`, and that release.
 */
async function openHeld(id: string, label: string): Promise<{ area: HTMLTextAreaElement; box: HTMLElement; release: () => void }> {
  openAt(`/runs/${id}`);
  const answer = globalThis.fetch;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = answer(input, init);
      if (init?.method === "POST") await held;
      return response;
    }),
  );
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  const area = await within(pane).findByLabelText(label);
  if (!(area instanceof HTMLTextAreaElement)) throw new Error(`${label} is no textarea`);
  const box = area.closest(".composer");
  if (!(box instanceof HTMLElement)) throw new Error("the textarea sits in no .composer");
  return { area, box, release };
}

test("Cmd+Enter and Ctrl+Enter post nothing more while an answer is out", async () => {
  const user = userEvent.setup();
  const { area, box, release } = await openHeld("r-7k2m", "Your answer");
  await user.type(area, "The filtered list.");
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await waitFor(() => expect(within(box).getByRole("button", { name: "Send answer" })).toBeDisabled());
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await user.keyboard("{Control>}{Enter}{/Control}");
  release();
  await waitFor(() => expect(area).toHaveValue(""));
  expect(posts.map((post) => post.body)).toEqual([{ text: "The filtered list.", member: "reviewer" }]);
  expect(router.state.location.pathname).toBe("/runs/r-7k2m");
});

test("Cmd+Enter posts nothing more while a message is out", async () => {
  const user = userEvent.setup();
  const { area, box, release } = await openHeld("r-3f9a", "Message");
  await user.type(area, "Use the existing queue.");
  await user.keyboard("{Control>}{Enter}{/Control}");
  await waitFor(() => expect(within(box).getByRole("button", { name: "Send" })).toBeDisabled());
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  release();
  await waitFor(() => expect(area).toHaveValue(""));
  expect(posts.map((post) => post.body)).toEqual([{ text: "Use the existing queue.", member: "implementer" }]);
});
