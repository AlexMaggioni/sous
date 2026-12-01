// A refusal: sous will not do what the command asks. It says what to change and gives the call to
// make instead. The cli prints it as {"error": {code, message, change, call}} and exits 65 when the
// thing asked for is missing, 66 for any other refusal.

export type RefusalCode =
  | "no_such_run"
  | "no_such_workflow"
  | "no_such_question"
  | "no_such_step"
  | "no_such_schedule"
  | "no_such_topic"
  | "step_not_running"
  | "started_by_people"
  | "not_approved"
  | "question_for_people"
  | "needs_person"
  | "no_person_here"
  | "step_takes_no_message"
  | "turn_not_steerable"
  /** sous join named a code step, or a step whose program has not opened its session yet. */
  | "step_has_no_session"
  /** sous join named a session a person stepped into already. */
  | "session_joined"
  /** sous join found the run's worker running, but the worker could not serve sous's tools to the person's program. */
  | "join_unserved"
  /** sous join found no copy of the step's program to open. */
  | "no_program"
  | "run_is_running"
  /** A run that has not completed, failed or stopped, which only an ended run's removal refuses. */
  | "run_not_ended"
  | "cannot_resume"
  | "not_ours"
  | "workflow_invalid"
  /** A record sous keeps is broken, such as an event log that does not parse. */
  | "broken_record"
  /** sous update could not read the latest version from the npm registry. */
  | "no_registry"
  /** The package manager that sous update ran failed. */
  | "update_failed"
  /** An agent asked to turn a trigger on. Only the person does, with the command in forPerson. */
  | "trigger_for_people"
  /** Another run holds the item's claim. */
  | "item_taken"
  /** sous trigger on --terms named terms the workflow file no longer has. */
  | "terms_changed"
  /** The person's sous trigger on named no terms, so sous cannot tell that they read them. */
  | "terms_needed"
  /** A command from inside a step reached past its session's grant: another run, another session,
   *  or a token whose program closed. */
  | "outside_grant"
  /** A step asked its run's worker to start a run while that run stops. */
  | "run_stopping"
  /** A sandboxed step's sous sent a request, and its run's worker does not run to answer it. */
  | "no_worker";

/** The codes of a thing that is not there. */
const MISSING: ReadonlySet<RefusalCode> = new Set(["no_such_run", "no_such_workflow", "no_such_question", "no_such_step", "no_such_schedule", "no_such_topic", "step_not_running"]);

export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
    /** What the caller changes. */
    readonly change: string,
    /** The command to run instead, or null when there is none. */
    readonly call: string | null,
    /** The command a person types, set only on started_by_people and trigger_for_people. */
    readonly forPerson?: string,
  ) {
    // The name stays "Error", so a refusal prints as the errors before it did.
    super(message);
  }

  /** The thing asked for is not there: a run, a workflow, a question, a step or a guide topic. */
  get missing(): boolean {
    return MISSING.has(this.code);
  }
}

/** A character a reader cannot see, or one that moves the cursor or the lines around it. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/u;

/** Each UTF-8 byte of a character as \xHH, which bash 3.2 and zsh read inside $'...'. */
const bytes = (char: string) => [...Buffer.from(char)].map((byte) => `\\x${byte.toString(16).padStart(2, "0")}`).join("");

/**
 * A word as one shell word, in single quotes when it needs them, for the calls sous gives. A word
 * with a hidden character, such as a carriage return or Ctrl-U in a folder's name, is quoted as
 * $'...' with that character written as its bytes. A person who copies the call then pastes no
 * character that edits or ends the line, and the shell still reads the word as it is.
 */
export const word = (text: string): string => {
  if (/^[\w./-]+$/.test(text)) return text;
  if (!HIDDEN.test(text)) return `'${text.replace(/'/g, "'\\''")}'`;
  return `$'${[...text].map((char) => (char === "\\" || char === "'" ? `\\${char}` : HIDDEN.test(char) ? bytes(char) : char)).join("")}'`;
};
