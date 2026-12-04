// Reading the page of `sous2 serve` over HTTP as its script does, for the live stories 5 and 15.
// The same helpers as in test/page.test.ts, which runs those stories on the fake programs.

import assert from "node:assert/strict";

/** The page at `path`, as HTML. */
export async function page(url: string, path: string): Promise<string> {
  const response = await fetch(new URL(path, url));
  const text = await response.text();
  assert.equal(response.status, 200, `GET ${path} gave ${response.status}: ${text}`);
  return text;
}

/** Waits until the page at `path` passes `check`, reading it again as the page's script does, and gives it. */
export async function pageWhen(url: string, path: string, what: string, check: (html: string) => boolean, timeoutMs = 180_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  let html = "";
  while (Date.now() < end) {
    html = await page(url, path);
    if (check(html)) return html;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Waited ${timeoutMs} ms for ${what}. The page was:\n${html}`);
}

/** Posts JSON to the page's server, as a button or the box does, and gives the status and the answer. */
export async function post(url: string, path: string, body: Record<string, string> = {}): Promise<{ status: number; json: { code: number; out: string; err: string } }> {
  const response = await fetch(new URL(path, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, json: (await response.json()) as { code: number; out: string; err: string } };
}

/** The element whose id is `id`, as HTML from its start tag to its end tag, or undefined. */
export function element(html: string, id: string): string | undefined {
  const open = new RegExp(`<([a-z]+)\\b[^>]*\\bid="${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(html);
  if (!open) return undefined;
  const tag = open[1]!;
  const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  tags.lastIndex = open.index;
  let depth = 0;
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    depth += match[1] ? -1 : 1;
    if (depth === 0) return html.slice(open.index, match.index + match[0].length);
  }
  throw new Error(`The element ${id} has no end tag.`);
}

/**
 * The text a person reads in some HTML: no tags, the entities decoded, the white space collapsed.
 * A tag inside a line of text, such as strong or code, leaves no space, and any other tag ends a word.
 */
export function visible(html: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
  return html
    .replace(/<\/?(strong|em|code|a|span|time)\b[^>]*>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => entities[name]!)
    .replace(/\s+/g, " ")
    .trim();
}
