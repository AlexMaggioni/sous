import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { type Aim, RunBox } from "../src/run/box.tsx";
import { Toasts } from "../src/ui/toast.tsx";
import { acts, holdActs, holdPolls, homeReads, openAt, refusePosts, settledHomeReads } from "./helpers/app.tsx";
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
  expect(exits[0]).toHaveAttribute("title", "ship to publish");
  expect(exits[1]).toHaveAccessibleName("revise The draft needs changes…");
  expect(exits[1]).toHaveAttribute("title", "revise to draft. The draft needs changes. The note says which.");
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

/**
 * Says the box of a run that is not running keeps a message for when it resumes, as decision 85
 * words it. With no aim it names no entry. Aimed at an entry by a step panel's Message, its to-row
 * names that entry.
 */
function keepsForResume(box: HTMLElement, aimedAt?: string): void {
  if (aimedAt) expect(box.querySelector(".to-row .rchip .mono")).toHaveTextContent(aimedAt);
  else expect(box.querySelector(".to-row")).toBeNull();
  expect(within(box).getByRole("textbox", { name: "Message" })).toHaveAttribute("placeholder", "Leave a message for when the run resumes.");
  expect(box.querySelector(".c-foot .hint")).toHaveTextContent(/^sous keeps it and sends it to the step's agent when the run resumes\.$/);
  expect(box).not.toHaveTextContent("Steer the agent at work.");
}

test("a blocked run's box keeps a message for when the run resumes, and sends it with no entry", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-6e0b");
  keepsForResume(box);
  await user.type(within(box).getByRole("textbox", { name: "Message" }), "Stop after this pass.");
  await user.click(within(box).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ path: "/api/v1/runs/r-6e0b/tell", body: { text: "Stop after this pass." } })]));
});

test("a stopped run's box keeps a message for when the run resumes, and sends it with no entry", async () => {
  const user = userEvent.setup();
  const box = await boxOf("r-5s0p");
  keepsForResume(box);
  await user.type(within(box).getByRole("textbox", { name: "Message" }), "Keep the old name as an alias.");
  await user.keyboard("{Control>}{Enter}{/Control}");
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ path: "/api/v1/runs/r-5s0p/tell", body: { text: "Keep the old name as an alias." } })]));
});

/** The box of r-5s0p with `status` and `aim`, alone, with fetch answering `{}` to each call. */
function restingBox() {
  const run = runViews["r-5s0p"]!;
  const queries = new QueryClient();
  const draw = (status: "failed" | "interrupted", aim: Aim | null) => (
    <QueryClientProvider client={queries}>
      <Toasts>
        <RunBox run={{ ...run, status }} aim={aim} />
      </Toasts>
    </QueryClientProvider>
  );
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  return draw;
}

/** The path and JSON body of the last call the box made. */
function lastSent(): [string, unknown] {
  const [path, init] = vi.mocked(fetch).mock.calls.at(-1)!;
  return [String(path), JSON.parse(String(init?.body)) as unknown];
}

test("a failed run's box keeps a message for when the run resumes, and with no aim sends it with no entry", async () => {
  const user = userEvent.setup();
  const draw = restingBox();
  const { container } = render(draw("failed", null));
  keepsForResume(container.querySelector<HTMLElement>("#composer")!);
  await user.type(screen.getByRole("textbox", { name: "Message" }), "Use the new name.");
  await user.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1));
  expect(lastSent()).toEqual(["/api/v1/runs/r-5s0p/tell", { text: "Use the new name." }]);
});

test("an interrupted run's box, aimed at an entry by a step panel's Message, keeps the message for that entry (decision 85)", async () => {
  const user = userEvent.setup();
  const draw = restingBox();
  const { rerender, container } = render(draw("interrupted", null));
  keepsForResume(container.querySelector<HTMLElement>("#composer")!);
  rerender(draw("interrupted", { entry: "rename.1", n: 1 }));
  keepsForResume(container.querySelector<HTMLElement>("#composer")!, "rename.1");
  await user.type(screen.getByRole("textbox", { name: "Message" }), "Use the new name.");
  await user.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1));
  expect(lastSent()).toEqual(["/api/v1/runs/r-5s0p/tell", { text: "Use the new name.", entry: "rename.1" }]);
});

