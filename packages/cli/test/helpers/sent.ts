// What sous sent a program for one call of a run, as two records keep it: the run's own record (the
// prompt in the call's agent entry and the note in its journal row) and the fakes' log line, the
// texts the program got. The engine-protocol scenarios check that a prompt arrives as typed and
// that sous's own words go only in the note.

import type { HomePaths } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import type { FakeLine } from "./fake-world.js";

/** One call as the run recorded it. */
export interface SentCall {
  index: number;
  label: string;
  /** The prompt the call's agent entry holds. Absent when the call sent its program nothing. */
  prompt?: string;
  /** The note its journal row holds, apart from the prompt. Absent when the call had none. */
  note?: string;
}

/** Every agent call of a run that has a journal row, in the order of the calls. */
export function sentCalls(paths: HomePaths, runId: string): SentCall[] {
  const state = readState(paths, runId);
  if (!state) throw new Error(`no state for run ${runId}`);
  return (state.journal ?? [])
    .filter((row) => row.call?.kind === "agent")
    .sort((a, b) => a.index - b.index)
    .map((row) => {
      const agent = state.agents.find((entry) => entry.callIndex === row.index);
      if (!agent) throw new Error(`run ${runId} has no agent entry for call ${row.index}`);
      return { index: row.index, label: agent.label, ...(agent.prompt === undefined ? {} : { prompt: agent.prompt }), ...(row.note === undefined ? {} : { note: row.note }) };
    });
}

/** The fakes' turn lines of the session whose system text gives the label `label`, oldest first. */
export const linesOf = (lines: FakeLine[], label: string): FakeLine[] => lines.filter((line) => line.prompt !== undefined && new RegExp(`Task label: ${label}\\b`).test(line.system ?? ""));
