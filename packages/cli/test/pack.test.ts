// What `pnpm pack` puts in @sous-run/cli from outside its folder: scripts/pack.mjs copies the built
// page of packages/view into the package before the pack, and removes the copy after it. Each test
// runs the copy and the clean on temporary folders, so nothing here writes inside the repository.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { VERSION } from "../src/home.js";

/** The copy and the clean of scripts/pack.mjs. Each takes its folders, and has the prepack's own as defaults. */
interface Pack {
  copyPage(from?: string, to?: string): void;
  cleanPage(to?: string): void;
}

const CLI = join(import.meta.dirname, "..");
const SCRIPT: string = join(CLI, "scripts", "pack.mjs");

/** The script's copy and clean, loaded when a test needs them. */
const pack = async (): Promise<Pack> => (await import(SCRIPT)) as Pack;

/** A new empty folder outside the repository, removed after the test. */
function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "sous-pack-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A built page as Vite writes it: index.html, which loads one script and one style from assets/. */
function builtPage(dir: string): void {
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), '<!doctype html><script type="module" src="/assets/index-a1b2c3.js"></script><div id="root"></div>\n');
  writeFileSync(join(dir, "assets", "index-a1b2c3.js"), "console.log('the page');\n");
  writeFileSync(join(dir, "assets", "index-d4e5f6.css"), "body { margin: 0; }\n");
}

test("the copy puts the built page's index.html and assets/*.js in the target, in place of an older copy", async (t) => {
  const { copyPage } = await pack();
  const from = join(folder(t), "dist");
  builtPage(from);
  const to = join(folder(t), "view");
  mkdirSync(join(to, "assets"), { recursive: true });
  writeFileSync(join(to, "assets", "index-old.js"), "console.log('an older build');\n");

  copyPage(from, to);

  assert.equal(readFileSync(join(to, "index.html"), "utf8"), readFileSync(join(from, "index.html"), "utf8"));
  assert.deepEqual(readdirSync(join(to, "assets")).filter((name) => name.endsWith(".js")), ["index-a1b2c3.js"], "the target holds the new build's script and no older one");
  assert.equal(readFileSync(join(to, "assets", "index-a1b2c3.js"), "utf8"), "console.log('the page');\n");
  assert.ok(existsSync(join(from, "index.html")), "the copy leaves the build where it was");
});

test("the copy fails with a message naming the missing index.html, and copies nothing", async (t) => {
  const { copyPage } = await pack();
  const from = join(folder(t), "dist");
  builtPage(from);
  rmSync(join(from, "index.html"));
  const to = join(folder(t), "view");

  assert.throws(
    () => copyPage(from, to),
    (error: Error) => error.message.includes(join(from, "index.html")) && error.message.includes("Run pnpm build first."),
  );
  assert.equal(existsSync(to), false, "the target is not made");
});

test("the clean removes the target and all it holds, and a missing target is no error", async (t) => {
  const { cleanPage } = await pack();
  const to = join(folder(t), "view");
  builtPage(to);

  cleanPage(to);
  assert.equal(existsSync(to), false);
  cleanPage(to);
  assert.equal(existsSync(to), false);
});

test("the cli package lists the copied view folder among the files it publishes", () => {
  const manifest = JSON.parse(readFileSync(join(CLI, "package.json"), "utf8")) as { version: string; files: string[] };
  assert.equal(manifest.version, VERSION, "this is the package the cli reports");
  assert.ok(manifest.files.includes("view"), `files is ${JSON.stringify(manifest.files)}`);
});

test("the cli package publishes no page folder", () => {
  const manifest = JSON.parse(readFileSync(join(CLI, "package.json"), "utf8")) as { files: string[] };
  assert.ok(!manifest.files.includes("page"), `files is ${JSON.stringify(manifest.files)}`);
  assert.equal(existsSync(join(CLI, "page")), false, "the cli folder holds no page folder");
});
