// The scripts of a run (design 6.4). When a run starts, sous copies each script file its plan names
// into <run>/scripts, from the starting commit, or from the project folder when the commit lacks the
// file. A resume reads no script again. A script runs from its copy, or a command line runs in
// bash, in a process group of its own, so a stop ends what it started. The script waits until its
// starter has recorded the group, so a starter killed before that leaves nothing running.
//
// runScript is carried from runCommand in sous 0.2.0's packages/cli/src/command.ts, with the variables given
// whole by the caller.
//
// The output folder of an entry (design 7.2) is in the working folder too, so the functions that
// make it empty, read its files and remove the run's output folders are here.

import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Writable } from "node:stream";
import { Problem } from "./errors.js";
import type { Plan, PlanStep, Script } from "./plan.js";

/** The most output kept, from the end. */
const KEEP = 200_000;
const tail = (text: string) => (text.length > KEEP ? text.slice(-KEEP) : text);

/** What a script gave. */
export interface ScriptResult {
  /** The line that ran. */
  command: string;
  code: number;
  /** Its stdout then its stderr, each trimmed at the end, the last 200,000 characters. */
  output: string;
  ms: number;
}

/** The variable name of an input: SOUS_INPUT_ and the name in capitals, other characters as _. */
export const inputVariable = (name: string): string => `SOUS_INPUT_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

/** The folder an entry of the run `run` saves its files in, .sous/out/<run>/<entry> in the working folder, with each / of the entry's path as _ (7.2). */
export const outFolder = (folder: string, run: string, entry: string): string => join(folder, ".sous", "out", run, entry.replaceAll("/", "_"));

/** One word for sh, in single quotes. */
const shellWord = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/** One word as a person writes it: bare when sh reads it the same, else in single quotes. */
const shownWord = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : shellWord(word));

/** How the notes, the records and the replies name a script: its path and its args, or its command line. */
export const scriptName = (script: Script): string => ("run" in script ? script.run : [script.script, ...script.args].map(shownWord).join(" "));

/**
 * The shell that starts a script. It waits for the line "go" on fd 3, then execs bash on the
 * command, $1, so the command keeps the shell's pid and group. When the starter dies before it
 * writes the line, fd 3 ends and the shell exits with 130 without running the command.
 */
const GATE = 'IFS= read -r go <&3 && [ "$go" = go ] || exit 130; exec 3<&-; exec bash -c "$1"';

/**
 * The line that runs a script: its command line, or its copy in `scripts` with its args. A copy
 * whose first line starts with #! runs directly, and any other runs with bash.
 */
export function scriptLine(scripts: string, script: Script): string {
  if ("run" in script) return script.run;
  const copy = join(scripts, script.script);
  const direct = readFileSync(copy).subarray(0, 2).toString() === "#!";
  return [...(direct ? [] : ["bash"]), shellWord(copy), ...script.args.map(shellWord)].join(" ");
}

/**
 * Runs the line in bash to its end and gives its exit code and output. The line gets these
 * variables and no others. A stop kills its group, and the code is then not 0. onStart gets the
 * group's id before the line runs, and the line runs only once onStart has returned. When onStart
 * throws, the line never runs.
 */
export function runScript(
  line: string,
  options: { cwd: string; stdin: string; env: Record<string, string>; signal?: AbortSignal; onStart?: (pid: number) => void },
): Promise<ScriptResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", GATE, "bash", line], { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe", "pipe"], detached: true });
    const gate = child.stdio[3] as Writable;
    gate.on("error", () => {});
    let stdout = "";
    let stderr = "";
    const done = (code: number, extra = "") => {
      options.signal?.removeEventListener("abort", stop);
      resolve({ command: line, code, output: tail([stdout.trimEnd(), stderr.trimEnd(), extra].filter(Boolean).join("\n")), ms: Date.now() - started });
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

/** The script files a plan names, each once, in the order the plan names them, nested plans too. */
export function planScripts(plan: Plan): string[] {
  const paths = new Set<string>();
  const add = (script: Script) => "script" in script && paths.add(script.script);
  const walk = (steps: PlanStep[]) => {
    for (const step of steps) {
      if (step.kind === "agent") step.handoff.forEach(add);
      else if (step.kind === "script") add(step.command);
      else if (step.kind === "workflow") walk(step.plan.steps);
      else if (step.kind === "parallel") for (const branch of step.branches) walk(branch.plan.steps);
    }
  };
  walk(plan.steps);
  return [...paths];
}

/** The copies of a run's scripts, by path, the commit they came from, and the notes on those that did not. */
export interface Copies {
  /** The commit at HEAD when the run started, or undefined outside git or before the first commit. */
  commit?: string;
  files: Record<string, Buffer>;
  /** One for each file taken from the project folder. */
  notes: string[];
}

/** git's stdout as bytes, or undefined when git fails. */
function gitBytes(cwd: string, args: string[]): Buffer | undefined {
  try {
    return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 30 });
  } catch {
    return undefined;
  }
}

/**
 * The copies of these scripts, each a path from the project folder: the text at HEAD, or at
 * `from` when the run starts from a fetched commit, or the folder's when the commit lacks the file
 * or there is no commit. It fails when the project has neither, since a run that lacks a script
 * cannot start.
 */
export function readCopies(project: string, paths: string[], from?: string): Copies {
  const commit = from ?? (gitBytes(project, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])?.toString().trim() || undefined);
  const lacks = from ? "The commit the run starts from" : "The last commit";
  const copies: Copies = { commit, files: {}, notes: [] };
  for (const path of paths) {
    const committed = commit ? gitBytes(project, ["show", `${commit}:./${path}`]) : undefined;
    if (committed) {
      copies.files[path] = committed;
      continue;
    }
    const file = join(project, path);
    if (!existsSync(file) || !statSync(file).isFile()) throw new Problem(`The script ${path} is not in the project, so the run cannot start. Add it, or take it out of the workflow.`);
    copies.files[path] = readFileSync(file);
    copies.notes.push(
      commit ? `${lacks} lacks the script ${path}, so sous copies it from the project folder.` : `The project is no git repository with a commit, so sous copies the script ${path} from the project folder.`,
    );
  }
  return copies;
}

/** Writes each copy under `scripts`, at its path, as a file its owner may run. */
export function writeCopies(scripts: string, copies: Copies): void {
  for (const [path, bytes] of Object.entries(copies.files)) {
    const file = join(scripts, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    chmodSync(file, 0o755);
  }
}

/**
 * Copies the scripts of `paths` that `scripts` lacks, as readCopies reads them, for a plan that
 * comes after the run started, such as a helper's (8.3). A run `from` a remote gives its start
 * commit as `from`, so its scripts come from the commit it started at. It throws as readCopies does.
 */
export function addCopies(project: string, scripts: string, paths: string[], from?: string): void {
  const missing = paths.filter((path) => !existsSync(join(scripts, path)));
  if (missing.length) writeCopies(scripts, readCopies(project, missing, from));
}

/** True when the working folder's file of a script differs from the run's copy. A command line, or a file that is gone, has not changed. */
export function changedFrom(scripts: string, folder: string, script: Script): boolean {
  if ("run" in script) return false;
  const work = join(folder, script.script);
  if (!existsSync(work)) return false;
  return !readFileSync(work).equals(readFileSync(join(scripts, script.script)));
}

/** Makes the folder, with its parents. */
export const makeFolder = (folder: string): void => void mkdirSync(folder, { recursive: true });

/**
 * Makes the output folder of an entry empty when an agent step's entry starts, and at each start of
 * a script step's command (7.2 and decision 74), and writes
 * .sous/out/.gitignore with the one line `*`, so git ignores every output folder whatever the
 * project's own ignore files say. Gives the folder.
 */
export function startOut(folder: string, run: string, entry: string): string {
  const out = outFolder(folder, run, entry);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(folder, ".sous", "out", ".gitignore"), "*\n");
  return out;
}

/**
 * Removes the run's output folders, .sous/out/<run> in the working folder `folder`, when the run is
 * done and at sous discard (decision 77). A stopped, blocked or failed run keeps them, since a
 * resume goes on there.
 */
export const endOut = (folder: string, run: string): void => rmSync(join(folder, ".sous", "out", run), { recursive: true, force: true });

/**
 * True when the output folder `out` holds the file `file`, as sous saves it (decision 73): a file
 * or a link to a file. A folder of that name is no file, and neither is a file reached through a
 * link to a folder.
 */
export function hasOut(out: string, file: string): boolean {
  const parts = file.split("/");
  try {
    for (let n = 1; n < parts.length; n++) if (!lstatSync(join(out, ...parts.slice(0, n))).isDirectory()) return false;
    return statSync(join(out, file)).isFile();
  } catch {
    return false;
  }
}

/** The text of the file `file` of the output folder `out`, or undefined when it holds no such file. */
export function readOut(out: string, file: string): string | undefined {
  try {
    return readFileSync(join(out, file), "utf8");
  } catch {
    return undefined;
  }
}
