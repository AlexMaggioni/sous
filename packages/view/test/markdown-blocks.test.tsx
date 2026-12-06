import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { Markdown } from "../src/ui/markdown.tsx";

// A message's Markdown blocks and lists sit as E's pre-wrap text. A block sits one empty line (1lh)
// under the block before it only when the source has a blank line between them, in the root, in a
// blockquote, in a list item and between the items of a list. A top-level list starts at the
// paragraph's left edge with its markers inside, a ul's marker is "- ", a nested list indents 2ch
// under its item, and a task list item shows its checkbox and no marker.

/** The Markdown of `text`, rendered in E's .mt. */
function shown(text: string): HTMLElement {
  const { container } = render(<Markdown className="mt">{text}</Markdown>);
  return container.querySelector(".mt") as HTMLElement;
}

/** The element `selector` under `box`. */
function one(box: HTMLElement, selector: string): HTMLElement {
  const found = box.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} in ${box.innerHTML}`);
  return found;
}

/** Each element `selector` under `box`. */
function each(box: HTMLElement, selector: string): HTMLElement[] {
  return [...box.querySelectorAll(selector)].filter((found): found is HTMLElement => found instanceof HTMLElement);
}

/** Fails unless `element` adds no space above it. */
function touches(element: HTMLElement, what: string): void {
  expect(parseFloat(element.style.marginTop || "0"), `${what}: margin-top is "${element.style.marginTop}"`).toBe(0);
}

/** Fails unless `element` sits one empty line under the block before it. */
function oneLineUnder(element: HTMLElement, what: string): void {
  expect(element.style.marginTop, what).toBe("1lh");
}

test("blocks that touch in the source touch, as r-7k2m's reviewer message and E's '## Summary' and 'Done:' do", () => {
  const review = shown(
    "Two changes, most important first:\n1. src/pages/invoices.tsx builds the CSV in the component.\n2. Quotes in customer names are not escaped.",
  );
  touches(one(review, "p"), "The first paragraph");
  touches(one(review, "ol"), "The list right under 'first:'");

  const summary = shown("## Summary\nAll 212 tests pass.");
  touches(one(summary, "p"), "The paragraph right under the heading");

  const done = shown("Done:\n- fixed the parser\n- added tests");
  touches(one(done, "ul"), "The list right under 'Done:'");
});

test("a blank line in the source still makes one empty line, and the first block sits at the top", () => {
  const box = shown("First.\n\nSecond.\n\n\n\nThird.\n- a\n\nAfter.");
  const [first, second, third, after] = each(box, ":scope > p");
  touches(first!, "The first paragraph");
  oneLineUnder(second!, "A paragraph after a blank line");
  oneLineUnder(third!, "A paragraph after several blank lines");
  touches(one(box, ":scope > ul"), "A list right under its paragraph");
  oneLineUnder(after!, "A paragraph after a list and a blank line");
});

test("the rule holds in a blockquote", () => {
  const box = shown("> Quoted:\n> - one\n>\n> After the gap.");
  const quote = one(box, "blockquote");
  touches(one(quote, ":scope > ul"), "A list right under its paragraph in a blockquote");
  oneLineUnder(each(quote, ":scope > p")[1]!, "A paragraph after a blank line in a blockquote");
});

test("the rule holds in a list item", () => {
  const box = shown("- Item.\n\n  Its second paragraph.\n  - nested right under it\n- Next.");
  const item = each(box, ":scope > ul > li")[0]!;
  const [first, second] = each(item, ":scope > p");
  touches(first!, "The item's first paragraph");
  oneLineUnder(second!, "A paragraph after a blank line in a list item");
  touches(one(item, ":scope > ul"), "A nested list right under its paragraph");
});

test("a loose list's item after a blank line takes one line, and a tight list's items touch", () => {
  const loose = each(shown("- one\n\n- two\n\n- three"), "li");
  touches(loose[0]!, "A loose list's first item");
  oneLineUnder(loose[1]!, "A loose list's second item");
  oneLineUnder(loose[2]!, "A loose list's third item");

  for (const [i, item] of each(shown("- one\n- two\n- three"), "li").entries()) touches(item, `A tight list's item ${i + 1}`);
});

test("a top-level list has no left padding, its markers sit inside, and a ul's marker is '- '", () => {
  const box = shown("Done:\n- fixed the parser\n\nNext:\n1. ship it");
  const ul = one(box, "ul");
  const ol = one(box, "ol");
  for (const [what, list] of [["The ul", ul] as const, ["The ol", ol] as const]) {
    expect(parseFloat(list.style.paddingLeft || "-1"), `${what}'s left padding`).toBe(0);
    expect(list.style.listStylePosition, `${what}'s markers`).toBe("inside");
  }
  expect(ul.style.listStyleType, "The ul's marker").toBe('"- "');
  expect(ol.style.listStyleType === "" || ol.style.listStyleType === "decimal", `The ol's marker is "${ol.style.listStyleType}"`).toBe(true);
});

test("a nested list indents 2ch under its item, in a ul and in an ol", () => {
  const box = shown("- outer\n  - inner\n\n1. first\n   1. under it");
  const nestedUl = one(box, "ul > li > ul");
  const nestedOl = one(box, "ol > li > ol");
  for (const [what, list] of [["The nested ul", nestedUl] as const, ["The nested ol", nestedOl] as const]) {
    expect(list.style.paddingLeft, `${what}'s left padding`).toBe("2ch");
    expect(list.style.listStylePosition, `${what}'s markers`).toBe("inside");
  }
  expect(nestedUl.style.listStyleType, "The nested ul's marker").toBe('"- "');
});

test("a task list item keeps its checkbox and shows no marker", () => {
  const box = shown("- [x] wrote the test\n- [ ] ship it");
  const items = each(box, "li");
  expect(items).toHaveLength(2);
  for (const item of items) {
    expect(item.querySelector('input[type="checkbox"]'), "The task's checkbox").not.toBeNull();
    expect(item.style.listStyleType, "The task's marker").toBe("none");
  }
});
