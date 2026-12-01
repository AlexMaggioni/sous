// The run's child lines: the ChildStore on a file of JSON lines, in the folder of the run the person
// started, beside its message store, so the run and its nested workflows share one list and the CLI
// can read it. One line per child, with the setup it launched with, written before the child
// launches, and one per child's end. The
// file is made with the first line. Each call reads the file again, so a line another process or
// store wrote counts too. Each write reaches the disk before it returns, so a crash right after it
// never loses a child that may have launched.

import { appendJsonLineDurably, readJsonLines, type DurableIo } from "../../json-file.js";
import type { ChildLine, SessionRef } from "../../protocol/calls.js";
import type { ChildEnd, ChildSetup, ChildStore } from "../../protocol/children.js";

/** One line of the file: a child's line and its setup, or the end of the child of that name. */
export type ChildEntry = { kind: "line"; line: ChildLine; setup?: ChildSetup } | { kind: "end"; name: string; how: ChildEnd };
type Entry = ChildEntry;

const sameSession = (a: SessionRef, b: SessionRef) => a.scope === b.scope && a.key === b.key;

/** Every child's line and every child's end in `file`, in the order they were written, read once. */
export const childEntries = (file: string): ChildEntry[] => readJsonLines<ChildEntry>(file);

/** Every child's line in `file`, ended or not, read once. */
export const childLines = (file: string): ChildLine[] => readJsonLines<Entry>(file).flatMap((entry) => (entry.kind === "line" ? [entry.line] : []));

/** The store on `file`. `io` is for a test that counts the writes that reach the disk. */
export function openChildStore(file: string, io?: DurableIo): ChildStore {
  const entries = () => readJsonLines<Entry>(file);
  const lines = () => childLines(file);
  const ends = () => new Set(entries().flatMap((entry) => (entry.kind === "end" ? [entry.name] : [])));
  const append = (entry: Entry) => appendJsonLineDurably(file, entry, io);
  const byName = (name: string) => lines().find((line) => line.name === name);
  return {
    write(line, setup) {
      const stored = byName(line.name);
      if (stored) return stored;
      append({ kind: "line", line, ...(setup ? { setup } : {}) });
      return line;
    },
    setupOf(name) {
      for (const entry of entries()) if (entry.kind === "line" && entry.line.name === name) return entry.setup;
      return undefined;
    },
    lineOf: (parent, name) => lines().find((line) => line.name === name && sameSession(line.parent, parent)),
    byName,
    of: (parent) => lines().filter((line) => sameSession(line.parent, parent)),
    ended(name, how) {
      if (byName(name) && !ends().has(name)) append({ kind: "end", name, how });
    },
    open() {
      const ended = ends();
      return lines().filter((line) => !ended.has(line.name));
    },
  };
}
