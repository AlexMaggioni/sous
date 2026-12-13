// What `pnpm pack` puts in @sous-run/cli2 from outside its folder: scripts/pack.mjs copies the built
// page of packages/view2 into the package's view folder before the pack, and removes the copy after
// it, so an installed sous2 serves the page from its own package (design 9.1). The tests of the copy
// and the clean run on temporary folders, so they write nothing inside the repository.
//
// The last test packs for real and needs the npm registry, so it runs only with SOUS_PACK=1, after
// `pnpm build`. It packs sdk, harnesses, engine and cli2 with `pnpm pack` into a temporary folder,
// as slice 3's gate 8 does, installs the tarballs there with `npm install`, starts the installed
// sous2 serve on a free port with a SOUS_HOME of its own, gets the page, and checks that the
// installed sous2 init writes .sous/scripts/tests.sh with its execute bit. The pack writes the
// page into packages/cli2/view while it runs, and the test checks that the postpack removed it.
// Run it alone, since another test of this package that starts a server would serve that copy:
//
//   cd packages/cli2 && SOUS_PACK=1 node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/pack.test.ts
//
// When the test runner was given other test files too, or a glob, or `ps` cannot read what it was
// given, the test fails before it packs, and its message says to run it alone and why.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { VERSION } from "../src/home.js";

/** The copy and the clean of scripts/pack.mjs. Each takes its folders, and has the prepack's own as defaults. */
interface Pack {
  copyPage(from?: string, to?: string): void;
  cleanPage(to?: string): void;
}

const CLI2 = join(import.meta.dirname, "..");
const PACKAGES = join(CLI2, "..");
const SCRIPT: string = join(CLI2, "scripts", "pack.mjs");

/** The script's copy and clean, loaded when a test needs them. */
const pack = async (): Promise<Pack> => (await import(SCRIPT)) as Pack;

/** A new empty folder outside the repository, removed after the test. */
function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "sous2-pack-"));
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

test("the cli2 package publishes the view folder, and its prepack and postpack run the copy and the clean", () => {
  const manifest = JSON.parse(readFileSync(join(CLI2, "package.json"), "utf8")) as { version: string; files: string[]; scripts: Record<string, string> };
  assert.equal(manifest.version, VERSION, "this is the package sous2 reports");
  assert.ok(manifest.files.includes("view"), `files is ${JSON.stringify(manifest.files)}`);
  assert.equal(manifest.scripts.prepack, "node scripts/pack.mjs");
  assert.equal(manifest.scripts.postpack, "node scripts/pack.mjs clean");
});

/** A free port of this machine. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

/** The variables of the test's own shell, without those of the test runner. */
function plainEnv(more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...more };
  for (const name of ["NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[name];
  return env;
}

const ON = process.env.SOUS_PACK === "1";

/** How to run the packing test, as the header gives it. */
const ALONE = "cd packages/cli2 && SOUS_PACK=1 node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/pack.test.ts";

/**
 * Why this file must not pack: the test runner that started it was given other test files too, or
 * a glob, or its command line could not be read. Undefined when the file runs alone. node --test
 * runs each file in a process of its own, whose parent is the runner, so `ps` shows the runner's
 * command line with the files. A file that no runner started names itself in its own arguments.
 */
function notAlone(): string | undefined {
  let command: string[];
  try {
    command = process.env.NODE_TEST_CONTEXT === undefined ? process.argv.slice(1) : execFileSync("ps", ["-ww", "-o", "command=", "-p", String(process.ppid)], { encoding: "utf8", stdio: "pipe" }).trim().split(/\s+/);
  } catch (error) {
    return `ps could not read the test runner's command line: ${(error as Error).message}`;
  }
  const files = command.filter((word) => word.includes("*") || /\.test\.[cm]?[jt]s$/.test(word));
  return files.length === 1 && /(^|\/)pack\.test\.ts$/.test(files[0]!) ? undefined : `The test runner was given ${files.join(" ") || "no test file"}.`;
}

test(
  "the packed sous2, installed with npm into an empty folder, serves the page with the token's meta tag, and its init writes a test script that can run",
  { skip: ON ? false : "set SOUS_PACK=1 to pack and install sous2, which needs the npm registry", timeout: 300_000 },
  async (t) => {
    const why = notAlone();
    if (why !== undefined) assert.fail(`Run this test alone, with this line: ${ALONE}. It writes the page into packages/cli2/view while it packs, and another test of this package that starts a server would serve that copy. ${why}`);

    const dir = folder(t);
    const packs = join(dir, "packs");
    mkdirSync(packs);
    for (const name of ["sdk", "harnesses", "engine", "cli2"]) execFileSync("pnpm", ["pack", "--pack-destination", packs], { cwd: join(PACKAGES, name), env: plainEnv(), stdio: "pipe" });
    assert.equal(existsSync(join(CLI2, "view")), false, "the postpack removed the copy of the page from packages/cli2");
    const tarballs = readdirSync(packs).map((name) => join(packs, name));
    assert.equal(tarballs.length, 4, readdirSync(packs).join(", "));

    const install = join(dir, "install");
    mkdirSync(install);
    execFileSync("npm", ["install", "--prefix", install, "--cache", join(dir, "npm-cache"), "--no-audit", "--no-fund", ...tarballs], { env: plainEnv(), stdio: "pipe" });
    const installed = join(install, "node_modules", "@sous-run");
    assert.deepEqual(readdirSync(installed).sort(), ["cli2", "engine", "harnesses", "sdk"]);
    assert.ok(existsSync(join(installed, "cli2", "view", "index.html")), "the installed cli2 holds the page");

    const home = join(dir, "home");
    mkdirSync(home);
    const port = await freePort();
    const server = spawn(join(install, "node_modules", ".bin", "sous2"), ["serve", "--port", String(port), "--no-open"], { cwd: dir, env: plainEnv({ SOUS_HOME: home }), stdio: "ignore" });
    const ended = new Promise((done) => server.once("exit", done));
    t.after(async () => {
      if (server.exitCode !== null || server.signalCode !== null) return;
      process.kill(server.pid!, "SIGTERM");
      await ended;
    });

    const serverFile = join(home, "server.json");
    const end = Date.now() + 30_000;
    while (!existsSync(serverFile) && Date.now() < end && server.exitCode === null) await new Promise((done) => setTimeout(done, 100));
    assert.ok(existsSync(serverFile), "the installed server wrote server.json");
    const { url, token } = JSON.parse(readFileSync(serverFile, "utf8")) as { url: string; token: string };
    assert.equal(url, `http://127.0.0.1:${port}`);

    const page = await fetch(`${url}/`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes(`<meta name="sous-token" content="${token}">`), html.slice(0, 400));

    // The installed sous2 init writes the test script with its execute bit, whatever mode the pack
    // gave the template (decision 126).
    const project = join(dir, "project");
    mkdirSync(project);
    const wrote = execFileSync(join(install, "node_modules", ".bin", "sous2"), ["init"], { cwd: project, env: plainEnv({ SOUS_HOME: home }), encoding: "utf8", stdio: "pipe" });
    assert.ok(wrote.includes("  .sous/scripts/tests.sh\n"), wrote);
    const template = (statSync(join(installed, "engine", "templates", "scripts", "tests.sh")).mode & 0o777).toString(8);
    const script = (statSync(join(project, ".sous", "scripts", "tests.sh")).mode & 0o777).toString(8);
    assert.equal(script, "755", `sous2 init wrote .sous/scripts/tests.sh with mode ${script}, from the installed template's mode ${template}`);
  },
);
