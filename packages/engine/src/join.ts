// The page's Join (design 9.3): what opens an entry's session by hand, the terminal apps that can
// open `sous join`, and the opening itself. joinApps and openIn are carried from
// sous 0.2.0's packages/cli/src/command.ts. With SOUS_JOIN_LOG set, as in tests, openIn writes what it would
// open to that file and opens nothing. A join opens an entry of any frame by its path, or the
// overseer's session by ~overseer (decision 111).

import type { Join, JoinApp } from "@sous-run/sdk";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, realpathSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { recordOf, sessionIdOf, entryPath } from "./control.js";
import { entryPaths, isEntryPath } from "./entries.js";
import { fillServers, runEnv } from "./env.js";
import { Missing, Problem, Usage } from "./errors.js";
import { keptEnv, personEnv, userHome, type HomePaths } from "./home.js";
import { harnessOf } from "./programs.js";
import { currentEntries, folderOf, OVERSEER, stepAt } from "./state.js";
import { readState, runPaths } from "./store.js";

/** The terminal apps the page's Join can open. */
type AppId = JoinApp["id"];

/** Each app the page's Join can open, with the name the page shows, in the order it lists them. */
const APPS: Record<AppId, string> = { paradev: "paradev", terminal: "Terminal", iterm: "iTerm", ghostty: "Ghostty" };

/** One word for sh, in single quotes. */
export const shellWord = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/** Text in an AppleScript string, its backslashes and quotes escaped. */
const scriptText = (text: string) => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** The variables openIn and joinApps read. */
const joinEnv = () => keptEnv(["SOUS_JOIN_LOG", "PATH"]);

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
  const env = joinEnv();
  const ids = env.SOUS_JOIN_LOG ? (Object.keys(APPS) as AppId[]) : foundApps(existsSync, userHome(), env.PATH ?? "");
  return ids.map((id) => ({ id, name: APPS[id] }));
}

/** Runs a program to its end and gives what it printed, or fails with what it said. */
function run(program: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(program, args, { encoding: "utf8", timeout: 60_000 }, (error, stdout, stderr) => {
      if (error) reject(new Problem(`${program} ${args[0] ?? ""} failed: ${(stderr || error.message).trim()}`));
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

/** `printed` as JSON, or undefined when it is not JSON. */
function parsed(printed: string): unknown {
  try {
    return JSON.parse(printed);
  } catch {
    return undefined;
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
  if (!Array.isArray(listed)) throw new Problem(`paradev projects list printed no list of projects: ${printed.trim().split("\n")[0]?.slice(0, 80) ?? ""}`);
  const projects = listed as { id?: unknown; path?: unknown }[];
  const project = projects.find((one) => typeof one.path === "string" && real(one.path) === main);
  if (typeof project?.id !== "string") throw new Problem(`paradev has no project for ${main}. Add the project in paradev, or join in another app.`);
  return project.id;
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
  const env = joinEnv();
  if (env.SOUS_JOIN_LOG) {
    appendFileSync(env.SOUS_JOIN_LOG, `${JSON.stringify({ app, folder, line })}\n`);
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
    const paradev = paradevAt(existsSync, userHome(), env.PATH ?? "");
    if (!paradev) throw new Problem("paradev is not on PATH or at ~/.paradev/bin/paradev.");
    const project = await paradevProject(paradev, folder);
    // --json, as paradev prints JSON under an agent's environment even with --quiet.
    const workspace = workspaceId(await run(paradev, ["worktrees", "open", "--project", project, "--path", folder, "--json"]));
    if (!workspace) throw new Problem(`paradev gave no workspace for ${folder}.`);
    await run(paradev, ["terminals", "create", "--workspace", workspace, "--local", "--command", line, "--cwd", folder, "--quiet"]);
  }
}

/**
 * The entry a join opens: the one named, else the first entry at work that has a session, the
 * root's before a child frame's, else the one entry of the run that has a session. A run with
 * several needs the entry.
 * A name that is no entry path is a run with no such entry.
 */
function joinEntry(home: HomePaths, id: string, wanted: string | undefined): string {
  const run = runPaths(home, id);
  const record = recordOf(home, id);
  const state = readState(run);
  if (wanted !== undefined && !isEntryPath(wanted)) throw new Missing(`Run ${id} has no entry ${wanted}.`);
  if (wanted !== undefined) return entryPath(state, wanted);
  const current = currentEntries(state).find((entry) => sessionIdOf(run, record, state, entry.path));
  if (current) return current.path;
  const withSession = entryPaths(run).filter((path) => sessionIdOf(run, record, state, path));
  if (withSession.length === 1) return withSession[0]!;
  if (withSession.length === 0) throw new Problem(`Run ${id} has no session yet, so there is nothing to join.`);
  throw new Usage(`Run ${id} has a session in ${withSession.join(", ")}. Name the entry to join.`);
}

/**
 * The entry a join opens, its session and its step's settings, and the program, after the checks
 * of a join: the entry has a session, its step is an agent step, and its program is there. The
 * overseer's settings are the run's `overseer`.
 */
function joinable(home: HomePaths, id: string, wanted: string | undefined) {
  const run = runPaths(home, id);
  const record = recordOf(home, id);
  const entry = joinEntry(home, id, wanted);
  const sessionId = sessionIdOf(run, record, readState(run), entry);
  if (!sessionId) throw new Problem(`${entry} has no session yet, so there is nothing to join.`);
  const step = entry === OVERSEER ? undefined : stepAt(record.plan, entry);
  const settings = entry === OVERSEER ? record.overseer : step?.kind === "agent" ? step.settings : undefined;
  if (!settings) throw new Usage(`${entry} is no entry of an agent step, so it has no session to join.`);
  const harness = harnessOf(home, settings.harness);
  const found = harness.find();
  if (!("path" in found)) throw new Problem(found.problem);
  return { run, record, entry, sessionId, settings, harness, program: found.path };
}

/** The entry POST /runs/<id>/open opens, after the checks of GET /runs/<id>/join, so open refuses what join refuses with the same sentence. */
export const joinableEntry = (home: HomePaths, id: string, wanted: string): string => joinable(home, id, wanted).entry;

/**
 * What opens the session of an entry (GET /runs/<id>/join): the program, its arguments, the
 * variables to add, the folder, and the harness's notes on what it could not pass (decision 104).
 * A file the program needs, such as an MCP config that holds secrets, goes in the run's folder,
 * readable by the user alone.
 */
export function joinOf(home: HomePaths, id: string, wanted: string | undefined): Join {
  const { run, record, entry, sessionId, settings, harness, program } = joinable(home, id, wanted);
  const env = { ...runEnv(record), SOUS_RUN_ID: record.id, SOUS_ENTRY: entry };
  const write = (name: string, text: string) => {
    const file = join(run.dir, name);
    writeFileSync(file, text, { mode: 0o600 });
    return file;
  };
  const servers = settings.mcpServers ? fillServers(settings.mcpServers, { ...personEnv(), ...env }) : undefined;
  // A helper's entry works in its helper's worktree when it has one, and the session is there.
  const folder = entry === OVERSEER ? record.folder : folderOf(record.folder, readState(run), entry);
  const joined = harness.joinArgs(
    {
      sessionId,
      cwd: folder,
      ...(settings.model ? { model: settings.model } : {}),
      ...(settings.effort ? { effort: settings.effort } : {}),
      ...(settings.instructions ? { instructions: settings.instructions } : {}),
      ...(servers ? { mcpServers: servers } : {}),
    },
    write,
  );
  return { entry, program, args: joined.args, env: { ...env, ...joined.env }, folder, notes: joined.notes };
}
