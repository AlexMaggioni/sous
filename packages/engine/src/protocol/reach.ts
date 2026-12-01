// What a session may reach with the sous CLI from inside a step: its own run, the child runs it
// started, on its own run the sessions its grant names, and the workflows its grant lets it start.
// The cli and `sous tell` ask this rule before they act. Nothing here does I/O.

import type { SessionRef } from "./calls.js";
import type { SessionGrant } from "./grants.js";

/** A session a `sous tell` or `sous stop --step` aims at: its label, and its run's scope when the
 *  caller knows it, as the step's calls give it. */
export interface Aim {
  label: string;
  scope?: string;
}

/** The commands that act on a whole run, as a stop of it does. */
export type WholeRunCommand = "pause" | "resume" | "rerun" | "discard";

/**
 * One CLI act. `tell` gives the sessions the message goes to. `stop` gives the sessions of a
 * `--step`, and no `to` for a stop of the whole run. `whole` is a pause, resume, rerun or discard
 * of a run. `run` starts a workflow with `sous run`. `use` is every other command on a run: a
 * read, a claim of an item, or an answer.
 */
export type CliAct =
  | { verb: "use"; runId: string }
  | { verb: "tell"; runId: string; to: Aim[] }
  | { verb: "stop"; runId: string; to?: Aim[] }
  | { verb: "whole"; runId: string; command: WholeRunCommand }
  | { verb: "run"; workflow: string };

/** The rule's answer. A refusal is `outside_grant`, with what to change and the call to make. */
export type Reach = { ok: true } | { ok: false; message: string; change: string; call: string | null };

/**
 * The grant a session has when the script's `can` says nothing: it reaches no session outside its
 * rooms, starts none, may start any workflow an agent may start, and started no run yet.
 */
export function defaultGrant(session: SessionRef): SessionGrant {
  return { session, children: [], say: [], stop: [], start: false, run: "any", runs: [] };
}

/**
 * Whether the caller, a session of run `caller.runId` with `caller.grant`, may do `act`.
 *
 * - `run` follows `grant.run`: "any" starts any workflow, false none, and a list only the
 *   workflows it names.
 * - Any run other than its own and the runs in `grant.runs` is refused, reading included. The
 *   message names the runs it may reach, and the call shows its own run.
 * - Every act on a run in `grant.runs` is allowed: it may do anything to the runs it started.
 * - On its own run, `use` is allowed. A `tell` needs each aim among its children, its parent or
 *   `grant.say`. A `stop` with aims needs each among its children or `grant.stop`. A stop of the
 *   whole run is refused, and so is a `whole` act, since it acts on the caller and every other
 *   session of the run.
 * - An aim matches a session by its label, and by its scope too when the aim gives one. A `tell`
 *   may always aim at the caller's own session, since that is a message to itself. Otherwise the
 *   caller's own session is never in reach.
 */
export function cliReach(caller: { runId: string; grant: SessionGrant }, act: CliAct): Reach {
  const { runId, grant } = caller;
  const show = `sous show ${runId} --json`;
  if (act.verb === "run") return startReach(grant, act.workflow, show);
  if (grant.runs.includes(act.runId)) return { ok: true };
  if (act.runId !== runId) {
    const runs = grant.runs.length ? ` and the runs it started, ${grant.runs.join(", ")}` : "";
    return {
      ok: false,
      message: `the session "${grant.session.label}" may reach only its own run, ${runId}${runs}, not ${act.runId}.`,
      change: "Work in your own run. To act on another run, ask the person, who runs sous outside the run.",
      call: show,
    };
  }
  if (act.verb === "use") return { ok: true };
  if (act.verb === "stop" && !act.to) {
    return { ok: false, message: `the session "${grant.session.label}" may not stop its own run ${runId}, since that stops every session of it.`, change: "End your own turn by finishing your work. Stop a step of your own children with --step.", call: show };
  }
  if (act.verb === "whole") {
    return { ok: false, message: `the session "${grant.session.label}" may not ${act.command} its own run ${runId}, since that acts on every session of it.`, change: "Finish your own work, and ask the person, who runs sous outside the run, to change the run.", call: show };
  }
  const reach = act.verb === "tell" ? [...grant.children, ...(grant.parent ? [grant.parent] : []), ...grant.say] : [...grant.children, ...grant.stop];
  const own = (ref: SessionRef) => ref.scope === grant.session.scope && ref.key === grant.session.key;
  const self = (aim: Aim) => act.verb === "tell" && aim.label === grant.session.label && (aim.scope === undefined || aim.scope === grant.session.scope);
  const inReach = (aim: Aim) => self(aim) || reach.some((ref) => !own(ref) && ref.label === aim.label && (aim.scope === undefined || ref.scope === aim.scope));
  const out = (act.to ?? []).filter((aim) => !inReach(aim));
  if (!out.length) return { ok: true };
  const labels = [...new Set(reach.filter((ref) => !own(ref)).map((ref) => `"${ref.label}"`))];
  const may = labels.length ? `It may ${act.verb} ${labels.join(", ")}.` : `It may ${act.verb} no other session of the run.`;
  return {
    ok: false,
    message: `the session "${grant.session.label}" may not ${act.verb} "${out[0]!.label}" in ${runId}. ${may}`,
    change: act.verb === "tell" ? "Put what you have to say in your own answer, and the workflow passes it on." : "Leave the step to run, and finish your own work.",
    call: show,
  };
}

/** Whether `grant.run` lets the session start `workflow`. */
function startReach(grant: SessionGrant, workflow: string, show: string): Reach {
  if (grant.run === "any" || (grant.run !== false && grant.run.includes(workflow))) return { ok: true };
  const may = grant.run === false ? "may start no workflow" : `may start only ${grant.run.map((name) => `"${name}"`).join(", ")}`;
  return {
    ok: false,
    message: `the session "${grant.session.label}" ${may}, so it may not start "${workflow}".`,
    change: "Do the work in your own step, or ask the person to start the workflow.",
    call: show,
  };
}
