// A route's command. It runs in bash in the member's folder, with the message on stdin, the run's
// variables and each input as SOUS_INPUT_<NAME>, in a process group of its own so a stop ends what
// it started. The command waits until its starter has recorded the group, so a starter killed
// before that leaves nothing running. Trimmed from runProcess in the old engine's code-steps.ts,
// which the switch deleted.
//
// Also the program sous join opens in the person's terminal, and the app the page's Join opens on
// a line that runs sous join.

import type { AppId, JoinApp } from "@sous-run/view";
import { execFile, spawn } from "node:child_process";
import { appendFileSync, existsSync, realpathSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import type { Writable } from "node:stream";
import { userHome } from "./home.js";
import type { CommandResult } from "./store.js";

/** The most output kept, from the end. */
const KEEP = 200_000;
const tail = (text: string) => (text.length > KEEP ? text.slice(-KEEP) : text);

/** The variable name of an input: SOUS_INPUT_ and the name in capitals, other characters as _. */
const inputVariable = (name: string) => `SOUS_INPUT_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

/**
 * The shell that starts a command. It waits for the line "go" on fd 3, then execs bash on the
 * command, $1, so the command keeps the shell's pid and group. When the starter dies before it
 * writes the line, fd 3 ends and the shell exits with 130 without running the command.
 */
const GATE = 'IFS= read -r go <&3 && [ "$go" = go ] || exit 130; exec 3<&-; exec bash -c "$1"';

/**
 * Runs the command to its end and gives its exit code and output, stdout then stderr. A stop kills
 * its group and gives code 130. onStart gets the group's id before the command runs, and the
 * command runs only once onStart has returned. When onStart throws, the command never runs. The
 * command gets SOUS_RUN_ID, and never SOUS_MEMBER.
 */
export function runCommand(
  run: string,
  options: { cwd: string; stdin: string; inputs: Record<string, string>; runId: string; env?: Record<string, string>; signal?: AbortSignal; onStart?: (pid: number) => void },
): Promise<CommandResult> {
  const started = Date.now();
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env, SOUS_RUN_ID: options.runId };
  // A route command runs for the run, not as one of its members, so no sous: line limits it.
  delete env.SOUS_MEMBER;
  for (const [name, value] of Object.entries(options.inputs)) env[inputVariable(name)] = value;
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", GATE, "bash", run], { cwd: options.cwd, env, stdio: ["pipe", "pipe", "pipe", "pipe"], detached: true });
    const gate = child.stdio[3] as Writable;
    gate.on("error", () => {});
    let stdout = "";
    let stderr = "";
    const done = (code: number, extra = "") => {
      options.signal?.removeEventListener("abort", stop);
      resolve({ run, code, output: tail([stdout.trimEnd(), stderr.trimEnd(), extra].filter(Boolean).join("\n")), ms: Date.now() - started });
    };
    const kill = (signal: NodeJS.Signals) => {
      try {
        process.kill(-child.pid!, signal);
      } catch {
        // The group has ended.
      }
    };
    const stop = () => {
      kill("SIGTERM");
      setTimeout(() => {
        kill("SIGKILL");
        // A process that left the group may keep the pipes open.
        child.stdout.destroy();
        child.stderr.destroy();
      }, 3000).unref();
    };
    options.signal?.addEventListener("abort", stop, { once: true });
    try {
      if (child.pid !== undefined) options.onStart?.(child.pid);
    } catch (error) {
      gate.end();
      options.signal?.removeEventListener("abort", stop);
      throw error;
    }
    if (options.signal?.aborted) {
      gate.end();
      stop();
    } else gate.end("go\n");
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout = tail(stdout + chunk)));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr = tail(stderr + chunk)));
    child.stdin.on("error", () => {});
    child.stdin.end(options.stdin);
    child.on("error", (error) => done(127, `Could not start bash: ${error.message}`));
    child.on("close", (code, signal) => done(code ?? (signal ? 130 : 1)));
  });
}

/**
 * Runs a program in the person's terminal, with this process's stdio, and gives its exit code.
 * While it runs, SIGTERM and SIGHUP to this process go on to the program.
 */
export function runByHand(path: string, args: string[], cwd: string, env: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(path, args, { cwd, env: { ...process.env, ...env }, stdio: "inherit" });
    const forward = (signal: NodeJS.Signals) => child.kill(signal);
    const forwarded = ["SIGTERM", "SIGHUP"] as const;
    for (const name of forwarded) process.on(name, forward);
    const done = (code: number) => {
      for (const name of forwarded) process.off(name, forward);
      resolve(code);
    };
    child.on("error", (error) => {
      process.stderr.write(`sous: could not start ${path}: ${error.message}\n`);
      done(127);
    });
    child.on("close", (code, signal) => done(code ?? (signal ? 130 : 1)));
  });
}

/** Each app the page's Join can open, with the name the page shows, in the order it lists them. */
const APPS: Record<AppId, string> = { paradev: "paradev", terminal: "Terminal", iterm: "iTerm", ghostty: "Ghostty" };

/** One word for sh, in single quotes. */
export const shellWord = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/** Text in an AppleScript string, its backslashes and quotes escaped. */
const scriptText = (text: string) => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** paradev on PATH, else at ~/.paradev/bin/paradev, or undefined when neither is there. */
function paradevAt(exists: (path: string) => boolean, home: string, path: string): string | undefined {
  const onPath = path
    .split(delimiter)
    .filter(Boolean)
    .map((folder) => join(folder, "paradev"))
    .find(exists);
  const own = join(home, ".paradev", "bin", "paradev");
  return onPath ?? (exists(own) ? own : undefined);
}

/**
 * The apps found, by `exists`, the person's home folder and PATH. Terminal is in
 * /System/Applications/Utilities. iTerm and Ghostty are in /Applications or in ~/Applications.
 * paradev is on PATH or at ~/.paradev/bin/paradev.
 */
function foundApps(exists: (path: string) => boolean, home: string, path: string): AppId[] {
  const app = (name: string) => [join("/Applications", name), join(home, "Applications", name)].some(exists);
  const found: Record<AppId, boolean> = {
    paradev: paradevAt(exists, home, path) !== undefined,
    terminal: exists("/System/Applications/Utilities/Terminal.app"),
    iterm: app("iTerm.app"),
    ghostty: app("Ghostty.app"),
  };
  return (Object.keys(APPS) as AppId[]).filter((id) => found[id]);
}

/** The apps the page's Join can open on this machine. With SOUS_JOIN_LOG set, as in tests, all four. */
export function joinApps(): JoinApp[] {
  const ids = process.env.SOUS_JOIN_LOG ? (Object.keys(APPS) as AppId[]) : foundApps(existsSync, userHome(), process.env.PATH ?? "");
  return ids.map((id) => ({ id, name: APPS[id] }));
}

/** Runs a program to its end and gives what it printed, or fails with what it said. */
function run(program: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(program, args, { encoding: "utf8", timeout: 60_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${program} ${args[0] ?? ""} failed: ${(stderr || error.message).trim()}`));
      else resolve(stdout);
    });
  });
}

