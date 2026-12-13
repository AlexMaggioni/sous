import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { Markdown } from "../src/ui/markdown.tsx";

// What an agent writes shows as text, never as HTML the page runs, and a javascript: link goes
// nowhere. The old page's markdown() had the same test, and stage 7 removed it with that code.

/** The Markdown of `text`, rendered in E's .mt. */
function shown(text: string): HTMLElement {
  const { container } = render(<Markdown className="mt">{text}</Markdown>);
  return container.querySelector(".mt") as HTMLElement;
}

test("HTML in what an agent writes shows as text, and a javascript: link gets no address", () => {
  const box = shown('<script>alert("hi")</script> and <img src=x onerror=alert(1)>\n\n[click](javascript:alert(1)) or [docs](https://example.com/a?b=1&c=2)');
  expect(box.querySelector("script, img, [onerror]")).toBeNull();
  expect(box.textContent).toContain('<script>alert("hi")</script>');
  expect(box.textContent).toContain("<img src=x onerror=alert(1)>");
  const links = [...box.querySelectorAll("a")];
  expect(links.map((link) => link.textContent)).toEqual(["click", "docs"]);
  expect(links[0]!.getAttribute("href") ?? "").not.toMatch(/javascript:/i);
  expect(links[1]!.getAttribute("href")).toBe("https://example.com/a?b=1&c=2");
});

test("HTML in inline code stays code", () => {
  const box = shown("`<b>` stays code");
  expect(box.querySelector("b")).toBeNull();
  expect(box.querySelector("code")?.textContent).toBe("<b>");
});
