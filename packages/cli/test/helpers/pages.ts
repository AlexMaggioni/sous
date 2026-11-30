// Capstone 2's check of its pages, live and on the stand-ins, and capstone 6's after a resume. The
// workflow's three members, home, about and contact, each write pages/<name>.html with the
// fixture's /make-page skill, and contact's /restyle gives every page the room's color. It also
// holds the rules by which the stand-ins play the members, which capstones 2 and 6 share.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE_WORDS } from "./calculator.js";
import type { FakeRule } from "./fake-world.js";
import { says } from "./room-calls.js";

/** The members of capstone 2, each named for the page it makes. */
export const PAGES = ["home", "about", "contact"] as const;
export type Page = (typeof PAGES)[number];

/** The color each stand-in gives its own page, and the one the room decides: about's. */
export const OWN: Record<Page, string> = { home: "#cc3333", about: "#3366cc", contact: "#33cc66" };
export const DECIDED = OWN.about;

/** A page as the make-page skill asks for it: the code word on the line after the doctype. */
const page = (name: Page) =>
  `<!doctype html>\n<!-- ${CODE_WORDS["make-page"]} -->\n<html>\n<head><title>${name}</title><style>body { background-color: ${OWN[name]}; }</style></head>\n<body><h1>${name}</h1></body>\n</html>\n`;

/**
 * The restyle's edit, as a shell command in the project folder: in every page, the body's
 * background becomes the decided color, and the skill's comment goes after the doctype.
 */
const RESTYLE = `node -e 'const fs = require("fs"); for (const f of fs.readdirSync("pages")) { const p = "pages/" + f; fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/background-color: #[0-9a-f]{6}/g, "background-color: ${DECIDED}").replace("<!doctype html>\\n", "<!doctype html>\\n<!-- ${CODE_WORDS.restyle} -->\\n")) }'`;

/** A rule for the turns of the member `label`. */
export const of = (label: Page, rule: FakeRule): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });
/** A command as each program gets it: Claude Code reads `/name`, Codex the skill's `$name`. */
const command = (text: string) => `(^|\\n)[/$]${text}$`;

/**
 * The stand-ins' rules for capstone 2's members. Each make-page turn writes its page and tells all
 * its color. In round 1 home proposes about's color and keeps its decision null. In round 2 home
 * decides it, so the talk runs two rounds, and about and contact say that the color is fine with
 * them in each round. Only a restyle typed with that color changes the pages: its turn runs a
 * script that sets the body's background in every page and keeps the rest.
 */
export const PAGES_RULES: FakeRule[] = [
  ...PAGES.map((name) => of(name, { match: command(`make-page ${name}`), files: { [`pages/${name}.html`]: page(name) }, ...says([["all", `My page ${name} has ${OWN[name]}.`]], true) })),
  of("contact", { match: command(`restyle ${DECIDED}`), run: RESTYLE, ...says([], true) }),
  of("home", { match: "^Round 1\\.", ...says([["all", `Let us take ${DECIDED} for every page.`]], false, { decision: null }) }),
  of("home", { match: "^Round 2\\.", ...says([], true, { decision: { color: DECIDED } }) }),
  of("home", says([], true, { decision: null })),
  ...PAGES.map((name) => of(name, says([["all", `${DECIDED} is fine with me.`]], true))),
];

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
