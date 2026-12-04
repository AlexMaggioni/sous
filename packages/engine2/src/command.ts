// A route's command. It runs in bash in the member's folder, with the message on stdin, the run's
// variables and each input as SOUS_INPUT_<NAME>, in a process group of its own so a stop ends what
// it started. Trimmed from
// runProcess in packages/engine/src/code-steps.ts.
//
// Also the program sous2 join opens in the person's terminal.

import { spawn } from "node:child_process";
import type { CommandResult } from "./store.js";

/** The most output kept, from the end. */
const KEEP = 200_000;
const tail = (text: string) => (text.length > KEEP ? text.slice(-KEEP) : text);

/** The variable name of an input: SOUS_INPUT_ and the name in capitals, other characters as _. */
const inputVariable = (name: string) => `SOUS_INPUT_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

/**
 * Runs the command to its end and gives its exit code and output, stdout then stderr. A stop kills
 * its group and gives code 130. onStart gets the group's id once it runs.
 */
export function runCommand(
  run: string,
  options: { cwd: string; stdin: string; inputs: Record<string, string>; runId: string; env?: Record<string, string>; signal?: AbortSignal; onStart?: (pid: number) => void },
): Promise<CommandResult> {
  const started = Date.now();
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env, SOUS2_RUN_ID: options.runId };
  for (const [name, value] of Object.entries(options.inputs)) env[inputVariable(name)] = value;
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", run], { cwd: options.cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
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
    if (child.pid !== undefined) options.onStart?.(child.pid);
    if (options.signal?.aborted) stop();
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
      process.stderr.write(`sous2: could not start ${path}: ${error.message}\n`);
      done(127);
    });
    child.on("close", (code, signal) => done(code ?? (signal ? 130 : 1)));
  });
}
