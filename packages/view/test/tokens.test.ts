/// <reference types="node" />
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";
import "../src/styles/tokens.css";
import "../src/styles/style.css";

// The page's colors live in src/styles/tokens.css, and src/styles/style.css is E's style.css on
// those tokens. Both load as main.tsx loads them, but vitest gives a CSS import no text, even with
// ?raw, so the tests read the files from disk.
const pkg = join(import.meta.dirname, "..");
const repo = join(pkg, "..", "..");
const checkTokens = join(pkg, "scripts", "check-tokens.mjs");
const tokensCss = readFileSync(join(pkg, "src", "styles", "tokens.css"), "utf8");
const styleCss = readFileSync(join(pkg, "src", "styles", "style.css"), "utf8");
const eStyleCss = readFileSync(join(repo, "docs", "features", "view", "mocks", "e-graph-chat", "style.css"), "utf8");

/** The tokens E's style.css adds to the shared ones, and the four that hold its raw colors. */
const NEW_TOKENS = [
  "--band", "--side-w", "--pane-w",
  "--av-sage", "--av-lavender", "--av-teal", "--av-rose", "--av-olive", "--av-sand", "--av-slate", "--av-stone",
  "--av-fg",
  "--shadow-raised", "--shadow-pop", "--shadow-menu", "--scrim",
];

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** The declarations of the first block that opens after each marker in turn. */
function blockAfter(css: string, ...markers: string[]): string {
  let at = 0;
  for (const marker of markers) {
    at = css.indexOf(marker, at);
    expect(at, `tokens.css has ${marker}`).toBeGreaterThanOrEqual(0);
    at += marker.length;
  }
  const open = css.indexOf("{", at);
  return css.slice(open + 1, css.indexOf("}", open));
}

/** The custom properties a block of declarations sets. */
function defined(block: string): Set<string> {
  return new Set([...block.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1] as string));
}

/** The selectors and at-rule heads of a stylesheet, with their spaces made single. */
function preludes(css: string): Set<string> {
  return new Set([...withoutComments(css).matchAll(/([^{};]+)\{/g)].map((m) => (m[1] as string).trim().replace(/\s+/g, " ")));
}

/** The first family a fontsource stylesheet declares. */
function declaredFamily(cssFile: string): string {
  const css = readFileSync(join(pkg, "node_modules", cssFile), "utf8");
  const m = /font-family:\s*'([^']+)'/.exec(css);
  expect(m, `${cssFile} declares a font-family`).not.toBeNull();
  return (m as RegExpExecArray)[1] as string;
}

