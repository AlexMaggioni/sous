// sous2 join (design 10.1): opens an entry's session in this terminal. It asks the API for the
// program and its arguments, and marks the hold. The server answers { given: false } when the
// worker has not given the session within a minute, so join asks again until the answer is
// { given: true }. Ctrl-C, SIGTERM or SIGHUP while it asks lets the hold go before join exits.
// It then prints the harness's notes, runs the program with the terminal's stdio, and lets the
// hold go when the program ends, also on SIGTERM or SIGHUP. The entry then goes on with "Continue
// the task."

import { spawn } from "node:child_process";
import { parse, Usage } from "./args.js";
import { client, environment } from "./home.js";
import { err } from "./show.js";
import type { Command } from "./runs.js";

/** The exit code of a command that a signal ended. */
const SIGNAL_CODES: Record<string, number> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
/** The signals that end a join and go on to the program. */
const ENDINGS = ["SIGTERM", "SIGHUP"] as const;
/** The signals that end a join while it waits for the hold. Ctrl-C reaches the program by itself. */
const WAIT_ENDINGS = [...ENDINGS, "SIGINT"] as const;

/**
 * Runs a program in the person's terminal, with this process's stdio, and gives its exit code.
 * While it runs, SIGTERM and SIGHUP to this process go on to the program.
 */
function runByHand(path: string, args: string[], cwd: string, env: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(path, args, { cwd, env: environment(env), stdio: "inherit" });
    const forward = (signal: NodeJS.Signals) => child.kill(signal);
    for (const name of ENDINGS) process.on(name, forward);
    const done = (code: number) => {
      for (const name of ENDINGS) process.off(name, forward);
      resolve(code);
    };
    child.on("error", (error) => {
      err(`sous2: could not start ${path}: ${error.message}`);
      done(127);
    });
    child.on("close", (code, signal) => done(code ?? (signal ? 130 : 1)));
  });
}

/** join <run> [<entry>]: the session of the entry, in this terminal, until the person leaves it. */
export const join: Command = async (args) => {
  const parsed = parse(args, {});
  const [id, entry, ...more] = parsed.positionals;
  if (id === undefined || more.length) throw new Usage("join takes a run, and an entry if you name one: join <run> [<entry>].");
  const sous = await client();
  const found = await sous.runs.join(id, entry !== undefined ? { entry } : {});
  const release = () => sous.runs.release(id, { entry: found.entry });
  let ended: NodeJS.Signals | undefined;
  let holding = false;
  let opened = false;
  // A signal while the hold waits lets the hold go, which ends the wait with a refusal. Once the
  // program runs, SIGTERM and SIGHUP go on to it, Ctrl-C reaches it from the terminal, and the
  // hold goes when it has ended.
  const end = (signal: NodeJS.Signals) => {
    if (ended) return;
    ended = signal;
    if (holding && !opened) void release().catch(() => {});
  };
  for (const name of WAIT_ENDINGS) process.on(name, end);
  const ignore = () => {};
  try {
    holding = true;
    try {
      let given = false;
      while (!given && !ended) given = (await sous.runs.hold(id, { entry: found.entry, pid: process.pid })).given;
    } catch (error) {
      if (ended) return SIGNAL_CODES[ended]!;
      holding = false;
      throw error;
    }
    if (ended) return SIGNAL_CODES[ended]!;
    process.off("SIGINT", end);
    process.on("SIGINT", ignore);
    for (const note of found.notes) err(note);
    err(`Opening the session of ${found.entry}. When you leave it, ${found.entry} goes on with "Continue the task."`);
    opened = true;
    const code = await runByHand(found.program, found.args, found.folder, found.env);
    // The program a forwarded signal ended gives 130. The join reports the signal it got.
    return ended ? SIGNAL_CODES[ended]! : code;
  } finally {
    process.off("SIGINT", ignore);
    for (const name of WAIT_ENDINGS) process.off(name, end);
    if (holding) await release().catch(() => {});
  }
};
