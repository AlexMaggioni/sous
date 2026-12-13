import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { readSideHidden } from "../src/shell/prefs.ts";
import { homeWith, openAt, runRow } from "./helpers/app.tsx";
import { platformOf, windowOf } from "./helpers/window.ts";

// The sidebar hides and shows above 760 wide: a button in its top row hides it, a button at the
// main area's top left shows it, and Cmd+B on a Mac or Ctrl+B elsewhere toggles it. This browser
// keeps the choice. On a phone the sidebar stays a drawer and the shortcut does nothing.

let undoPlatform = () => {};

afterEach(() => {
  undoPlatform();
  undoPlatform = () => {};
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const home = homeWith([runRow("r-7k2m", "Fix the invoice filter", "waiting"), runRow("r-4j9p", "Release notes for 0.9", "running")]);

const heading = async (name: string) => within(await screen.findByRole("main")).findByRole("heading", { level: 1, name });
const side = () => document.getElementById("side") as HTMLElement;
const app = () => document.getElementById("app") as HTMLElement;
const hideButton = () => screen.getByRole("button", { name: "Hide the sidebar" });
const showButton = () => screen.getByRole("button", { name: "Show the sidebar" });

/** Whether the sidebar is hidden: .app says so, the sidebar is inert, and the show button is there. */
function expectHidden(hidden: boolean): void {
  expect(app()).toHaveAttribute("data-side", hidden ? "hidden" : "shown");
  if (hidden) {
    expect(side()).toHaveAttribute("inert");
    expect(showButton()).toBeInTheDocument();
  } else {
    expect(side()).not.toHaveAttribute("inert");
    expect(screen.queryByRole("button", { name: "Show the sidebar" })).toBeNull();
  }
}

/** Presses the key `key` with the modifiers on `target`, and says whether the page prevented its default. */
function press(target: Element, key: string, mods: { metaKey?: boolean; ctrlKey?: boolean }): boolean {
  return !fireEvent.keyDown(target, { key, ...mods });
}

test("the hide button hides the sidebar, and the show button brings it back, each taking the focus", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/", home);
  await heading("Home");
  expectHidden(false);
  expect(within(side()).getByRole("button", { name: "Hide the sidebar" })).toBe(hideButton());

  await user.click(hideButton());
  expectHidden(true);
  expect(showButton()).toHaveFocus();
  expect(within(screen.getByRole("main")).getByRole("button", { name: "Show the sidebar" })).toBe(showButton());
  await user.click(showButton());
  expectHidden(false);
  expect(hideButton()).toHaveFocus();
});

test("the hide button's title shows the shortcut of the platform", async () => {
  windowOf(1440);
  undoPlatform = platformOf("MacIntel");
  openAt("/", home);
  await heading("Home");
  expect(hideButton()).toHaveAttribute("title", "Hide the sidebar (⌘B)");
  cleanup();
  undoPlatform();

  undoPlatform = platformOf("Linux x86_64");
  openAt("/", home);
  await heading("Home");
  expect(hideButton()).toHaveAttribute("title", "Hide the sidebar (Ctrl+B)");
});

test("on a Mac Cmd+B toggles the sidebar from anywhere and prevents the default, and Ctrl+B does not", async () => {
  windowOf(1440);
  undoPlatform = platformOf("MacIntel");
  openAt("/start?size=session", home);
  await heading("Start a run");
  const field = await screen.findByPlaceholderText("Fix the failing date test.");

  expect(press(document.body, "b", { ctrlKey: true })).toBe(false);
  expectHidden(false);

  expect(press(document.body, "b", { metaKey: true })).toBe(true);
  expectHidden(true);
  expect(press(field, "b", { metaKey: true })).toBe(true);
  expectHidden(false);
});

test("elsewhere Ctrl+B toggles the sidebar, and Cmd+B does not", async () => {
  windowOf(1440);
  undoPlatform = platformOf("Win32");
  openAt("/", home);
  await heading("Home");

  expect(press(document.body, "b", { metaKey: true })).toBe(false);
  expectHidden(false);
  expect(press(document.body, "b", { ctrlKey: true })).toBe(true);
  expectHidden(true);
  expect(press(showButton(), "B", { ctrlKey: true })).toBe(true);
  expectHidden(false);
});

test("hiding by the shortcut while the focus is in the sidebar moves the focus to the show button", async () => {
  windowOf(1440);
  undoPlatform = platformOf("Linux x86_64");
  openAt("/", home);
  await heading("Home");
  const start = within(side()).getByRole("link", { name: "Start a run" });
  start.focus();
  press(start, "b", { ctrlKey: true });
  expectHidden(true);
  expect(showButton()).toHaveFocus();
});

test("the browser keeps the choice through a remount", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/", home);
  await heading("Home");
  await user.click(hideButton());
  expectHidden(true);
  expect(readSideHidden()).toBe(true);

  cleanup();
  openAt("/start", home);
  await heading("Start a run");
  expectHidden(true);
  await user.click(showButton());
  expect(readSideHidden()).toBe(false);

  cleanup();
  openAt("/", home);
  await heading("Home");
  expectHidden(false);
});

test("a browser whose storage throws shows the sidebar, and hiding still works for the visit", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/", home);
  await heading("Home");
  await user.click(hideButton());
  cleanup();

  const refuse = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
  openAt("/", home);
  await heading("Home");
  expectHidden(false);
  await user.click(hideButton());
  expectHidden(true);
});

test("at 375 wide the shortcut does nothing, and the drawer has no hide button even when the choice is kept", async () => {
  windowOf(1440);
  const user = userEvent.setup();
  openAt("/", home);
  await heading("Home");
  await user.click(hideButton());
  cleanup();

  windowOf(375);
  undoPlatform = platformOf("Linux x86_64");
  openAt("/", home);
  await heading("Home");
  expect(app()).not.toHaveAttribute("data-side", "hidden");
  expect(screen.queryByRole("button", { name: "Show the sidebar" })).toBeNull();
  expect(press(document.body, "b", { ctrlKey: true })).toBe(false);

  await user.click(screen.getByRole("button", { name: "Open the sidebar" }));
  const drawer = await screen.findByRole("dialog");
  expect(within(drawer).getByRole("link", { name: "Start a run" })).toBeInTheDocument();
  expect(within(drawer).queryByRole("button", { name: "Hide the sidebar" })).toBeNull();
});

test("the show button names its shortcut to assistive tech, as the hide button does", async () => {
  windowOf(1440);
  undoPlatform = platformOf("MacIntel");
  const user = userEvent.setup();
  openAt("/", home);
  await heading("Home");
  expect(hideButton()).toHaveAttribute("aria-keyshortcuts", "Meta+B");
  await user.click(hideButton());
  expect(showButton()).toHaveAttribute("aria-keyshortcuts", "Meta+B");
});

test("on a layout whose B key types another letter, Cmd+B goes by the key's place, and a Latin letter there goes by the letter", async () => {
  windowOf(1440);
  undoPlatform = platformOf("MacIntel");
  openAt("/", home);
  await heading("Home");

  // A Russian layout types и on the B key.
  expect(!fireEvent.keyDown(document.body, { key: "и", code: "KeyB", metaKey: true })).toBe(true);
  expectHidden(true);
  // Dvorak types x on the B key, so Cmd there is Cmd+X and leaves the sidebar alone.
  expect(!fireEvent.keyDown(document.body, { key: "x", code: "KeyB", metaKey: true })).toBe(false);
  expectHidden(true);
});
