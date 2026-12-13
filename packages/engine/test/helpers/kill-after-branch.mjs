// Loaded with --import from NODE_OPTIONS, so a worker started with that variable loads it. In a
// worker only, it kills the worker with SIGKILL right after a `git branch <name> HEAD` whose name
// matches SOUS_TEST_KILL_BRANCH, a regular expression. git has then made the branch, and not yet
// the worktree that newWorktree adds on it. Other processes, such as the fake programs, load it
// and change nothing.

import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const match = process.env.SOUS_TEST_KILL_BRANCH ? new RegExp(process.env.SOUS_TEST_KILL_BRANCH) : undefined;
if (process.argv.some((arg) => /worker-entry\.[jt]s$/.test(arg)) && match) {
  const run = cp.execFileSync;
  cp.execFileSync = (file, args, options) => {
    const out = run(file, args, options);
    const making = file === "git" && Array.isArray(args) && args.length === 3 && args[0] === "branch" && args[2] === "HEAD";
    if (making && match.test(String(args[1]))) process.kill(process.pid, "SIGKILL");
    return out;
  };
  // The named import of node:child_process in place.ts follows its exports once they are synced.
  syncBuiltinESMExports();
}
