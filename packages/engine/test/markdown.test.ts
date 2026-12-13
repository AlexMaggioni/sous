// Markdown for a one-line summary: plain takes the marks out, as a person reads them on GitHub.

import assert from "node:assert/strict";
import { test } from "node:test";
import { plain } from "../src/markdown.js";

test("plain takes the Markdown marks out of a text for a one-line summary", () => {
  assert.equal(plain("Draft: **Ten tips**, see [the doc](https://example.com) and run `make`.\n\n## Next\n> quoted"), "Draft: Ten tips, see the doc and run make.\n\nNext\nquoted");
  assert.equal(plain("2 * 3 * 4 stays"), "2 * 3 * 4 stays");
});
