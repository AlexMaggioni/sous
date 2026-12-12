/// <reference types="node" />
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";
import "../src/styles/tokens.css";

// check-tokens strips comments from a line, but a "/*" or "//" inside a quoted string in a .ts or
// .tsx file starts no comment, so the colors after it on the line and on the lines below still count.
const checkTokens = join(import.meta.dirname, "..", "scripts", "check-tokens.mjs");

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function writeIn(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

test("check-tokens names a raw color after a /* or // inside a string in a .ts or .tsx file", () => {
  const root = mkdtempSync(join(tmpdir(), "view-tokens-"));
  temps.push(root);
  writeIn(root, "src/styles/tokens.css", ":root {\n  --bg: #fafaf8;\n}\n");
  writeIn(root, "src/ui/box.ts", 'export const headers = { accept: "*/*" };\nexport const box = { color: "#123456" };\n');
  writeIn(root, "src/ui/glob.ts", "export const glob = '/api/*';\nexport const glow = { color: '#abcdef' };\n");
  writeIn(root, "src/ui/link.tsx", 'export const link = `http://localhost`; export const ink = "#fedcba";\nexport const a = "x"; // #000\n');

  const result = spawnSync(process.execPath, [checkTokens, root], { encoding: "utf8" });

  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("src/ui/box.ts:2 has a raw color: #123456");
  expect(result.stderr).toContain("src/ui/glob.ts:2 has a raw color: #abcdef");
  expect(result.stderr).toContain("src/ui/link.tsx:1 has a raw color: #fedcba");
  expect(result.stderr).not.toContain("link.tsx:2");
});
