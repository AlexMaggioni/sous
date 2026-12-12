import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { isShortcut } from "../src/ui/keys.ts";
import { homeWith, openAt, runRow } from "./helpers/app.tsx";
import { platformOf, windowOf } from "./helpers/window.ts";

// Cmd+K and Cmd+B work from a field, but never take keys that belong to something else: the box's
// open @ list keeps them, and so does an input method while it composes a character.

let undoPlatform = () => {};

afterEach(() => {
  undoPlatform();
  undoPlatform = () => {};
  vi.unstubAllGlobals();
  localStorage.clear();
});

const palette = () => screen.queryByRole("dialog", { name: "Search" });
const app = () => document.getElementById("app") as HTMLElement;

/** Dispatches a keydown of `key` with Cmd on `target`, composing or not, and says whether the page prevented its default. */
function cmd(target: Element, key: string, isComposing: boolean): boolean {
  const event = new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, metaKey: true, isComposing, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

test("with the box's @ list open, Cmd+K and Cmd+B do nothing and the list stays open", async () => {
  windowOf(1440);
  undoPlatform = platformOf("MacIntel");
  const user = userEvent.setup();
  openAt("/runs/r-3f9a");
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  const area = await within(pane).findByLabelText("Message");
  await user.type(area, "hi @");
  expect(await screen.findByRole("listbox", { name: "Mention someone" })).toBeInTheDocument();

  // A keydown alone, as user-event would also type the letter into the textarea, which a browser
  // never does while Cmd is down.
  cmd(area, "k", false);
  cmd(area, "b", false);
  // An r after the shortcuts reaches the box, not a palette's field, once the page has handled them.
  await user.keyboard("r");
  await waitFor(() => expect(area).toHaveValue("hi @r"));
  expect(palette()).toBeNull();
  expect(app()).toHaveAttribute("data-side", "shown");
  expect(screen.getByRole("listbox", { name: "Mention someone" })).toBeInTheDocument();
  expect(area).toHaveFocus();

  // Escape closes the list, and then the shortcut opens the palette again.
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("listbox", { name: "Mention someone" })).toBeNull());
  await user.keyboard("{Meta>}k{/Meta}");
  expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
});

test("elsewhere, Ctrl+K and Ctrl+B with the @ list open prevent the browser's default but open and toggle nothing", async () => {
  windowOf(1440);
  undoPlatform = platformOf("Linux x86_64");
  const user = userEvent.setup();
  openAt("/runs/r-3f9a");
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  const area = await within(pane).findByLabelText("Message");
  await user.type(area, "hi @");
  expect(await screen.findByRole("listbox", { name: "Mention someone" })).toBeInTheDocument();

  for (const key of ["k", "b"]) {
    const event = new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, bubbles: true, cancelable: true });
    area.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }
  // An r after the shortcuts reaches the box, not a palette's field, once the page has handled them.
  await user.keyboard("r");
  await waitFor(() => expect(area).toHaveValue("hi @r"));
  expect(palette()).toBeNull();
  expect(app()).toHaveAttribute("data-side", "shown");
  expect(screen.getByRole("listbox", { name: "Mention someone" })).toBeInTheDocument();
  expect(area).toHaveFocus();
});

test("a keydown of Cmd+K or Cmd+B while an input method composes does nothing", async () => {
  windowOf(1440);
  undoPlatform = platformOf("MacIntel");
  openAt("/", homeWith([runRow("r-1", "Fix the invoice filter", "waiting")]));
  await within(await screen.findByRole("main")).findByRole("heading", { level: 1, name: "Home" });

  expect(cmd(document.body, "k", true)).toBe(false);
  expect(cmd(document.body, "b", true)).toBe(false);
  expect(palette()).toBeNull();
  expect(app()).toHaveAttribute("data-side", "shown");

  // The same keys, not composing, do their work.
  expect(cmd(document.body, "b", false)).toBe(true);
  await waitFor(() => expect(app()).toHaveAttribute("data-side", "hidden"));
});

test("isShortcut says no to a keydown that composes", () => {
  undoPlatform = platformOf("MacIntel");
  const composing = new KeyboardEvent("keydown", { key: "k", code: "KeyK", metaKey: true, isComposing: true });
  expect(isShortcut(composing, "k")).toBe(false);
  expect(isShortcut(new KeyboardEvent("keydown", { key: "k", code: "KeyK", metaKey: true }), "k")).toBe(true);
});
