// The page's Markdown: what an agent writes shows as text, never as HTML the page runs, and its
// marks are read as a person reads them on GitHub.

import assert from "node:assert/strict";
import { test } from "node:test";
import { markdown, plain } from "../src/markdown.js";

test("HTML in what an agent writes shows as text, and only http and https addresses become links", () => {
  const html = markdown('<script>alert("hi")</script> and <img src=x onerror=alert(1)>\n\n[click](javascript:alert(1)) or [docs](https://example.com/a?b=1&c=2)');
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /&lt;script&gt;alert\(&quot;hi&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.match(html, /<a href="https:\/\/example\.com\/a\?b=1&amp;c=2"[^>]*>docs<\/a>/);
  assert.match(markdown("`<b>` stays code"), /<code>&lt;b&gt;<\/code> stays code/);
});

test("a single line break stays a line break, a blank line starts a paragraph, and a tight list has no paragraphs", () => {
  assert.equal(markdown("one\ntwo\n\nthree"), "<p>one<br>\ntwo</p>\n<p>three</p>");
  assert.match(markdown("- a\n- b"), /^<ul>\n<li>a<\/li>\n<li>b<\/li>\n<\/ul>$/);
  assert.match(markdown("```\n<x> **not bold**\n```"), /<pre><code>&lt;x&gt; \*\*not bold\*\*<\/code><\/pre>/);
});

test("plain takes the Markdown marks out of a text for a one-line summary", () => {
  assert.equal(plain("Draft: **Ten tips**, see [the doc](https://example.com) and run `make`.\n\n## Next\n> quoted"), "Draft: Ten tips, see the doc and run make.\n\nNext\nquoted");
  assert.equal(plain("2 * 3 * 4 stays"), "2 * 3 * 4 stays");
});
