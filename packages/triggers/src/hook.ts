// The part's hook for /hooks/<project>/<trigger> (triggers design 4.2), where <project> is the
// first 8 hex characters of the SHA-256 of the project's real path. The project is one of those
// on.json names, and the trigger one of its file. Each answer of the table in 4.2 comes with its
// log line or none, and a delivery taken answers 202 once the pipeline knows its outcome. A
// connector trigger without poll hands the request to its connector's receive (receive.ts).

import type { HookRequest, TriggerOutcome } from "@sous-run/sdk";
import type { Context } from "./calls.js";
import { projectHash } from "./home.js";
import { proofProblem, webhookDelivery } from "./webhook.js";

/** A hook's answer. */
interface Answer {
  status: number;
  json: unknown;
}

/**
 * The answer to an address that matches no trigger. A trigger refused with 404 answers the same,
 * and only its log line says why. The sender never sees this body: the server answers any 404 of
 * the parts with its own, {"error":"No part takes this hook."}. The part answers 404 so the server
 * tries its other parts.
 */
const NO_HOOK: Answer = { status: 404, json: { error: "No trigger takes this hook." } };

/** Answers a request under /hooks/. `path` is the path after /hooks/. */
export async function hook(context: Context, call: HookRequest): Promise<Answer> {
  if (call.path.length !== 2) return NO_HOOK;
  const [hash, name] = call.path as [string, string];
  // The part knows a project only by its triggers that are on, so a project with none on is
  // unknown at its address, and the request logs nothing.
  const project = [...new Set(context.store.on().map((entry) => entry.project))].find((one) => projectHash(one) === hash);
  if (project === undefined) return NO_HOOK;
  const file = context.files.of(project);
  const trigger = file.triggers.find((one) => one.name === name);
  if (!trigger) return NO_HOOK;

  /**
   * Logs a line without a delivery, and answers. A refusal tells the sender only its status and
   * outcome, and a 404 answers as NO_HOOK does. An error tells `told`, the log's sentence unless given.
   */
  const answer = (status: number, outcome: TriggerOutcome, why: string, told = why): Answer => {
    context.store.log({ at: context.now().toISOString(), project, trigger: name, outcome, why });
    if (status === 404) return NO_HOOK;
    return { status, json: outcome === "refused" ? { outcome } : { outcome, why: told } };
  };
  if (file.problems.length) return answer(404, "refused", `${name} does not run, since .sous/triggers.yaml has a problem: ${file.problems.join(" ")}`);
  const on = context.store.on().find((entry) => entry.project === project && entry.trigger === name);
  if (!on) return answer(404, "refused", `${name} is off on this machine, and sous trigger on ${name} turns it on.`);
  if (trigger.source === "clock") return answer(404, "refused", `${name} is a clock trigger, and a clock takes no webhook.`);
  if (trigger.poll !== undefined) return answer(404, "refused", `${name} is a connector trigger with poll, and a trigger that polls takes no webhook.`);
  if (call.method !== "POST") return answer(405, "refused", `A webhook takes POST, not ${call.method}.`);
  if (call.tooLarge) return answer(413, "refused", "The body is over 1 MB, the most a webhook may send.");
  if (!trigger.webhook) {
    const received = await context.receive({ project, hash }, trigger, call, on.at);
    if ("taken" in received) {
      const deliveries = received.taken.map((line) => (line.run === undefined ? { id: line.delivery, outcome: line.outcome } : { id: line.delivery, outcome: line.outcome, run: line.run }));
      return { status: 202, json: { deliveries } };
    }
    return answer(received.status, received.outcome, received.why, received.told);
  }
  const secrets = context.secrets();
  if ("problem" in secrets) return answer(503, "error", secrets.problem, "The server cannot check this hook's proof now.");
  const problem = proofProblem(trigger.webhook, call, secrets.secrets);
  if (problem) return answer(401, "refused", problem);
  let raw: unknown;
  try {
    raw = JSON.parse(call.body.toString("utf8")) as unknown;
  } catch {
    return answer(400, "refused", "The body is not JSON.");
  }
  const delivery = webhookDelivery(trigger, call, raw, context.now());
  const line = await context.pipeline.take({ project, hash }, trigger, delivery);
  return { status: 202, json: line.run === undefined ? { outcome: line.outcome } : { outcome: line.outcome, run: line.run } };
}
