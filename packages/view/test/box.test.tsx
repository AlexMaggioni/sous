import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { MemberView, Run } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { holdPolls, homeReads, openAt, posts, settledHomeReads } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The box in its modes and the @ list (DESIGN.md sections 5 and 11, decision 37, Q8). Each test opens
// a run page and drives the box as a person would, by mouse and by keys.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const at = (minute: number) => `2026-12-05T09:${String(minute).padStart(2, "0")}:00.000Z`;

const QUESTION = "Do you mean the invoices in the current filter, or every invoice of the account?";
const DRAFT = "Draft for v2.4.0: 2 new, 1 fixed. I will post it to #releases once you approve.";

// E's r-7k2m, whose reviewer asks the person a question.
const ticket = runs["r-7k2m"]!;
runs["r-7k2m"] = { ...ticket, needs: [{ member: "reviewer", kind: "question", seq: 3, text: QUESTION, at: at(3) }] };

/** A member of `run` like E's reviewer, under another name and state. */
function memberLike(run: string, name: string, state: MemberView["state"]): MemberView {
  const reviewer = ticket.members.find((member) => member.name === "reviewer")!;
  return { ...reviewer, name, agent: name, state, lit: state === "asking", join: { run, member: name, can: true, command: `sous join ${run} ${name}` } };
}

// E's r-2b7e: the writer waits for the person's approval, and its route to done runs a script.
runs["r-2b7e"] = {
  ...ticket,
  id: "r-2b7e",
  title: "Release notes since v2.3.0",
  workflow: { name: "release-notes", file: "/work/web/.sous/workflows/release-notes.md" },
  team: {
    start: "writer",
    members: ["writer"],
    routes: [
      { from: "writer", to: "person", approval: true, next: true, taken: 1, failed: 0, last: true, failLast: false },
      { from: "writer", to: "done", run: "scripts/post-release.sh", approval: false, next: true, taken: 0, failed: 0, last: false, failLast: false },
    ],
    asked: ["writer"],
  },
  members: [memberLike("r-2b7e", "writer", "asking")],
  needs: [{ member: "writer", kind: "approval", seq: 1, text: DRAFT, at: at(9), next: "scripts/post-release.sh" }],
};

// E's r-9d4c, a run that is done.
const running = runs["r-3f9a"]!;
runs["r-9d4c"] = {
  ...running,
  id: "r-9d4c",
  title: "Show the queue position in sous status",
  status: "done",
  needsYou: false,
  result: "sous status now prints the queue position.",
  members: running.members.map((member) => ({ ...member, state: "done" as const })),
  can: { tell: false, stop: false, resume: false, discard: true },
};

// E's r-3f9a with an overseer on its team. The overseer is off the @ list and @everyone (Q8).
const overseen: Run = {
  ...running,
  id: "r-ov",
  team: { ...running.team!, members: [...running.team!.members, "overseer"] },
  members: [...running.members, memberLike("r-ov", "overseer", "idle")],
};
runs["r-ov"] = overseen;

/** The run page of `id`, and its box's textarea, found by its label. */
async function openBox(id: string, label = "Message"): Promise<{ area: HTMLTextAreaElement; box: HTMLElement }> {
  openAt(`/runs/${id}`);
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  const area = await within(pane).findByLabelText(label);
  if (!(area instanceof HTMLTextAreaElement)) throw new Error(`${label} is no textarea`);
  const box = area.closest(".composer");
  if (!(box instanceof HTMLElement)) throw new Error("the textarea sits in no .composer");
  return { area, box };
}

/** The names on the box's chips, in order: each chip's name span, beside its avatar or stack. */
const chipsOf = (box: HTMLElement) => [...box.querySelectorAll(".rchip")].map((chip) => chip.querySelector(":scope > span:not(.stack)")?.textContent);

/** The names the @ list offers, in order, as "@name". */
function offered(): string[] {
  const list = screen.getByRole("listbox");
  return within(list)
    .getAllByRole("option")
    .map((option) => option.querySelector(".mn")?.textContent ?? "");
}

