// Join in paradev (command.ts openIn). paradev's `worktrees open` needs the id of the project the
// worktree belongs to, so openIn finds the project whose folder is the main checkout of the
// member's folder in `paradev projects list`, or the folder itself outside git, and reads the
// workspace's id from the JSON `worktrees open --json` prints. Each test puts a fake paradev first
// on PATH. It answers the two lists and logs each call's arguments as a JSON line.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { openIn } from "../src/command.js";

/**
 * A main checkout with one commit, a worktree of it, a folder outside git, and a fake paradev
 * whose `projects list` prints `projects`, as JSON, or as it is when it is a string.
 */
function setup(t: { after(fn: () => void): void }, projects: (at: { main: string; plain: string }) => { id: string; path: string }[] | string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sous-join-paradev-")));
  const main = join(dir, "project");
  const worktree = join(dir, "worktree");
  const plain = join(dir, "plain");
  mkdirSync(main);
  mkdirSync(plain);
  const git = (...args: string[]) => execFileSync("git", ["-C", main, ...args], { stdio: "ignore" });
  git("init", "-q");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first");
  git("worktree", "add", "-q", "--detach", worktree);

  const bin = join(dir, "bin");
  mkdirSync(bin);
  const calls = join(dir, "calls.jsonl");
  const listed = projects({ main, plain });
  writeFileSync(join(dir, "projects.json"), typeof listed === "string" ? listed : JSON.stringify(listed));
  const fake = [
    "#!/usr/bin/env node",
    'const { appendFileSync, readFileSync } = require("node:fs");',
    "const args = process.argv.slice(2);",
    `appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");`,
    `if (args[0] === "projects") process.stdout.write(readFileSync(${JSON.stringify(join(dir, "projects.json"))}, "utf8"));`,
    'else if (args[0] === "worktrees") process.stdout.write(JSON.stringify({ workspace: { id: "ws-1" }, alreadyExists: false }) + "\\n");',
    'else if (args[0] === "terminals") process.stdout.write("term-1\\n");',
  ].join("\n");
  writeFileSync(join(bin, "paradev"), `${fake}\n`);
  chmodSync(join(bin, "paradev"), 0o755);

  const saved = { path: process.env.PATH, log: process.env.SOUS_JOIN_LOG };
  process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ""}`;
  delete process.env.SOUS_JOIN_LOG;
  t.after(() => {
    process.env.PATH = saved.path;
    if (saved.log === undefined) delete process.env.SOUS_JOIN_LOG;
    else process.env.SOUS_JOIN_LOG = saved.log;
    rmSync(dir, { recursive: true, force: true });
  });
  const called = (): string[][] =>
    readFileSync(calls, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string[]);
  return { main, worktree, plain, called };
}

test("Join in paradev opens the worktree in the project paradev has for its main checkout, then a terminal on the line", async (t) => {
  const { worktree, called } = setup(t, ({ main }) => [
    { id: "other", path: "/nowhere/else" },
    { id: "p-1", path: main },
  ]);
  await openIn("paradev", worktree, "sous join r-1 writer");
  assert.deepEqual(called(), [
    ["projects", "list", "--local", "--json"],
    ["worktrees", "open", "--project", "p-1", "--path", worktree, "--json"],
    ["terminals", "create", "--workspace", "ws-1", "--local", "--command", "sous join r-1 writer", "--cwd", worktree, "--quiet"],
  ]);
});

test("Join in paradev of a folder in a project paradev does not have fails with what to do, and opens nothing", async (t) => {
  const { main, worktree, called } = setup(t, () => [{ id: "other", path: "/nowhere/else" }]);
  await assert.rejects(openIn("paradev", worktree, "sous join r-1 writer"), {
    message: `paradev has no project for ${main}. Add the project in paradev, or join in another app.`,
  });
  assert.deepEqual(called(), [["projects", "list", "--local", "--json"]]);
});

test("Join in paradev of a folder outside git opens it in the project paradev has for that folder", async (t) => {
  const { plain, called } = setup(t, ({ main, plain }) => [
    { id: "p-1", path: main },
    { id: "p-2", path: plain },
  ]);
  await openIn("paradev", plain, "sous join r-1 writer");
  assert.deepEqual(called()[1], ["worktrees", "open", "--project", "p-2", "--path", plain, "--json"]);
});

test("Join in paradev fails naming paradev's projects list when it prints no list, and opens nothing", async (t) => {
  const { worktree, called } = setup(t, () => "Update available: 2.0.13\n[]");
  await assert.rejects(openIn("paradev", worktree, "sous join r-1 writer"), {
    message: "paradev projects list printed no list of projects: Update available: 2.0.13",
  });
  assert.deepEqual(called(), [["projects", "list", "--local", "--json"]]);
});
