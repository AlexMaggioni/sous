import { AsyncLocalStorage } from "node:async_hooks";
import { captureCallPath } from "./call-path.js";

/** The script calls of one workflow execution, for the calls the engine makes on their behalf. */
export interface ScriptCallPaths {
  /** Run one script global or handle method. Its call path is the script's line and column of
   *  the call, read from the stack as captureCallPath reads it. A call from engine code, with no
   *  script frame on the stack, keeps the path of the script call it runs under. */
  run<T>(fn: () => T): T;
  /** The path of the script call the engine is working for, or undefined outside one. */
  current(): string | undefined;
}

/**
 * The call paths of one execution's script calls. An agent call that the engine makes after an
 * await, such as a room's turn or a step's later turn, has no script frame on its stack, so
 * captureCallPath finds no path for it. It takes the path of the script call that led to it: the
 * talk(), or the send(). Without a path its row cannot be a seed row, and a rerun or a resume
 * with --latest would ask its program again although nothing about it changed. The path is not
 * part of how a resume pairs rows, which goes by hash and occurrence, so turns that share one
 * path pair as before. Each execution has its own store, so a nested workflow's calls never take
 * the path of the parent's call.
 */
export function scriptCallPaths(vmFilename: string, preludeLines: number): ScriptCallPaths {
  const store = new AsyncLocalStorage<string>();
  return {
    run(fn) {
      const path = captureCallPath(vmFilename, preludeLines) ?? store.getStore();
      return path === undefined ? fn() : store.run(path, fn);
    },
    current: () => store.getStore(),
  };
}
