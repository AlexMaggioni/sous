import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi, type MockInstance } from "vitest";
import type { Join, JoinApps } from "../src/api/contract.ts";
import { JoinActions } from "../src/member/join.tsx";
import { renderInPage } from "./helpers/app.tsx";

// Copy command when the browser cannot copy: a page served over plain http to another host has no
// navigator.clipboard, and a browser may refuse a write. The toast then gives the command to type.

const APPS: JoinApps = { apps: [{ id: "terminal", name: "Terminal" }] };
const join: Join = { run: "r-7k2m", member: "reviewer", can: true, command: "sous join r-7k2m reviewer" };
const FAILED = "Could not copy. The command is sous join r-7k2m reviewer.";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** JoinActions of E's reviewer, with sous serve answering GET /api/join-apps with APPS. */
function joinActions(): void {
  vi.stubGlobal("fetch", (input: RequestInfo | URL) =>
    String(input) === "/api/join-apps"
      ? Promise.resolve(new Response(JSON.stringify(APPS), { status: 200, headers: { "content-type": "application/json" } }))
      : Promise.resolve(new Response(JSON.stringify({ error: "Missing" }), { status: 404, headers: { "content-type": "application/json" } })),
  );
  renderInPage(<JoinActions join={join} />);
}

/** Opens the Open with menu and clicks Copy command. */
async function copyCommand(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await screen.findByRole("button", { name: "Join in Terminal" });
  await user.click(screen.getByRole("button", { name: "Open with" }));
  const menu = await screen.findByRole("menu");
  await user.click(within(menu).getByText("Copy command"));
}

test("Copy command with a clipboard that refuses shows the command in a toast", async () => {
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new DOMException("Write permission denied.", "NotAllowedError"));
  joinActions();
  await copyCommand(user);
  expect(await screen.findByText(FAILED)).toBeInTheDocument();
  expect(screen.queryByText("Command copied")).toBeNull();
});

test("Copy command with no clipboard shows the command in a toast", async () => {
  const user = userEvent.setup();
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as unknown as Clipboard);
  joinActions();
  await copyCommand(user);
  expect(await screen.findByText(FAILED)).toBeInTheDocument();
});

/** Every call to focus() on the menu or one of its items had preventScroll true, and there was one. */
function focusedWithNoScroll(focus: MockInstance<HTMLElement["focus"]>, menu: HTMLElement): void {
  const calls = focus.mock.contexts.flatMap((context, index) => (context instanceof Node && menu.contains(context) ? [focus.mock.calls[index]] : []));
  expect(calls).not.toHaveLength(0);
  expect(calls.filter((call) => call?.[0]?.preventScroll !== true)).toEqual([]);
}

test("a click on Open with focuses the menu with no scroll", async () => {
  const user = userEvent.setup();
  joinActions();
  await screen.findByRole("button", { name: "Join in Terminal" });
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  await user.click(screen.getByRole("button", { name: "Open with" }));
  const menu = await screen.findByRole("menu");
  await vi.waitFor(() => expect(menu).toHaveFocus());
  focusedWithNoScroll(focus, menu);
});

test("Enter on Open with focuses the menu's first item with no scroll", async () => {
  const user = userEvent.setup();
  joinActions();
  await screen.findByRole("button", { name: "Join in Terminal" });
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  screen.getByRole("button", { name: "Open with" }).focus();
  await user.keyboard("{Enter}");
  const menu = await screen.findByRole("menu");
  const first = within(menu).getAllByRole("menuitem")[0];
  if (!first) throw new Error("the menu has no item");
  await vi.waitFor(() => expect(first).toHaveFocus());
  focusedWithNoScroll(focus, menu);
});
