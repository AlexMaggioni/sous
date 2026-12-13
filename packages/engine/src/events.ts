// The run's events (design 17.3), one JSON object per line of events.jsonl, and the change that
// writes the state and its events together. Every write happens under the run's lock.
//
// change() takes the events a change of the state makes, gives each its seq, writes the state with
// those events in its outbox, and then appends them. A process killed between the two writes
// leaves them in the outbox, and the next write of events appends the ones the file lacks first.
// So a change and its events are never apart. A line cut short by a kill is dropped before the next
// append, and readers skip it. A view reads the state, then the file, and adds the outbox events
// the file lacks (eventsOf), since the file can be behind the state it reads for a moment.

import type { EventView } from "@sous-run/sdk";
import { appendFileSync, readFileSync, truncateSync } from "node:fs";
import type { RunState } from "./state.js";
import { readState, withRun, writeState, type RunPaths } from "./store.js";

/** An event before it has its seq and time. */
export type NewEvent = { [K in EventView["kind"]]: Omit<Extract<EventView, { kind: K }>, "seq" | "at"> }[EventView["kind"]];

/** Gives a new event its seq and time, and keeps it for the change's write. */
export type Emit = <E extends NewEvent>(event: E) => E & { seq: number; at: string };

/** The run's events after seq `after`, in order. A last line cut short is left out. */
export function readEvents(run: RunPaths, after = 0): EventView[] {
  let text: string;
  try {
    text = readFileSync(run.events, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const events: EventView[] = [];
  const lines = text.split("\n");
  // The text after the last newline is a line still being written, or one a kill cut short.
  for (const line of lines.slice(0, -1)) {
    if (!line) continue;
    const event = JSON.parse(line) as EventView;
    if (event.seq > after) events.push(event);
  }
  return events;
}

/**
 * The run's events as `state` knows them: the file's, then the events of the state's last change
 * that the file does not have yet. A change saves state.json before it appends its events, so a
 * reader that reads the state first and then this sees every event that state names, such as the
 * question of an entry that asks.
 */
export function eventsOf(run: RunPaths, state: RunState): EventView[] {
  const events = readEvents(run);
  const last = events.at(-1)?.seq ?? 0;
  return [...events, ...(state.outbox ?? []).filter((event) => event.seq > last)];
}

/**
 * The seq of the file's last event, after it drops a last line a kill cut short and appends the
 * state's outbox events the file lacks. Called under the run's lock.
 */
function settle(run: RunPaths): number {
  let text = "";
  try {
    text = readFileSync(run.events, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (text && !text.endsWith("\n")) {
    const kept = text.lastIndexOf("\n") + 1;
    truncateSync(run.events, Buffer.byteLength(text.slice(0, kept)));
    text = text.slice(0, kept);
  }
  const lines = text.split("\n").filter(Boolean);
  let last = lines.length ? (JSON.parse(lines.at(-1)!) as EventView).seq : 0;
  const missing = (readState(run).outbox ?? []).filter((event) => event.seq > last);
  if (missing.length) {
    appendFileSync(run.events, missing.map((event) => `${JSON.stringify(event)}\n`).join(""));
    last = missing.at(-1)!.seq;
  }
  return last;
}

/** A maker of events that numbers them from `last` and keeps them in `made`. */
function emitter(last: number, made: EventView[]): Emit {
  return (event) => {
    const full = { seq: ++last, at: new Date().toISOString(), ...event };
    made.push(full as EventView);
    return full;
  };
}

/** Appends events of the run functions, under the run's lock, and gives them with their seqs. They leave state.json as it is. */
export function appendEvents(run: RunPaths, events: NewEvent[]): EventView[] {
  return withRun(run, () => {
    const made: EventView[] = [];
    const emit = emitter(settle(run), made);
    for (const event of events) emit(event);
    appendFileSync(run.events, made.map((event) => `${JSON.stringify(event)}\n`).join(""));
    return made;
  });
}

/**
 * Changes the run's state under its lock, with the events the change makes, and gives what `edit`
 * gives. An edit that throws writes nothing. Only the worker calls it, since state.json is its alone,
 * and a hold given while no worker runs, which starts an entry's count over (decision 107).
 */
export function change<T>(run: RunPaths, edit: (state: RunState, emit: Emit) => T): T {
  return withRun(run, () => {
    const last = settle(run);
    const state = readState(run);
    const made: EventView[] = [];
    const result = edit(state, emitter(last, made));
    if (made.length) state.outbox = made;
    else delete state.outbox;
    writeState(run, state);
    if (made.length) appendFileSync(run.events, made.map((event) => `${JSON.stringify(event)}\n`).join(""));
    return result;
  });
}
