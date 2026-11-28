// An agent's request to turn a trigger on, on the runs home under "Waiting on you". The row says
// what the trigger watches and whose items start a run. Its buttons run the person's own commands
// through the page: sous trigger on, or sous trigger drop, which drops the request and leaves a
// trigger that is on as it is.
import type { TriggerAsk } from "../api/contract.ts";
import { SousError } from "../api/client.ts";
import { useSend } from "../api/send.ts";
import { Button } from "../ui/button.tsx";
import { CommandBox } from "../ui/copy.tsx";
import { Refusal } from "../ui/refusal.tsx";
import { RelativeTime } from "../ui/relative-time.tsx";
import { StatusIcon } from "../ui/status-icon.tsx";

const shown = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));
const pairs = (values: Record<string, unknown>) =>
  Object.entries(values)
    .map(([name, value]) => `${name} ${shown(value)}`)
    .join(", ");

/** The terms of the trigger, one line each: what it watches, on which events, from whom, with which
 *  inputs, how often, its limits, its project, and the texts Turn on approves. */
function askTerms(ask: TriggerAsk): string[] {
  const from = ask.from === undefined ? "members" : Array.isArray(ask.from) ? ask.from.join(", ") : ask.from;
  return [
    `Watches ${ask.source}: ${pairs(ask.watch) || "everything it sees"}.`,
    ...(ask.sourceFile ? [`Source file ${ask.sourceFile}, which sous does not ship.`] : []),
    `Starts a run on ${ask.events?.length ? ask.events.join(", ") : "the kinds its source names, which sous trigger test shows"}, for the items of ${from === "anyone" ? "anyone who can write one" : from}.`,
    ...(ask.inputs ? [`Gives each run the inputs ${pairs(ask.inputs)}.`] : []),
    `Polls every ${ask.every ?? "1m"}.`,
    Object.keys(ask.limits).length ? `Limits: ${pairs(ask.limits)}.` : "No limits.",
    `Runs in the project ${ask.project}.`,
    ...(ask.approves?.length ? [`Approves the text of ${ask.approves.join(", ")}, as the files say now.`] : []),
  ];
}

export function TriggerAskRow({ ask }: { ask: TriggerAsk }) {
  const { send, error, pending } = useSend();
  const drop = ["trigger", "drop", ask.trigger];
  const argv = ask.argv;
  // A trigger that takes items from outside the team asks for --yes. The refusal says why, and its button gives the yes.
  const wantsYes = error instanceof SousError && error.code === "needs_person" && !!error.call?.endsWith(" --yes");
  return (
    <li className="flex gap-2.5 border-b border-line py-2.5">
      <span className="flex h-5 flex-none items-center">
        <StatusIcon status="needs" label={false} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 font-medium text-fg [overflow-wrap:anywhere]">Turn on {ask.workflow}?</span>
          <span className="flex-none text-xs text-muted">
            <span className="sr-only">Asked </span>
            <RelativeTime at={ask.at} />
          </span>
        </div>
        <p className="mt-0.5 text-xs text-muted">
          {ask.program ? `An agent on ${ask.program === "codex" ? "Codex" : "Claude Code"}` : "An agent"} asks to start {ask.workflow} on outside events. Only you turn it on.
        </p>
        {ask.changed && (
          <p role="status" className="mt-1.5 text-sm text-fg [overflow-wrap:anywhere]">
            Changed since the agent asked: {ask.changed}
          </p>
        )}
        <ul className="mt-1.5 text-sm text-muted">
          {askTerms(ask).map((line) => (
            <li key={line} className="[overflow-wrap:anywhere]">
              {line}
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {argv && (
            <Button variant="secondary" size="sm" disabled={pending ? "Sending." : false} onClick={() => void send(argv, () => `Turned on ${ask.workflow}`)}>
              Turn on
            </Button>
          )}
          <Button variant="quiet" size="sm" disabled={pending ? "Sending." : false} onClick={() => void send(drop, () => `Dropped the request for ${ask.workflow}`)}>
            Drop
          </Button>
          {ask.command && <CommandBox command={ask.command} label="Copy the command" />}
        </div>
        {error !== null && (
          <div className="mt-2">
            <Refusal
              error={error}
              action={
                wantsYes && argv ? (
                  <Button variant="secondary" size="sm" onClick={() => void send([...argv, "--yes"], () => `Turned on ${ask.workflow}`)}>
                    Turn on for anyone
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}
      </div>
    </li>
  );
}
