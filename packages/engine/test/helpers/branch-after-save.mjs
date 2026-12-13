// Loaded with --import from NODE_OPTIONS, so a worker started with that variable loads it. In a
// worker only, it makes a git branch the run did not make, right after the first save of run.json
// whose text matches SOUS_TEST_BRANCH_MATCH, a regular expression whose first group is the branch's
// name. The branch starts at SOUS_TEST_BRANCH_FROM, in the repository SOUS_TEST_BRANCH_REPO. So a
// test makes the branch after the run names a worktree and before git makes it, as another program
// could at that moment. Other processes, such as the fake programs, load it and change nothing.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";

const match = process.env.SOUS_TEST_BRANCH_MATCH ? new RegExp(process.env.SOUS_TEST_BRANCH_MATCH) : undefined;
const from = process.env.SOUS_TEST_BRANCH_FROM;
const repo = process.env.SOUS_TEST_BRANCH_REPO;
if (process.argv.some((arg) => /worker-entry\.[jt]s$/.test(arg)) && match && from && repo) {
  const rename = fs.renameSync;
  let made = false;
  fs.renameSync = (source, to) => {
    // The text to save is in `source` until the rename.
    const name = !made && basename(String(to)) === "run.json" ? match.exec(fs.readFileSync(source, "utf8"))?.[1] : undefined;
    rename(source, to);
    if (name === undefined) return;
    made = true;
    execFileSync("git", ["branch", name, from], { cwd: repo, stdio: "ignore" });
  };
  // The named imports of node:fs in store.ts follow its exports once they are synced.
  syncBuiltinESMExports();
}
