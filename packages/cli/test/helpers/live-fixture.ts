// Changes a fixture run while a page shows it, the way a running worker would, so a story sees the
// page take in a new message, a member's new status or what a member types now.
//
// Each change writes the run's files that api.ts runOf reads: the thread through appendMessage, a
// member's state through updateMember, and a transcript line through appendTranscript.

import { homePaths } from "../../src/home.js";
import { appendMessage, appendTranscript, readMembers, readRecord, runPaths, updateMember } from "../../src/store.js";
import type { World } from "./world.js";

/** A member's status a story can set: at work, between turns, or held by the person through sous join. */
export type LiveStatus = "working" | "idle" | "joined";

export interface LiveRun {
  /** Adds a message to the thread, from the start member to its next route unless `from` and `to` say otherwise. */
  say(text: string, from?: string, to?: string): void;
  /** Sets a member's status as runOf reads it. */
  setStatus(member: string, status: LiveStatus): void;
  /** The member's turn runs and its latest line is the text it writes now, its now line. */
  typing(member: string, text?: string): void;
}

/** A live handle on run `id` of the world's home. */
export function liveRun(world: World, id: string): LiveRun {
  const run = runPaths(homePaths(world.home), id);
  const record = readRecord(run);
  if (!record) throw new Error(`No run ${id} in ${world.home}.`);
  const start = record.team.start;
  const next = record.team.members[start]?.next ?? Object.keys(record.team.members[start]?.to ?? {})[0] ?? "person";

  /** Starts a turn of the member, unless one runs, and gives its number. */
  const working = (member: string): number => {
    const state = updateMember(run, member, (s) => {
      if (!s.running) s.turn = (s.turn ?? 0) + 1;
      s.running = true;
      s.sessionId ??= `${id}-${member}-session`;
    });
    return state.turn!;
  };

  return {
    say(text, from = start, to = next) {
      appendMessage(run, from, to, text);
    },
    setStatus(member, status) {
      if (status !== "joined") updateMember(run, member, (s) => void delete s.hold);
      if (status === "working") working(member);
      else if (status === "idle")
        updateMember(run, member, (s) => {
          s.running = false;
          s.turns = Math.max(s.turns ?? 0, s.turn ?? 0, 1);
          s.turn = Math.max(s.turn ?? 0, s.turns);
          s.sessionId ??= `${id}-${member}-session`;
        });
      else
        updateMember(run, member, (s) => {
          s.hold = { pid: process.pid };
          s.sessionId ??= `${id}-${member}-session`;
        });
    },
    typing(member, text = "Writing the next change.") {
      const turn = readMembers(run)[member]?.running ? readMembers(run)[member]!.turn! : working(member);
      appendTranscript(run, member, { role: "assistant", kind: "text", text, at: Date.now(), turn });
    },
  };
}
