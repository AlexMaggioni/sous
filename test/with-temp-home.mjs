// Runs a command on a temporary home, so no test reads or writes the real one. Each package's
// test script starts through it:
//
//   node ../../test/with-temp-home.mjs tsx --test "test/**/*.test.ts"
//
// HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and XDG_CONFIG_HOME point into a new folder. The Claude
// token and SOUS_HOME are removed, and so are the markers of a Claude Code or Codex session, of a
// sous run's member (SOUS_RUN_ID and SOUS_MEMBER) and of a step's entry (SOUS_ENTRY), so a test
// started from an agent's shell runs as a person would. The agent lookup then reads empty login
// folders. A test gives the same result on every machine and under every login. SOUS_LIVE is
// removed too, so a package's test command never runs the live stories.
//
// The wrapper makes one folder in the machine's temp folder. HOME is its `home` folder, and TMPDIR,
// TMP and TEMP point at the folder itself, so the folders a test makes with mkdtemp land there
// too, and HOME still lies inside the temp folder the tests see. When the command ends, the wrapper
// removes that folder, so a run of the tests leaves nothing in the machine's temp folder. With
// SOUS_KEEP_TEMP=1 it keeps the folder and prints where it is, to look at what a test left.
//
// Before HOME moves, PLAYWRIGHT_BROWSERS_PATH, when it is unset, points at the real home's browser
// cache, so the browser stories find the Chromium that `playwright install` put there. That is
// ~/Library/Caches/ms-playwright on macOS, and ms-playwright in $XDG_CACHE_HOME or ~/.cache on
// Linux. Tests only read there.
//
// To run one test file, put the same command in front of it, from the package folder:
//
//   node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/some.test.ts

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, platform, tmpdir } from "node:os";
import { join } from "node:path";

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("usage: with-temp-home.mjs <command> [args...]");
  process.exit(2);
}

/** Where `playwright install` keeps its browsers for the real home. */
function browserCache() {
  if (platform() === "darwin") return join(homedir(), "Library", "Caches", "ms-playwright");
  return join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "ms-playwright");
}

const temp = mkdtempSync(join(tmpdir(), "sous-test-home-"));
const home = join(temp, "home");
mkdirSync(home);
const keep = process.env.SOUS_KEEP_TEMP === "1";
const env = {
  ...process.env,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || browserCache(),
  HOME: home,
  CLAUDE_CONFIG_DIR: join(home, ".claude"),
  CODEX_HOME: join(home, ".codex"),
  XDG_CONFIG_HOME: join(home, ".config"),
  TMPDIR: temp,
  TMP: temp,
  TEMP: temp,
};
for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "SOUS_HOME", "CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "SOUS_RUN_ID", "SOUS_MEMBER", "SOUS_ENTRY", "SOUS_LIVE"]) delete env[name];

/** Removes the temporary folder and the home in it, or says where it is with SOUS_KEEP_TEMP=1. A program a test left running may still write there, so a failure only prints a line. */
function cleanUp() {
  if (keep) {
    console.error(`with-temp-home: kept ${temp}`);
    return;
  }
  try {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    console.error(`with-temp-home: could not remove ${temp}: ${error.message}`);
  }
}

const child = spawn(command, args, { env, stdio: "inherit" });
// Ctrl+C reaches the child from the terminal. The wrapper waits for it to end, then cleans up.
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(name, () => {
    if (child.exitCode === null && child.signalCode === null) child.kill(name);
  });
}
child.on("error", (error) => {
  console.error(`with-temp-home: cannot start ${command}: ${error.message}`);
  cleanUp();
  process.exit(127);
});
child.on("exit", (code, signal) => {
  cleanUp();
  if (signal) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  } else process.exit(code ?? 1);
});
