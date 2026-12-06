import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { Markdown } from "../src/ui/markdown.tsx";

// A skill's body and an agent's instructions render as a document: their headings, lists, code,
// tables, blockquotes and rules are elements that the .doc styles set, with none of the chat look
// the thread's Markdown puts in style props. They keep the thread's safety: raw HTML stays text,
// a hidden character shows as its code, and an outside link opens in a new tab.

/** The Markdown of `text` as a document, in its .doc div. */
function doc(text: string): HTMLElement {
  const { container } = render(<Markdown variant="doc">{text}</Markdown>);
  const box = container.firstElementChild;
  if (!(box instanceof HTMLElement)) throw new Error(`no document in ${container.innerHTML}`);
  return box;
}

/** The text of each element `selector` under `box`, in order. */
const textsOf = (box: HTMLElement, selector: string) => [...box.querySelectorAll(selector)].map((found) => found.textContent);

/** A document with each kind of block, the blocks one blank line apart. */
const BODY = [
  "# Writing tests",
  "Write each test before the code.",
  "## Steps",
  "1. Read the ticket.",
  "2. Write the test.",
  "   - name it after the rule",
  "   - see it fail",
  "### Run",
  "```sh\npnpm --filter @sous-run/view test\n```",
  "#### Checks",
  "| Check | Command |\n| --- | --- |\n| Types | `pnpm typecheck` |",
  "> A test that passes at once checks nothing.",
  "---",
  "Done.",
].join("\n\n");

test("a document renders its headings, nested lists, code, table, blockquote and rule as elements", () => {
  const box = doc(BODY);
  expect(box).toHaveClass("doc");
  expect(textsOf(box, "h1")).toEqual(["Writing tests"]);
  expect(textsOf(box, "h2")).toEqual(["Steps"]);
  expect(textsOf(box, "h3")).toEqual(["Run"]);
  expect(textsOf(box, "h4")).toEqual(["Checks"]);
  expect(textsOf(box, ":scope > ol > li > p")).toEqual(["Read the ticket.", "Write the test."]);
  expect(textsOf(box, "ol > li > ul > li > p")).toEqual(["name it after the rule", "see it fail"]);
  expect(textsOf(box, "pre > code")).toEqual(["pnpm --filter @sous-run/view test\n"]);
  expect(textsOf(box, "th")).toEqual(["Check", "Command"]);
  expect(textsOf(box, "td")).toEqual(["Types", "pnpm typecheck"]);
  expect(textsOf(box, "td > code")).toEqual(["pnpm typecheck"]);
  expect(textsOf(box, "blockquote > p")).toEqual(["A test that passes at once checks nothing."]);
  expect(box.querySelectorAll(":scope > hr")).toHaveLength(1);
  expect(box.querySelector(":scope > p:last-child")?.textContent).toBe("Done.");
});

test("a document has none of the thread's look: no element carries a style of its own", () => {
  const box = doc(`${BODY}\n\n- [x] a task\n- [ ] another`);
  const styled = [...box.querySelectorAll("[style]")].map((element) => `${element.tagName.toLowerCase()}: ${element.getAttribute("style")}`);
  expect(styled).toEqual([]);
});

test("a code block and a table can take the focus, so a box that scrolls sideways is reachable by the keyboard", () => {
  const box = doc(BODY);
  expect(box.querySelector("pre")).toHaveAttribute("tabindex", "0");
  const table = box.querySelector("table");
  expect(table?.parentElement).not.toBe(box);
  expect(table?.parentElement).toHaveAttribute("tabindex", "0");
});

test("HTML in a document shows as text, a javascript: link gets no address, and an outside link opens in a new tab", () => {
  const box = doc('<script>alert("hi")</script> and <img src=x onerror=alert(1)>\n\n[click](javascript:alert(1)) or [docs](https://example.com/a?b=1&c=2) or [here](#top)');
  expect(box.querySelector("script, img, [onerror]")).toBeNull();
  expect(box.textContent).toContain('<script>alert("hi")</script>');
  expect(box.textContent).toContain("<img src=x onerror=alert(1)>");
  const links = [...box.querySelectorAll("a")];
  expect(links.map((link) => link.textContent)).toEqual(["click", "docs", "here"]);
  expect(links[0]!.getAttribute("href") ?? "").not.toMatch(/javascript:/i);
  expect(links[1]!.getAttribute("href")).toBe("https://example.com/a?b=1&c=2");
  expect(links[1]).toHaveAttribute("target", "_blank");
  expect(links[1]).toHaveAttribute("rel", "noreferrer");
  expect(links[2]).not.toHaveAttribute("target");
});

test("a hidden character in a document shows as its code, in text and in code", () => {
  const box = doc("Pay \u202eyrtne\u202c now.\n\n```\nrm \u200b-rf\n```");
  expect(box.querySelector("p")?.textContent).toBe("Pay \\u{202e}yrtne\\u{202c} now.");
  expect(box.querySelector("pre code")?.textContent).toBe("rm \\u{200b}-rf\n");
});

test("a hidden character written as a character reference still shows as its code", () => {
  // Markdown turns &#x202E; into the character itself after the source was made visible, so the
  // document must make the parsed text visible too.
  const box = doc("Pay &#x202E;x");
  expect(box.querySelector("p")?.textContent).toBe("Pay \\u{202e}x");
});

test("the thread's Markdown keeps its look: a heading at the text's size and a list with '- ' markers", () => {
  const { container } = render(<Markdown className="mt">{"## Summary\n- one"}</Markdown>);
  const box = container.querySelector(".mt") as HTMLElement;
  expect(box).not.toHaveClass("doc");
  expect((box.querySelector("h2") as HTMLElement).style.fontSize).toBe("1em");
  expect((box.querySelector("ul") as HTMLElement).style.listStyleType).toBe('"- "');
});