/**
 * Opens the run page of `id` with each act held open until the returned release runs, and returns
 * its box and that release.
 */
async function boxHeld(id: string): Promise<{ box: HTMLElement; release: () => void }> {
  const box = await boxOf(id);
  return { box, release: holdActs() };
}

test("while a message is out, Send is disabled, and Command or Control and Enter posts nothing more", async () => {
  const user = userEvent.setup();
  const { box, release } = await boxHeld("r-7k2m");
  const area = within(box).getByRole("textbox", { name: "Message" });
  await user.type(area, "Check the header row.");
  await user.keyboard("{Control>}{Enter}{/Control}");
  await waitFor(() => expect(within(box).getByRole("button", { name: "Send" })).toBeDisabled());
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await user.keyboard("{Control>}{Enter}{/Control}");
  release();
  await waitFor(() => expect(area).toHaveValue(""));
  expect(within(box).getByRole("button", { name: "Send" })).toBeEnabled();
  expect(acts().map((call) => call.body)).toEqual([{ text: "Check the header row.", entry: "review.1" }]);
});

test("while an answer is out, Send answer is disabled, and Command and Enter posts nothing more", async () => {
  const user = userEvent.setup();
  const { box, release } = await boxHeld("r-3f9a");
  const area = within(box).getByRole("textbox", { name: "Your answer" });
  await user.type(area, "PLUM");
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await waitFor(() => expect(within(box).getByRole("button", { name: "Send answer" })).toBeDisabled());
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await user.keyboard("{Control>}{Enter}{/Control}");
  release();
  await waitFor(() => expect(area).toHaveValue(""));
  expect(acts().map((call) => call.body)).toEqual([{ text: "PLUM", entry: "decide.1" }]);
});

test("while an approval is out, every exit's button is disabled", async () => {
  const user = userEvent.setup();
  const { box, release } = await boxHeld("r-2b7e");
  await user.click(within(box).getByRole("button", { name: "ship" }));
  const exits = [...box.querySelectorAll<HTMLButtonElement>("button[data-exit]")];
  await waitFor(() => exits.forEach((button) => expect(button).toBeDisabled()));
  await user.click(exits[1]!);
  release();
  await waitFor(() => exits.forEach((button) => expect(button).toBeEnabled()));
  expect(acts().map((call) => call.body)).toEqual([{ entry: "check.1", exit: "ship" }]);
});

test("a message makes Home's list read again", async () => {
  const release = holdPolls();
  try {
    const user = userEvent.setup();
    const box = await boxOf("r-7k2m");
    const before = await settledHomeReads();
    await user.type(within(box).getByRole("textbox", { name: "Message" }), "Check the header row.");
    await user.click(within(box).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(acts()).toHaveLength(1));
    await waitFor(() => expect(homeReads()).toBeGreaterThan(before));
  } finally {
    release();
  }
});

test("an approval makes Home's list read again", async () => {
  const release = holdPolls();
  try {
    const user = userEvent.setup();
    const box = await boxOf("r-2b7e");
    const before = await settledHomeReads();
    await user.click(within(box).getByRole("button", { name: "ship" }));
    await waitFor(() => expect(acts()).toHaveLength(1));
    await waitFor(() => expect(homeReads()).toBeGreaterThan(before));
  } finally {
    release();
  }
});

test("a run that is done closes the box", async () => {
  const box = await boxOf("r-8c1d");
  expect(box).toHaveClass("composer-done");
  expect(box).toHaveTextContent("The run is done, so the box is closed.");
  expect(within(box).queryByRole("textbox")).toBeNull();
});
