import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { isShortcut } from "../src/ui/keys.ts";
import { homeWith, openAt, runRow } from "./helpers/app.tsx";
import { platformOf, windowOf } from "./helpers/window.ts";

// Cmd+K and Cmd+B never take keys that belong to an input method while it composes a character.
// The run view's box has no @ list, so the tests of the old box's list went with the old page.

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
