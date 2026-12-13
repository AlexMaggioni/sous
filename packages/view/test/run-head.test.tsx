import type { RunView } from "@sous-run/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { acts, calls, openAt, refusePosts } from "./helpers/app.tsx";
import { BLOCKED_REASON, runViews } from "./helpers/run-views.ts";

// The run's head (brief item 9): its status, with `blocked` and its reason, and Stop, Resume and
// Discard as the run's `can` allows them.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** Opens the run page of `id` and returns its head, once its title shows. */
async function headOf(id: string, views?: Record<string, RunView>): Promise<HTMLElement> {
  openAt(`/runs/${id}`, undefined, views ? { views } : {});
  const main = await screen.findByRole("main");
  const title = await within(main).findByRole("heading", { level: 1, name: (views ?? runViews)[id]!.title });
  return title.closest<HTMLElement>(".run-top")!;
}

/** The names of the head's act buttons, in order. */
const actsShown = (head: HTMLElement) => within(head.querySelector<HTMLElement>(".actions")!).queryAllByRole("button").map((button) => button.textContent);

const runReads = (id: string) => calls.filter((call) => call.method === "GET" && call.path === `/api/v1/runs/${id}`).length;

test("a running run shows Running, and only Stop", async () => {
  const head = await headOf("r-7k2m");
  const status = head.querySelector(".run-status")!;
  expect(status).toHaveAttribute("data-status", "running");
  expect(status.querySelector("b")).toHaveTextContent("Running");
  expect(status.querySelector(".reason")).toBeNull();
  expect(actsShown(head)).toEqual(["Stop"]);
  expect(head).toHaveTextContent("Branch sous/r-7k2m");
});

test("a blocked run shows Blocked with its reason, and Resume and Discard", async () => {
  const head = await headOf("r-6e0b");
  const status = head.querySelector(".run-status")!;
  expect(status).toHaveAttribute("data-status", "blocked");
  expect(status.querySelector("b")).toHaveTextContent("Blocked");
  expect(status.querySelector(".reason")).toHaveTextContent(BLOCKED_REASON);
  expect(actsShown(head)).toEqual(["Resume", "Discard"]);
});

test("a run that waits on a question shows Needs you, and Stop and Discard", async () => {
  const head = await headOf("r-3f9a");
  expect(head.querySelector(".run-status b")).toHaveTextContent("Needs you");
  expect(actsShown(head)).toEqual(["Stop", "Discard"]);
});

test("a failed run shows Failed with its reason, and Resume and Discard", async () => {
  const done = runViews["r-8c1d"]!;
  const failed = { ...done, id: "r-f41l", status: "failed" as const, reason: "The step build failed: its turn ended with no handoff.", can: { ...done.can, resume: true } };
  const head = await headOf("r-f41l", { ...runViews, "r-f41l": failed });
  expect(head.querySelector(".run-status b")).toHaveTextContent("Failed");
  expect(head.querySelector(".run-status .reason")).toHaveTextContent("The step build failed: its turn ended with no handoff.");
  expect(actsShown(head)).toEqual(["Resume", "Discard"]);
});

test("a done run shows Done with no reason, and only Discard", async () => {
  const done = runViews["r-8c1d"]!;
  const ended = await headOf("r-8c1d", { ...runViews, "r-8c1d": { ...done, reason: "second try" } });
  expect(ended.querySelector(".run-status b")).toHaveTextContent("Done");
  expect(ended.querySelector(".run-status .reason")).toBeNull();
  expect(actsShown(ended)).toEqual(["Discard"]);
});