/** `path` with its links resolved, or `path` as it is when it is not there. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The id of the project paradev has for `folder`: the one whose folder is the main checkout of
 * folder's git repository, or folder itself outside git. paradev's `worktrees open` needs it. It
 * fails with what to do when paradev has no such project.
 */
async function paradevProject(paradev: string, folder: string): Promise<string> {
  const common = await run("git", ["-C", folder, "rev-parse", "--path-format=absolute", "--git-common-dir"]).catch(() => "");
  const main = real(common.trim() ? dirname(common.trim()) : folder);
  const printed = await run(paradev, ["projects", "list", "--local", "--json"]);
  const listed = parsed(printed);
  if (!Array.isArray(listed)) throw new Error(`paradev projects list printed no list of projects: ${printed.trim().split("\n")[0]?.slice(0, 80) ?? ""}`);
  const projects = listed as { id?: unknown; path?: unknown }[];
  const project = projects.find((one) => typeof one.path === "string" && real(one.path) === main);
  if (typeof project?.id !== "string") throw new Error(`paradev has no project for ${main}. Add the project in paradev, or join in another app.`);
  return project.id;
}

/** `printed` as JSON, or undefined when it is not JSON. */
function parsed(printed: string): unknown {
  try {
    return JSON.parse(printed);
  } catch {
    return undefined;
  }
}

/** The workspace's id in what `paradev worktrees open --json` printed, or undefined. */
function workspaceId(printed: string): string | undefined {
  const id = (parsed(printed) as { workspace?: { id?: unknown } } | null | undefined)?.workspace?.id;
  return typeof id === "string" && id ? id : undefined;
}

/**
 * Opens `app` in `folder` on `line`, a shell command. Each app runs the line through a shell. With
 * SOUS_JOIN_LOG set, it appends { app, folder, line } to that file as a JSON line and opens
 * nothing.
 */
export async function openIn(app: AppId, folder: string, line: string): Promise<void> {
  const log = process.env.SOUS_JOIN_LOG;
  if (log) {
    appendFileSync(log, `${JSON.stringify({ app, folder, line })}\n`);
    return;
  }
  const typed = `cd ${shellWord(folder)} && ${line}`;
  if (app === "ghostty") {
    await run("open", ["-na", "Ghostty", "--args", `--working-directory=${folder}`, "-e", "/bin/sh", "-c", line]);
  } else if (app === "terminal") {
    await run("osascript", ["-e", `tell application "Terminal" to do script ${scriptText(typed)}`, "-e", 'tell application "Terminal" to activate']);
  } else if (app === "iterm") {
    await run("osascript", ["-e", 'tell application "iTerm"', "-e", "activate", "-e", "set newWindow to (create window with default profile)", "-e", `tell current session of newWindow to write text ${scriptText(typed)}`, "-e", "end tell"]);
  } else {
    const paradev = paradevAt(existsSync, userHome(), process.env.PATH ?? "");
    if (!paradev) throw new Error("paradev is not on PATH or at ~/.paradev/bin/paradev.");
    const project = await paradevProject(paradev, folder);
    // --json, as paradev prints JSON under an agent's environment even with --quiet.
    const workspace = workspaceId(await run(paradev, ["worktrees", "open", "--project", project, "--path", folder, "--json"]));
    if (!workspace) throw new Error(`paradev gave no workspace for ${folder}.`);
    await run(paradev, ["terminals", "create", "--workspace", workspace, "--local", "--command", line, "--cwd", folder, "--quiet"]);
  }
}
