import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Home, StartRequest } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { openAt, posts } from "./helpers/app.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

// sous serve started in billing-api, a git project with a commit. notes is a project a run used, in
// no git repository, so Home marks it folderOnly: a run there works in the folder (DESIGN.md section 6).

const billing = { name: "billing-api", dir: "/work/billing-api" };
const notes = { name: "notes", dir: "/work/notes" };
const home: Home = { version: "0.9.0", here: billing, projects: [billing, { ...notes, folderOnly: true }], runs: [], userHome: "/home/me", schedules: [], service: false };
const gets = { "/api/agents": [], "/api/workflows": [] };
const NO_COMMIT = "The project has no git commit to branch from, so the run works in this folder.";

/** The main area of /start opened at `search`, once it shows its h1. */
async function start(search: string) {
  openAt(`/start${search}`, home, { gets });
  const main = await screen.findByRole("main");
  await within(main).findByRole("heading", { level: 1, name: "Start a run" });
  return within(main);
}

/** The place choice: whether each toggle shows pressed, and whether A new worktree can be picked. */
function places(main: ReturnType<typeof within>) {
  const group = main.getByRole("group", { name: "Where it works" });
  const toggle = (name: string) => within(group).getByRole("button", { name });
  return {
    worktree: toggle("A new worktree").getAttribute("aria-pressed") === "true",
    folder: toggle("This folder").getAttribute("aria-pressed") === "true",
    canPickWorktree: !toggle("A new worktree").hasAttribute("disabled"),
  };
}

/** Picks `option` in the Base UI select named `name`. */
async function pick(user: UserEvent, main: ReturnType<typeof within>, name: string, option: string) {
  await user.click(main.getByRole("combobox", { name }));
  await user.click(await screen.findByRole("option", { name: option }));
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

test("a project with no commit shows This folder, says why, and Start posts place folder", async () => {
  const user = userEvent.setup();
  const main = await start(`?size=session&project=${encodeURIComponent(notes.dir)}`);
  expect(places(main)).toEqual({ worktree: false, folder: true, canPickWorktree: false });
  expect(main.getByText(NO_COMMIT)).toBeTruthy();
  await user.type(main.getByRole("textbox", { name: "Prompt" }), "Tidy the notes.");
  await user.click(main.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]?.body as StartRequest).toEqual({ project: notes.dir, place: "folder", size: "session", prompt: "Tidy the notes." });
});

test("switching between a project with a commit and one with none changes the place the form shows", async () => {
  const user = userEvent.setup();
  const main = await start("?size=session");
  expect(places(main)).toEqual({ worktree: true, folder: false, canPickWorktree: true });

  await pick(user, main, "Project", "notes");
  expect(router.state.location.search).toMatchObject({ project: notes.dir });
  expect(places(main)).toEqual({ worktree: false, folder: true, canPickWorktree: false });

  await pick(user, main, "Project", "billing-api");
  expect(places(main)).toEqual({ worktree: true, folder: false, canPickWorktree: true });
  expect(main.queryByText(NO_COMMIT)).toBeNull();
});