test("Stop stops the run, and the page reads it again", async () => {
  const user = userEvent.setup();
  const head = await headOf("r-7k2m");
  const before = runReads("r-7k2m");
  await user.click(within(head).getByRole("button", { name: "Stop" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-7k2m/stop", body: {} })]));
  await waitFor(() => expect(runReads("r-7k2m")).toBeGreaterThan(before));
});

test("Resume resumes the run", async () => {
  const user = userEvent.setup();
  const head = await headOf("r-6e0b");
  await user.click(within(head).getByRole("button", { name: "Resume" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-6e0b/resume", body: {} })]));
});

test("an act the server refuses shows its sentence", async () => {
  const user = userEvent.setup();
  const head = await headOf("r-7k2m");
  refusePosts("The run r-7k2m already ended.");
  await user.click(within(head).getByRole("button", { name: "Stop" }));
  expect(await screen.findByText("The run r-7k2m already ended.")).toBeInTheDocument();
});

test("Discard asks first: Cancel keeps the run, and Discard deletes it and goes home", async () => {
  const user = userEvent.setup();
  const head = await headOf("r-8c1d");
  await user.click(within(head).getByRole("button", { name: "Discard" }));
  let dialog = await screen.findByRole("alertdialog", { name: "Discard this run?" });
  expect(dialog).toHaveTextContent("sous deletes the run, its worktrees and its branches.");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(acts()).toEqual([]);

  await user.click(within(head).getByRole("button", { name: "Discard" }));
  dialog = await screen.findByRole("alertdialog", { name: "Discard this run?" });
  await user.click(within(dialog).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "DELETE", path: "/api/v1/runs/r-8c1d", body: null })]));
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
});

test("Copy the branch name puts the branch on the clipboard and says so", async () => {
  const user = userEvent.setup();
  const head = await headOf("r-7k2m");
  await user.click(within(head).getByRole("button", { name: "Copy the branch name" }));
  expect(await navigator.clipboard.readText()).toBe("sous/r-7k2m");
  expect(await screen.findByText("Branch name copied")).toBeInTheDocument();
});

test("a run in a folder shows Works in with the folder, its home part as ~", async () => {
  const inFolder: RunView = { ...runViews["r-7k2m"]!, id: "r-9f0d", title: "Fix the invoice total", place: "folder", folder: "/home/me/code/web" };
  delete inFolder.branch;
  const head = await headOf("r-9f0d", { ...runViews, "r-9f0d": inFolder });
  expect(head).toHaveTextContent("Works in ~/code/web");
  expect(head).not.toHaveTextContent("Branch");
  expect(within(head).queryByRole("button", { name: "Copy the branch name" })).toBeNull();
});

test("a run with tags and attached files lists them in the meta line, with each file's about as its title", async () => {
  const tagged: RunView = {
    ...runViews["r-7k2m"]!,
    id: "r-t4g5",
    title: "Answer the Safari issue",
    tags: { team: "web", kind: "bug" },
    attached: [
      { name: "issue.md", about: "The issue from the tracker.", path: "/home/me/.sous/runs/r-t4g5/attached/issue.md" },
      { name: "log.txt", path: "/home/me/.sous/runs/r-t4g5/attached/log.txt" },
    ],
  };
  const head = await headOf("r-t4g5", { ...runViews, "r-t4g5": tagged });
  const meta = head.querySelector<HTMLElement>(".meta")!;
  const tags = within(meta).getByText("Tags", { exact: false }).closest("span")!;
  expect([...tags.querySelectorAll("b")].map((b) => b.textContent)).toEqual(["team: web", "kind: bug"]);
  const files = within(meta).getByText("Attached", { exact: false }).closest("span")!;
  expect([...files.querySelectorAll("b")].map((b) => [b.textContent, b.getAttribute("title")])).toEqual([
    ["issue.md", "The issue from the tracker."],
    ["log.txt", null],
  ]);
});

test("a run with no tags and no attached files shows neither", async () => {
  const plain = await headOf("r-8c1d");
  expect(plain.querySelector(".meta")).not.toHaveTextContent("Tags");
  expect(plain.querySelector(".meta")).not.toHaveTextContent("Attached");
});

test("a run with results shows each name with its value on the head, a URL as a link, and a result not saved yet as not yet", async () => {
  const resulted: RunView = {
    ...runViews["r-8c1d"]!,
    id: "r-r3s1",
    title: "Open the pull request",
    results: [
      { name: "pr_url", value: "https://github.com/o/r/pull/7" },
      { name: "summary", value: "All checks pass." },
      { name: "later" },
    ],
  };
  const head = await headOf("r-r3s1", { ...runViews, "r-r3s1": resulted });
  const meta = head.querySelector<HTMLElement>(".meta")!;
  const results = within(meta).getByText("Results", { exact: false }).closest("span")!;
  expect([...results.querySelectorAll(":scope > span")].map((one) => one.textContent)).toEqual(["pr_url: https://github.com/o/r/pull/7", ", summary: All checks pass.", ", later: not yet"]);
  const link = within(results).getByRole("link", { name: "https://github.com/o/r/pull/7" });
  expect(link).toHaveAttribute("href", "https://github.com/o/r/pull/7");
  expect(link).toHaveAttribute("target", "_blank");
  expect(within(results).queryAllByRole("link")).toHaveLength(1);
});

test("a run with no results shows none", async () => {
  const plain = await headOf("r-8c1d");
  expect(plain.querySelector(".meta")).not.toHaveTextContent("Results");
});

test("a result that is not a web address shows as text, never as a link, whatever its scheme", async () => {
  const values = ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "https://two words.example"];
  const resulted: RunView = {
    ...runViews["r-8c1d"]!,
    id: "r-r3s2",
    title: "Open the pull request",
    results: values.map((value, n) => ({ name: `r${n}`, value })),
  };
  const head = await headOf("r-r3s2", { ...runViews, "r-r3s2": resulted });
  const results = within(head.querySelector<HTMLElement>(".meta")!).getByText("Results", { exact: false }).closest("span")!;
  expect(within(results).queryAllByRole("link")).toHaveLength(0);
  expect(results.querySelectorAll("a")).toHaveLength(0);
  for (const value of values) expect(results).toHaveTextContent(value, { normalizeWhitespace: false });
});