/** The name of the option the keys have picked in the @ list. */
function active(): string {
  const options = within(screen.getByRole("listbox")).getAllByRole("option");
  const on = options.filter((option) => option.getAttribute("aria-selected") === "true");
  expect(on).toHaveLength(1);
  return on[0]!.querySelector(".mn")?.textContent ?? "";
}

test("on r-7k2m the box opens in question mode for reviewer, and Send answer posts a tell to reviewer", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-7k2m", "Your answer");
  expect(box).toHaveClass("composer", "answer");
  expect(within(box).getByText("Answer")).toBeInTheDocument();
  expect(chipsOf(box)).toEqual(["reviewer"]);
  expect(area).toHaveAttribute("placeholder", "Your answer to reviewer");
  expect(within(box).getByText("The run goes on as soon as you answer.")).toBeInTheDocument();
  expect(within(box).getByRole("button", { name: "Write to someone else" })).toBeInTheDocument();

  // An empty answer posts nothing and focuses the box.
  const send = within(box).getByRole("button", { name: "Send answer" });
  await user.click(send);
  expect(area).toHaveFocus();
  expect(posts).toEqual([]);

  await user.type(area, "The filtered list.");
  await user.click(send);
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/runs/r-7k2m/tell", contentType: "application/json", body: { text: "The filtered list.", member: "reviewer" } });
  await waitFor(() => expect(area).toHaveValue(""));
});

test("Write to someone else drops the asker's chip and leaves the mode, and Back to your answer returns", async () => {
  const user = userEvent.setup();
  const { box } = await openBox("r-7k2m", "Your answer");
  await user.click(within(box).getByRole("button", { name: "Write to someone else" }));

  const message = await screen.findByLabelText("Message");
  const other = message.closest(".composer") as HTMLElement;
  expect(other).not.toHaveClass("answer");
  expect(chipsOf(other)).toEqual([]);
  expect(message).toHaveAttribute("placeholder", "Type @ to pick who gets it");
  expect(message).toHaveFocus();

  await user.click(within(other).getByRole("button", { name: "Back to your answer" }));
  expect(await screen.findByRole("button", { name: "Send answer" })).toBeInTheDocument();
});

test("on r-2b7e Approve posts approve for writer, Send back needs a note and posts it as a tell, and a note rides on Approve", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-2b7e", "Note for writer");
  expect(chipsOf(box)).toEqual(["writer"]);
  expect(within(box).getByText("waits for your approval")).toBeInTheDocument();
  expect(box.querySelector(".c-foot .hint")).toHaveTextContent("Approve runs scripts/post-release.sh next.");
  expect(area).toHaveAttribute("placeholder", "What should change? Needed to send it back.");
  const approve = within(box).getByRole("button", { name: "Approve" });
  const back = within(box).getByRole("button", { name: "Send back" });

  await user.click(approve);
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/runs/r-2b7e/approve", contentType: "application/json", body: { member: "writer" } });
  await waitFor(() => expect(approve).toBeEnabled());

  // Send back with no note posts nothing, asks for the note and focuses the box.
  await user.click(back);
  expect(area).toHaveAttribute("placeholder", "Write what should change, then send it back.");
  expect(area).toHaveFocus();
  expect(posts).toHaveLength(1);

  await user.type(area, "Name the pull request of each change.");
  await user.click(back);
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toEqual({ path: "/runs/r-2b7e/tell", contentType: "application/json", body: { text: "Name the pull request of each change.", member: "writer" } });
  await waitFor(() => expect(area).toHaveValue(""));
  await waitFor(() => expect(approve).toBeEnabled());

  await user.type(area, "Post it after noon.");
  await user.click(approve);
  await waitFor(() => expect(posts).toHaveLength(3));
  expect(posts[2]).toEqual({ path: "/runs/r-2b7e/approve", contentType: "application/json", body: { member: "writer", note: "Post it after noon." } });
});