/** The families a font token names, in order, without their quotes. */
function families(token: string): string[] {
  const m = new RegExp(`${token}\\s*:\\s*([^;]+);`).exec(tokensCss);
  expect(m, `tokens.css sets ${token}`).not.toBeNull();
  return ((m as RegExpExecArray)[1] as string).split(",").map((f) => f.trim().replace(/^["']|["']$/g, ""));
}

function runCheck(...args: string[]) {
  return spawnSync(process.execPath, [checkTokens, ...args], { encoding: "utf8" });
}

function writeIn(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

test("check-tokens exits non-zero and names the file and line of a raw #hex and rgba( in a .css file outside tokens.css", () => {
  const root = mkdtempSync(join(tmpdir(), "view-tokens-"));
  temps.push(root);
  writeIn(root, "src/styles/tokens.css", ":root {\n  --bg: #fafaf8;\n  --shade: rgba(0, 0, 0, 0.1);\n}\n");
  writeIn(root, "src/styles/extra.css", ".a { color: var(--bg); }\n.b { color: #abcdef; }\n.c { box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); }\n");

  const result = runCheck(root);

  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("src/styles/extra.css:2");
  expect(result.stderr).toContain("src/styles/extra.css:3");
  expect(result.stderr).not.toContain("extra.css:1");
  expect(result.stderr).not.toContain("tokens.css:");
});

test("check-tokens checks the rest of a line after a comment, and names its line", () => {
  const root = mkdtempSync(join(tmpdir(), "view-tokens-"));
  temps.push(root);
  writeIn(root, "src/styles/tokens.css", ":root {\n  --bg: #fafaf8;\n}\n");
  writeIn(root, "src/styles/extra.css", ".a { color: var(--bg); }\n/* note */ .a { color: #abcdef; }\n");
  writeIn(root, "src/ui/box.tsx", "// fine\nexport const box = { color: \"#123456\" }; // a note\n");

  const result = runCheck(root);

  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("src/styles/extra.css:2 has a raw color: #abcdef");
  expect(result.stderr).toContain("src/ui/box.tsx:2 has a raw color: #123456");
  expect(result.stderr).not.toContain("extra.css:1");
  expect(result.stderr).not.toContain("box.tsx:1");
});

test("check-tokens passes lines that are only comments, and every line of a comment over several lines", () => {
  const root = mkdtempSync(join(tmpdir(), "view-tokens-"));
  temps.push(root);
  writeIn(root, "src/styles/tokens.css", ":root {\n  --bg: #fafaf8;\n}\n");
  writeIn(
    root,
    "src/styles/extra.css",
    "/* #abcdef */\n.a { color: var(--bg); } /* not rgba(0, 0, 0, 0.1) */\n/*\n * #fff in a note\n   #123456 with no star\n */\n.b { color: var(--bg); }\n",
  );
  writeIn(root, "src/ui/box.tsx", "// #abcdef\n/** #fff */\nexport const box = { color: \"var(--bg)\" }; // not #000\n");

  const result = runCheck(root);

  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test("check-tokens exits 0 on the real src", () => {
  const result = runCheck();
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test("style.css keeps every selector of E's style.css but its :root blocks and the mock control", () => {
  const ours = preludes(styleCss);
  const missing = [...preludes(eStyleCss)].filter(
    (p) => !p.includes(".mockctl") && !p.startsWith(":root") && !p.startsWith("@media (prefers-color-scheme") && !ours.has(p),
  );
  expect(missing).toEqual([]);
  expect([...ours].filter((p) => p.includes("mockctl"))).toEqual([]);
});

test("every token style.css reads with var(--x) is defined in tokens.css, and it reads E's new ones", () => {
  const read = new Set([...styleCss.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1] as string));
  const all = defined(withoutComments(tokensCss));
  expect([...read].filter((name) => !all.has(name))).toEqual([]);
  for (const name of ["--band", "--side-w", "--pane-w", "--av-fg", "--shadow-raised", "--shadow-pop", "--shadow-menu", "--scrim"]) {
    expect(read, `style.css reads ${name}`).toContain(name);
  }
});

test("each new token appears in the light block, the prefers-color-scheme dark block and the [data-theme=dark] block", () => {
  const css = withoutComments(tokensCss);
  const blocks = {
    light: defined(blockAfter(css, ":root {")),
    system: defined(blockAfter(css, "@media (prefers-color-scheme: dark)", ':root:not([data-theme="light"])')),
    forced: defined(blockAfter(css, ':root[data-theme="dark"]')),
  };
  for (const [name, set] of Object.entries(blocks)) {
    expect(NEW_TOKENS.filter((token) => !set.has(token)), `missing from the ${name} block`).toEqual([]);
  }
});

test("the font tokens name first the faces the fontsource files declare, then the shared fallbacks", () => {
  expect(families("--serif")).toEqual([declaredFamily("@fontsource-variable/newsreader/opsz.css"), "Newsreader", "Georgia", "serif"]);
  expect(families("--sans")[0]).toBe(declaredFamily("@fontsource/ibm-plex-sans/latin-400.css"));
  expect(families("--mono")[0]).toBe(declaredFamily("@fontsource/ibm-plex-mono/latin-400.css"));
});

test("style.css hides the scrollbar where Base UI's ScrollArea and Select would add a style tag", () => {
  const css = withoutComments(styleCss).replace(/\s+/g, " ");
  expect(css).toMatch(/\.base-ui-disable-scrollbar \{[^}]*scrollbar-width: none;?[^}]*\}/);
  expect(css).toMatch(/\.base-ui-disable-scrollbar::-webkit-scrollbar \{[^}]*display: none;?[^}]*\}/);
});

test("no stylesheet loads a remote URL", () => {
  for (const css of [tokensCss, styleCss]) {
    expect(css).not.toMatch(/@import\s+(url\()?\s*["']?(https?:)?\/\//);
    expect(css).not.toContain("fonts.googleapis.com");
  }
});
