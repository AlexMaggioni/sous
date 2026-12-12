import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { type Aim, RunBox } from "../src/run/box.tsx";
import { Toasts } from "../src/ui/toast.tsx";
import { acts, openAt, refusePosts } from "./helpers/app.tsx";
import { runViews } from "./helpers/run-views.ts";

// The box under the thread (brief item 8): it answers the question that waits, or shows the
// approval that waits with one button per exit and a note. With several waiting, it says which
// entry it answers and lets the reader pick another. Otherwise it writes to the entry at work.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** Opens the run page of `id` and returns its box, once it shows. */
async function boxOf(id: string): Promise<HTMLElement> {
  openAt(`/runs/${id}`);
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  return waitFor(() => {
    const found = pane.querySelector<HTMLElement>("#composer, .composer-done");
    if (!found) throw new Error("no box yet");
    return found;
  });
}

test("a step panel's Message on an entry that waits picks its wait, and on another writes to it, with a way back", async () => {
  const user = userEvent.setup();
  const run = runViews["r-p4r1"]!;
  const queries = new QueryClient();
  const draw = (aim: Aim | null) => (
    <QueryClientProvider client={queries}>
      <Toasts>
        <RunBox run={run} aim={aim} />
      </Toasts>
    </QueryClientProvider>
  );
  const { rerender } = render(draw(null));
  const target = () => document.querySelector("#composer .to-row .rchip .mono");
  expect(target()).toHaveTextContent("review.1/correctness/correctness.1");

  rerender(draw({ entry: "review.1/style/style.1", n: 1 }));
  expect(target()).toHaveTextContent("review.1/style/style.1");
  expect(screen.getByRole("textbox", { name: "Your answer" })).toBeInTheDocument();

  rerender(draw({ entry: "review.1", n: 2 }));
  expect(target()).toHaveTextContent("review.1");
  expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "Which entry to answer" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back to what waits" }));
  expect(target()).toHaveTextContent("review.1/style/style.1");
  expect(screen.getByRole("group", { name: "Which entry to answer" })).toBeInTheDocument();
});

test("a question that waits: the box answers it, and the answer goes to the entry that asked", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-3f9a");
  expect(box).toHaveClass("answer");
  expect(box.querySelector(".to-row .lbl")).toHaveTextContent("Answer");
  expect(box.querySelector(".to-row .rchip .mono")).toHaveTextContent("decide.1");
  expect(box.querySelector(".wait-pick")).toBeNull();
  const answer = within(box).getByRole("textbox", { name: "Your answer" });
  expect(answer).toHaveAttribute("placeholder", "Your answer to decide.1");
  await user.type(answer, "PLUM");
  await user.click(within(box).getByRole("button", { name: "Send answer" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-3f9a/tell", body: { text: "PLUM", entry: "decide.1" } })]));
  await waitFor(() => expect(answer).toHaveValue(""));
});

test("Command and Enter send the answer, and an empty answer sends nothing", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-3f9a");
  const answer = within(box).getByRole("textbox", { name: "Your answer" });
  await user.click(within(box).getByRole("button", { name: "Send answer" }));
  await user.type(answer, "   ");
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  expect(acts()).toEqual([]);
  await user.clear(answer);
  await user.type(answer, "PLUM");
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ path: "/api/v1/runs/r-3f9a/tell", body: { text: "PLUM", entry: "decide.1" } })]));
});

test("an approval that waits: one button per exit, with its when, and the files to read", async () => {
  const box = await boxOf("r-2b7e");
  expect(box.querySelector(".to-row")).toHaveTextContent("check.1waits for your approval");
  expect(within(box).getByRole("link", { name: "draft.md" })).toHaveAttribute("href", "/runs/r-2b7e/artifact?entry=draft.1&file=draft.md");
  expect(within(box).getByRole("textbox", { name: "Note for check.1" })).toBeInTheDocument();
  const exits = [...box.querySelectorAll<HTMLButtonElement>("button[data-exit]")];
  expect(exits.map((button) => button.dataset.exit)).toEqual(["ship", "revise"]);
  expect(exits[0]).toHaveAccessibleName("ship");
  expect(exits[0]).toHaveAttribute("title", "ship, to publish");
  expect(exits[1]).toHaveAccessibleName("revise The draft needs changes…");
  expect(exits[1]).toHaveAttribute("title", "revise: The draft needs changes. The note says which.");
  expect(within(box).queryByRole("button", { name: "Send" })).toBeNull();
});

