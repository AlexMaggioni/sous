// Capstone 2's check of its pages, live and on the stand-ins, and capstone 6's after a resume. The
// workflow's three members, home, about and contact, each write pages/<name>.html with the
// fixture's /make-page skill, and contact's /restyle gives every page the room's color.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE_WORDS } from "./calculator.js";

/** The members of capstone 2, each named for the page it makes. */
export const PAGES = ["home", "about", "contact"] as const;
export type Page = (typeof PAGES)[number];

/** The background colors set in a page's body rules, in lower case, in the order they come. */
export const bodyColors = (html: string): string[] =>
  [...html.matchAll(/body\s*\{([^}]*)\}/g)].flatMap((rule) => [...rule[1]!.matchAll(/background-color\s*:\s*(#[0-9a-fA-F]{6})\b/g)].map((color) => color[1]!.toLowerCase()));

/**
 * Capstone 2's check of the project's folder pages after the run: it holds one page per member and
 * no other file; each page holds the code word of /make-page, FIG-63, and of /restyle, LIME-29,
 * which shows that the restyle reached it; and each body rule's background is `color`, the room's
 * decision, a six-digit hex code. It gives each page's text, for a test to print.
 */
export function checkPages(project: string, color: unknown): Record<Page, string> {
  assert.match(String(color), /^#[0-9a-f]{6}$/, "the decision's color is a six-digit hex code in lower case");
  const folder = join(project, "pages");
  assert.ok(existsSync(folder), `the project has the folder pages: ${project}`);
  assert.deepEqual(readdirSync(folder).sort(), PAGES.map((name) => `${name}.html`).sort(), "pages holds one page per member");
  const texts = Object.fromEntries(PAGES.map((name) => [name, readFileSync(join(folder, `${name}.html`), "utf8")])) as Record<Page, string>;
  for (const name of PAGES) {
    const html = texts[name];
    assert.ok(html.includes(CODE_WORDS["make-page"]), `${name}.html holds ${CODE_WORDS["make-page"]}:\n${html}`);
    assert.ok(html.includes(CODE_WORDS.restyle), `${name}.html holds ${CODE_WORDS.restyle}, so the restyle reached it:\n${html}`);
    const colors = bodyColors(html);
    assert.ok(colors.length > 0 && colors.every((one) => one === color), `${name}.html's body has the background ${String(color)}, and no other: ${JSON.stringify(colors)}\n${html}`);
  }
  return texts;
}
