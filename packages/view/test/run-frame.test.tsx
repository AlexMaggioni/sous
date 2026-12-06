import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { openAt, posts, refusePosts } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** The run head of the run page at `/runs/<id>`, once it shows the run's title as its h1. */
async function runHead(id: string): Promise<HTMLElement> {
  openAt(`/runs/${id}`);
  const title = await within(await screen.findByRole("main")).findByRole("heading", { level: 1, name: runs[id]?.title });
  const head = title.closest(".run-top");
  if (!(head instanceof HTMLElement)) throw new Error("the h1 sits in no .run-top");
  return head;
}

test("a running run's head shows Stop, and no Resume or Discard", async () => {
  const head = within(await runHead("r-3f9a"));
  expect(head.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  expect(head.queryByRole("button", { name: "Resume" })).toBeNull();
  expect(head.queryByRole("button", { name: "Discard" })).toBeNull();
  expect(router.state.matches.at(-1)?.routeId).toBe("/runs/$id");
});

test("a stopped run's head shows Resume and Discard, and no Stop", async () => {
  const head = within(await runHead("r-6e0b"));
  expect(head.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  expect(head.getByRole("button", { name: "Discard" })).toBeInTheDocument();
  expect(head.queryByRole("button", { name: "Stop" })).toBeNull();
});

test("Discard asks in an alert dialog: Cancel posts nothing, and Discard in it posts /runs/r-6e0b/discard", async () => {
  const user = userEvent.setup();
  const head = within(await runHead("r-6e0b"));

  await user.click(head.getByRole("button", { name: "Discard" }));
  const dialog = await screen.findByRole("alertdialog");
  // The dialog focuses its first control with no scroll, so the keyboard reaches Cancel at once.
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus());
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(posts).toEqual([]);

  await user.click(head.getByRole("button", { name: "Discard" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(posts.map((post) => post.path)).toEqual(["/runs/r-6e0b/discard"]));
  expect(posts[0]?.contentType).toMatch(/^application\/json/);
});

test("Stop posts /runs/r-3f9a/stop with a JSON body", async () => {
  const user = userEvent.setup();
  const head = within(await runHead("r-3f9a"));
  await user.click(head.getByRole("button", { name: "Stop" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/runs/r-3f9a/stop", contentType: "application/json", body: {} });
});

test("Resume posts /runs/r-6e0b/resume with a JSON body", async () => {
  const user = userEvent.setup();
  const head = within(await runHead("r-6e0b"));
  await user.click(head.getByRole("button", { name: "Resume" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/runs/r-6e0b/resume", contentType: "application/json", body: {} });
});

test("a refused POST shows sous serve's err as a toast", async () => {
  const user = userEvent.setup();
  const head = within(await runHead("r-3f9a"));
  refusePosts("r-3f9a is not running.");
  await user.click(head.getByRole("button", { name: "Stop" }));
  expect(await screen.findByText("r-3f9a is not running.")).toBeInTheDocument();
  expect(posts.map((post) => post.path)).toEqual(["/runs/r-3f9a/stop"]);
});

test("a session shows E's solo card with its member's line and last text, and no #canvas", async () => {
  await runHead("r-8c1d");
  const card = document.querySelector(".solo");
  if (!(card instanceof HTMLElement)) throw new Error("no .solo card");
  const solo = within(card);
  expect(solo.getByText("agent", { exact: false, selector: ".solo-n" })).toHaveTextContent("agent a plain Claude Code session");
  expect(solo.getByText("reading src/lib/date.test.ts")).toBeInTheDocument();
  expect(solo.getByText("Last text")).toBeInTheDocument();
  expect(solo.getByText("The test fails only after 23:00 UTC. formatDay uses the local time zone.")).toBeInTheDocument();
  expect(card.querySelector("svg.av")).not.toBeNull();
  expect(document.getElementById("canvas")).toBeNull();
  expect(document.querySelector(".canvas-hint")).toBeNull();
});

test("a team run shows #canvas with E's hint, and no solo card", async () => {
  await runHead("r-3f9a");
  expect(document.getElementById("canvas-wrap")).not.toBeNull();
  expect(document.getElementById("canvas")).not.toBeNull();
  expect(document.querySelector(".canvas-hint")).toHaveTextContent("Click a member or an arrow to read only its messages.");
  expect(document.querySelector(".solo")).toBeNull();
});

test("the branch's copy button writes the branch to the clipboard and shows the toast", async () => {
  const user = userEvent.setup();
  const head = within(await runHead("r-3f9a"));
  expect(head.getByText("sous/r-3f9a")).toBeInTheDocument();
  await user.click(head.getByRole("button", { name: "Copy the branch name" }));
  expect(await navigator.clipboard.readText()).toBe("sous/r-3f9a");
  expect(await screen.findByText("Branch name copied")).toBeInTheDocument();
});

test("folding the pane adds .pane-closed, opening it removes it, and the page never scrolls", async () => {
  const user = userEvent.setup();
  await runHead("r-3f9a");
  const view = document.getElementById("runview");
  expect(view).toHaveClass("runview");
  expect(view).not.toHaveClass("pane-closed");

  await user.click(screen.getByRole("button", { name: "Fold the thread" }));
  expect(view).toHaveClass("pane-closed");
  // The button that folded the pane hides with it, so focus moves to the rail's open button.
  expect(screen.getByRole("button", { name: "Open the thread" })).toHaveFocus();
  expect(document.documentElement.scrollTop).toBe(0);

  await user.click(screen.getByRole("button", { name: "Open the thread" }));
  expect(view).not.toHaveClass("pane-closed");
  expect(screen.getByRole("button", { name: "Fold the thread" })).toHaveFocus();
  expect(document.documentElement.scrollTop).toBe(0);
});

test("a run sous serve does not know shows its 404 text", async () => {
  openAt("/runs/r-0000");
  expect(await within(await screen.findByRole("main")).findByRole("heading", { level: 1, name: "No such run" })).toBeInTheDocument();
  expect(await screen.findByText("Nothing at /api/runs/r-0000.")).toBeInTheDocument();
});
