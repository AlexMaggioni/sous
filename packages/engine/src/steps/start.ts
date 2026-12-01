// How the steps module answers a step's `start`, beside say.ts's answer to `say`. The grant and the
// run decide it (protocol/grants.ts, checkStart). A start that launches writes the child's line and
// launches the child at once (turns/children.ts) on the parent's program, in its folder and with its
// effort, on the model checkStart picked: the call's, else the grant's, else the one the parent's
// turn resolved to, the run's config default included.

import { withHarness } from "../model-routing.js";
import type { CallReply, StartArgs } from "../protocol/calls.js";
import { childGrant, childRef } from "../protocol/children.js";
import { checkStart, type SessionGrant, type TurnGrant } from "../protocol/grants.js";
import { WORDS } from "../protocol/words.js";
import type { ChildDriver } from "../turns/children.js";
import type { StepRequest } from "./agent-run.js";

/** The reply to a start the endpoint let through, from the session `grant` names, in `turn`. */
export function answerStart(call: StepRequest, grant: SessionGrant, turn: TurnGrant, args: StartArgs, children: ChildDriver): CallReply {
  const plan = call.route.plan;
  if (!plan) return { accepted: false, code: "no_step", text: WORDS.refusals.no_step };
  const scope = grant.session.scope;
  const model = plan.model ? withHarness(plan.harness, plan.model) : undefined;
  const verdict = checkStart(grant, turn, args, { program: plan.harness, ...(model === undefined ? {} : { model }), ...children.state(scope) });
  if (!verdict.ok) return verdict.reply;
  if (!verdict.launch) {
    // A give-back: the child launches when its line has no end and it has not launched in this worker, as after a resume.
    children.giveBack(verdict.line);
    return verdict.reply;
  }
  const line = { name: args.name, parent: grant.session, turn: call.callIndex ?? 0, prompt: args.prompt, model: verdict.model };
  children.start(line, childGrant(grant, childRef(scope, args.name)), { ...(plan.effort ? { effort: plan.effort } : {}), ...(call.cwd ? { cwd: call.cwd } : {}) });
  return verdict.reply;
}
