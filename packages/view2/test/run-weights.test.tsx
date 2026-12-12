/// <reference types="node" />
import { screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Markdown } from "../src/ui/markdown.tsx";
import { openAt, renderInPage } from "./helpers/app.tsx";

// The page's fonts load at weights 400 and 500 only, so no text asks for another weight: a bold
// word of a thread row, and a heading, bold word or table head of Markdown in a message, show at
// 500 (decision 86). vitest gives a CSS import no text, so the tests put style.css in the page.

const styleCss = readFileSync(join(import.meta.dirname, "..", "src", "styles", "style.css"), "utf8");

let sheet: HTMLStyleElement;
beforeEach(() => {
  sheet = document.createElement("style");
  sheet.textContent = styleCss;
  document.head.append(sheet);
});

afterEach(() => {
  sheet.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const weightOf = (element: Element) => getComputedStyle(element).fontWeight;

test("a heading, a bold word and a table head of Markdown in a message show at weight 500", () => {
  renderInPage(<Markdown>{"## Done\n\nThe export writes **CSV** and __TSV__.\n\n| Kind | Rows |\n| --- | --- |\n| CSV | 3 |"}</Markdown>);
  const parts = [...document.querySelectorAll("h2, strong, b, th")];
  expect(parts.map((part) => part.tagName.toLowerCase())).toEqual(["h2", "strong", "strong", "th", "th"]);
  expect(parts.map(weightOf)).toEqual(["500", "500", "500", "500", "500"]);
});

test("the bold words of the thread's rows show at weight 500: where a handoff went, and a helper's name", async () => {
  openAt("/runs/r-n3st");
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  await waitFor(() => expect(pane.querySelector('.msgs [data-kind="helper"]')).not.toBeNull());
  const bold = [...pane.querySelectorAll(".msgs b, .msgs strong, .msgs h1, .msgs h2, .msgs h3, .msgs h4, .msgs th")];
  expect(pane.querySelector('.msgs [data-kind="handoff"] .to-l b')).not.toBeNull();
  expect(pane.querySelector('.msgs [data-kind="helper"] b')).not.toBeNull();
  expect(bold.filter((element) => weightOf(element) !== "500").map((element) => element.outerHTML)).toEqual([]);
});