test("typing @re lists reviewer first, and ArrowDown then Enter picks it while the textarea keeps focus", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-3f9a");
  expect(chipsOf(box)).toEqual(["implementer"]);

  await user.type(area, "@re");
  const list = await screen.findByRole("listbox");
  expect(offered()[0]).toBe("@reviewer");
  expect(within(list).getAllByRole("option")[0]).toHaveTextContent("not started");
  expect(screen.getByText("Send to")).toBeInTheDocument();
  expect(screen.getByText("Each one you add gets the message.")).toBeInTheDocument();
  expect(area).toHaveFocus();

  await user.keyboard("{ArrowDown}");
  expect(active()).toBe("@reviewer");
  expect(area).toHaveFocus();
  await user.keyboard("{Enter}");

  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  expect(chipsOf(box)).toEqual(["implementer", "reviewer"]);
  // The pick removes the typed @re, and the placeholder names both chips.
  expect(area).toHaveValue("");
  expect(area).toHaveAttribute("placeholder", "Write to implementer and reviewer");
  expect(area).toHaveFocus();
});

test("two names post one tell with members [a, b], picked with the arrows, which wrap", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-3f9a");

  // The list leaves out implementer, already a chip, and setup.
  await user.type(area, "@");
  await screen.findByRole("listbox");
  expect(offered()).toEqual(["@everyone", "@reviewer", "@verifier"]);
  expect(active()).toBe("@everyone");
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(active()).toBe("@verifier");
  await user.keyboard("{ArrowDown}");
  expect(active()).toBe("@everyone");
  await user.keyboard("{ArrowUp}");
  expect(active()).toBe("@verifier");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(chipsOf(box)).toEqual(["implementer", "verifier"]));
  expect(area).toHaveFocus();

  await user.type(area, "Check the dead state.");
  await user.click(within(box).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({
    path: "/runs/r-3f9a/tell",
    contentType: "application/json",
    body: { text: "Check the dead state.", members: ["implementer", "verifier"] },
  });
  // Only a send to everyone shows a toast.
  expect(screen.queryByText("Sent to everyone")).toBeNull();
});

test("the @ button opens the list, a click picks a member, and a chip's x removes it", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-3f9a");
  await user.click(within(box).getByRole("button", { name: "Add a member" }));
  const list = await screen.findByRole("listbox");
  await user.click(within(list).getByRole("option", { name: /@verifier/ }));
  await waitFor(() => expect(chipsOf(box)).toEqual(["implementer", "verifier"]));
  expect(area).toHaveFocus();

  await user.click(within(box).getByRole("button", { name: "Remove implementer" }));
  expect(chipsOf(box)).toEqual(["verifier"]);
  await user.click(within(box).getByRole("button", { name: "Remove verifier" }));
  expect(chipsOf(box)).toEqual([]);
  expect(area).toHaveAttribute("placeholder", "Type @ to pick who gets it");

  // With no chip, Send posts nothing and focuses the box.
  await user.type(area, "Anyone?");
  await user.click(within(box).getByRole("button", { name: "Send" }));
  expect(area).toHaveFocus();
  expect(posts).toEqual([]);
});

test("@everyone posts every member but setup, the overseer and done, and says so in a toast", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-ov");

  await user.type(area, "@");
  const list = await screen.findByRole("listbox");
  expect(offered()).toEqual(["@everyone", "@reviewer", "@verifier"]);
  expect(within(list).getAllByRole("option")[0]).toHaveTextContent("all 3 members");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(chipsOf(box)).toEqual(["everyone"]));
  expect(area).toHaveAttribute("placeholder", "Write to everyone");

  await user.type(area, "Pause after this turn.");
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({
    path: "/runs/r-ov/tell",
    contentType: "application/json",
    body: { text: "Pause after this turn.", members: ["implementer", "reviewer", "verifier"] },
  });
  expect(await screen.findByText("Sent to everyone")).toBeInTheDocument();

  // A member picked after everyone replaces it.
  await user.type(area, "@re");
  await screen.findByRole("listbox");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(chipsOf(box)).toEqual(["reviewer"]));
});

