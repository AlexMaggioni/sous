// A room member's turn on the fake programs: the calls a rule makes to sous's endpoint. A member
// speaks with say and ends its turn with report.

/**
 * A member's turn: a say for each message, `[to, text]` with `to` a member's label or "all", then
 * a report, done or working. `decision` or `next` in `more` give the report the decider's result,
 * `{ decision, next }`, with null for the one left out.
 */
export const says = (messages: Array<[string, string]>, done: boolean, more: { decision?: unknown; next?: unknown } = {}) => ({
  calls: [
    ...messages.map(([to, text]) => ({ tool: "say", args: { to: to === "all" ? "all" : [to], text } })),
    { tool: "report", args: { status: done ? "done" : "working", ...("decision" in more || "next" in more ? { result: { decision: more.decision ?? null, next: more.next ?? null } } : {}) } },
  ],
});

/** What a runner's request offers a turn: say and report, as a program calls them. */
interface Speaking {
  say?(args: never): unknown;
  report?(args: never): unknown;
}

/**
 * A member's turn on a test's own runner: says's calls, made through the request's say and report.
 * It gives blank text, so the runner adds no report of its own.
 */
export function speak(request: Speaking, messages: Array<[string, string]>, done: boolean, more: { decision?: unknown; next?: unknown } = {}): string {
  for (const call of says(messages, done, more).calls) (call.tool === "say" ? request.say : request.report)?.call(request, call.args as never);
  return "";
}