test("a click on an exit approves it, with the note when there is one", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-2b7e");
  await user.click(within(box).getByRole("button", { name: "ship" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-2b7e/approve", body: { entry: "check.1", exit: "ship" } })]));

  await user.type(within(box).getByRole("textbox", { name: "Note for check.1" }), "Name the release date.");
  await user.click(within(box).getByRole("button", { name: /^revise/ }));
  await waitFor(() =>
    expect(acts().at(-1)).toEqual(expect.objectContaining({ path: "/api/v1/runs/r-2b7e/approve", body: { entry: "check.1", exit: "revise", note: "Name the release date." } })),
  );
});

test("an approval the server refuses shows its sentence, and keeps the note", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-2b7e");
  refusePosts("The approval at check.1 was already answered.");
  const note = within(box).getByRole("textbox", { name: "Note for check.1" });
  await user.type(note, "Ship it.");
  await user.click(within(box).getByRole("button", { name: "ship" }));
  expect(await screen.findByText("The approval at check.1 was already answered.")).toBeInTheDocument();
  expect(note).toHaveValue("Ship it.");
});

test("with two entries waiting, the box says which it answers and lets the reader pick the other", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-p4r1");
  const pick = within(box).getByRole("group", { name: "Which entry to answer" });
  expect(pick).toHaveTextContent(/^2 wait for you:/);
  const chips = within(pick).getAllByRole("button");
  expect(chips.map((chip) => chip.querySelector(".mono")?.textContent)).toEqual(["review.1/correctness/correctness.1", "review.1/style/style.1"]);
  expect(chips.map((chip) => chip.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  expect(box.querySelector(".to-row .rchip .mono")).toHaveTextContent("review.1/correctness/correctness.1");

  await user.click(chips[1]!);
  expect(chips.map((chip) => chip.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
  expect(box.querySelector(".to-row .rchip .mono")).toHaveTextContent("review.1/style/style.1");
  await user.type(within(box).getByRole("textbox", { name: "Your answer" }), "Keep the old names.");
  await user.click(within(box).getByRole("button", { name: "Send answer" }));
  await waitFor(() =>
    expect(acts()).toEqual([expect.objectContaining({ path: "/api/v1/runs/r-p4r1/tell", body: { text: "Keep the old names.", entry: "review.1/style/style.1" } })]),
  );
});

test("with nothing waiting, the box writes to the entry at work", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-7k2m");
  expect(box).not.toHaveClass("answer");
  expect(box.querySelector(".to-row .rchip .mono")).toHaveTextContent("review.1");
  await user.type(within(box).getByRole("textbox", { name: "Message" }), "Check the header row.");
  await user.click(within(box).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ path: "/api/v1/runs/r-7k2m/tell", body: { text: "Check the header row.", entry: "review.1" } })]));
});

test("a run with no entry at work that can still take a message lets sous pick the entry", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-6e0b");
  expect(box.querySelector(".to-row")).toHaveTextContent("Tothe entry at work");
  await user.type(within(box).getByRole("textbox", { name: "Message" }), "Stop after this pass.");
  await user.click(within(box).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ path: "/api/v1/runs/r-6e0b/tell", body: { text: "Stop after this pass." } })]));
});

test("a run that is done closes the box", async () => {
  const box = await boxOf("r-8c1d");
  expect(box).toHaveClass("composer-done");
  expect(box).toHaveTextContent("The run is done, so the box is closed.");
  expect(within(box).queryByRole("textbox")).toBeNull();
});
