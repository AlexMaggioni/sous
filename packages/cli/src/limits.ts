// The check of a member's `sous:` line. main() runs it before each command a process calls. A
// process that SOUS_MEMBER marks as a run's member may call only the commands its line lists, and
// help and version. The line comes from the run's record, never from the workflow file.

import { Usage } from "./errors.js";
import type { HomePaths, MemberMark } from "./home.js";
import { appendNote, readRecord, runPaths } from "./store.js";

/** The forms of sous that every caller may use: the help and the version. */
const ALWAYS = new Set(["help", "--help", "-h", "version", "--version"]);

/** The words joined as "a", "a and b", or "a, b and c". */
function joined(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/**
 * Throws a Usage when the member that `mark` names may not call sous `name`. `name` is the first
 * argument as typed, or help when there is none. A caller with no mark is the person and passes.
 * An empty run id, an unknown run and an unknown member are refused. A refusal first adds a note
 * to the run's thread, and a note that cannot be written is dropped.
 */
export function limit(name: string, mark: MemberMark | undefined, home: Pick<HomePaths, "runs">): void {
  if (mark === undefined || ALWAYS.has(name)) return;
  if (mark.run === "") throw new Usage(`SOUS_MEMBER names the member ${mark.member}, and SOUS_RUN_ID is empty. To call sous as yourself, unset SOUS_MEMBER and SOUS_RUN_ID.`);
  const run = runPaths(home, mark.run);
  const record = readRecord(run);
  const member = record && Object.hasOwn(record.team.members, mark.member) ? record.team.members[mark.member] : undefined;
  if (!record || !member) {
    throw new Usage(`SOUS_MEMBER names the member ${mark.member} of run ${mark.run}, and sous cannot find it. To call sous as yourself, unset SOUS_MEMBER and SOUS_RUN_ID.`);
  }
  const line = member.sous ?? record.team.sous;
  if (line === undefined || (line !== false && line.includes(name))) return;
  const may = [...new Set(line === false ? [] : line)].filter((word) => !ALWAYS.has(word)).map((word) => `sous ${word}`);
  try {
    appendNote(run, `The member ${mark.member} called sous ${name}, which its sous: line does not allow. It may call ${may.length ? joined(may) : "no sous command"}.`);
  } catch {
    // The note is best effort. The refusal stands without it.
  }
  if (may.length) throw new Usage(`The member ${mark.member} may call ${joined(may)}. sous ${name} is not one of them.`);
  throw new Usage(`The member ${mark.member} may not call sous, other than sous help and sous version. sous ${name} is refused.`);
}