test("one chip posts a tell with member, and Cmd+Enter or Ctrl+Enter sends", async () => {
  const user = userEvent.setup();
  const { area } = await openBox("r-3f9a");
  await user.type(area, "Use the existing queue.");
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]?.body).toEqual({ text: "Use the existing queue.", member: "implementer" });
  await waitFor(() => expect(area).toHaveValue(""));

  await user.type(area, "And keep the backoff.");
  await user.keyboard("{Control>}{Enter}{/Control}");
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]?.body).toEqual({ text: "And keep the backoff.", member: "implementer" });
});

test("Escape closes the @ list first, and keeps the chips, the text and the focus", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-3f9a");
  await user.type(area, "Look at @re");
  await screen.findByRole("listbox");

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  expect(chipsOf(box)).toEqual(["implementer"]);
  expect(area).toHaveValue("Look at @re");
  expect(area).toHaveFocus();
  // The page heard no Escape: the run page stays as it was.
  expect(router.state.location.pathname).toBe("/runs/r-3f9a");
});

test("a session's box has no @ list and no removable chip, and hints that Cmd+Enter sends", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-8c1d");
  expect(chipsOf(box)).toEqual(["agent"]);
  expect(within(box).queryByRole("button", { name: "Add a member" })).toBeNull();
  expect(within(box).queryByRole("button", { name: "Remove agent" })).toBeNull();
  expect(box.querySelector(".c-foot .hint")).toHaveTextContent("⌘Enter sends.");
  await user.type(area, "@");
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("on a done run the box reads that it is closed", async () => {
  openAt("/runs/r-9d4c");
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  expect(await within(pane).findByText("The run is done, so the box is closed.")).toBeInTheDocument();
  expect(within(pane).queryByRole("textbox")).toBeNull();
});

test("a send from the box makes Home's list read again", async () => {
  const release = holdPolls();
  try {
    const user = userEvent.setup();
    const { area, box } = await openBox("r-3f9a");
    const before = await settledHomeReads();
    await user.type(area, "Check the dead state.");
    await user.click(within(box).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.path).toBe("/runs/r-3f9a/tell");
    await waitFor(() => expect(homeReads()).toBeGreaterThan(before));
  } finally {
    release();
  }
});

test("the open @ list is a listbox named Mention someone", async () => {
  const user = userEvent.setup();
  const { area } = await openBox("r-3f9a");
  await user.type(area, "@");
  expect(await screen.findByRole("listbox", { name: "Mention someone" })).toBeInTheDocument();
});

test("the @ list's popup, a dialog, has a name too", async () => {
  const user = userEvent.setup();
  const { area } = await openBox("r-3f9a");
  await user.type(area, "@");
  expect(await screen.findByRole("dialog", { name: "Mention someone" })).toBeInTheDocument();
});

test("Message on r-2b7e's writer after a Send back with no note drops the send back first placeholder", async () => {
  const user = userEvent.setup();
  const { area, box } = await openBox("r-2b7e", "Note for writer");
  await user.click(within(box).getByRole("button", { name: "Send back" }));
  expect(area).toHaveAttribute("placeholder", "Write what should change, then send it back.");

  const writer = await waitFor(() => {
    const node = document.querySelector('#canvas .node[data-member="writer"]');
    if (!(node instanceof HTMLElement)) throw new Error("no writer node");
    return node;
  });
  await user.click(writer);
  const card = await screen.findByRole("dialog");
  await user.click(within(card).getByRole("button", { name: "Message" }));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  const note = screen.getByRole("textbox", { name: "Note for writer" });
  expect(note).toHaveAttribute("placeholder", "What should change? Needed to send it back.");
  await waitFor(() => expect(note).toHaveFocus());
  expect(posts).toHaveLength(0);
});
