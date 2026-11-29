// The kept-out list names the real paths of the home and of the step's folder, since a program's
// sandbox compares the paths a command writes after it follows each link in them. A data folder or
// a file at the top of the home may itself be a link, so the list names its target as well.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { it } from "node:test";
import { ensureHome, homePaths } from "../../src/runs/home.js";
import { keepOut } from "../../src/runs/keep-out.js";

/** True when the list entry is the path or a folder above it. */
const covers = (entry: string, path: string) => path === entry || path.startsWith(`${entry}${sep}`);

/** A folder of its own for the test, by its real path. */
const root = () => realpathSync(mkdtempSync(join(tmpdir(), "sous-keepout-link-")));

it("with a home reached through a link, every path of the list is under the home's real path", () => {
  const dir = root();
  mkdirSync(join(dir, "real"));
  symlinkSync(join(dir, "real"), join(dir, "link"));
  const paths = ensureHome(homePaths(join(dir, "link", "home")));
  const realHome = realpathSync(paths.home);
  mkdirSync(join(paths.worktrees, "step"));
  // A step's folder that is there, and one that is not there yet.
  const steps = [
    [join(paths.worktrees, "step"), join(realHome, "worktrees", "step")],
    [join(paths.scratch, "gone"), join(realHome, "scratch", "gone")],
  ];
  for (const [cwd, real] of steps) {
    const { denyWrite, allowWrite } = keepOut(paths, cwd!);
    const outside = [...denyWrite, ...allowWrite].filter((path) => !path.startsWith(`${realHome}${sep}`));
    assert.deepEqual(outside, [], `paths not under ${realHome}`);
    assert.equal(allowWrite[0], real, "the step's folder by its real path");
  }
});

it("a data folder, a file of the home and requests that are links keep their targets on the list", () => {
  const dir = root();
  mkdirSync(join(dir, "home"));
  mkdirSync(join(dir, "disk", "records"), { recursive: true });
  mkdirSync(join(dir, "disk", "requests"), { recursive: true });
  mkdirSync(join(dir, "dotfiles"));
  writeFileSync(join(dir, "dotfiles", "config.json"), "{}\n");
  symlinkSync(join(dir, "disk", "records"), join(dir, "home", "records"));
  symlinkSync(join(dir, "disk", "requests"), join(dir, "home", "requests"));
  symlinkSync(join(dir, "dotfiles", "config.json"), join(dir, "home", "config.json"));
  // A link whose target is not there yet: a write through it would make the target.
  symlinkSync(join(dir, "unmounted", "trash"), join(dir, "home", "trash"));
  const paths = ensureHome(homePaths(join(dir, "home")));
  const { denyWrite, allowWrite } = keepOut(paths, join(paths.scratch, "step"));
  for (const target of [join(dir, "disk", "records"), join(dir, "dotfiles", "config.json"), join(dir, "unmounted", "trash")]) {
    assert.ok(denyWrite.some((entry) => covers(entry, target)), `${target} is kept out: ${denyWrite.join(", ")}`);
  }
  for (const literal of [join(dir, "home", "records"), join(dir, "home", "trash"), join(dir, "home", "*.json")]) {
    assert.ok(denyWrite.includes(literal), `${literal} stays on the list`);
  }
  assert.deepEqual(allowWrite, [join(dir, "home", "scratch", "step"), join(dir, "home", "requests"), join(dir, "disk", "requests")]);
});

it("a link target that holds the step's folder does not keep the step's folder out", () => {
  const dir = root();
  mkdirSync(join(dir, "home"));
  mkdirSync(join(dir, "work", "step"), { recursive: true });
  writeFileSync(join(dir, "work", "step", "settings.json"), "{}\n");
  symlinkSync(join(dir, "work"), join(dir, "home", "logs"));
  symlinkSync(join(dir, "work", "step"), join(dir, "home", "records"));
  symlinkSync(join(dir, "work", "step", "settings.json"), join(dir, "home", "config.json"));
  const paths = ensureHome(homePaths(join(dir, "home")));
  const cwd = join(dir, "work", "step");
  const { denyWrite, allowWrite } = keepOut(paths, cwd);
  for (const path of allowWrite) {
    const keeper = denyWrite.find((entry) => covers(entry, path));
    assert.equal(keeper, undefined, `${path} is kept out by ${keeper}`);
  }
  assert.ok(denyWrite.includes(join(dir, "home", "logs")), "the literal folder stays on the list");
});
