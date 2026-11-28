// An agent's request to turn a trigger on, on the runs home under "Waiting on you". The row says
// what the trigger watches and whose items start a run. Its buttons run the person's own commands
// through the page: sous trigger on, or sous trigger drop, which drops the request and leaves a
// trigger that is on as it is.
import { useState } from "react";
import type { TriggerAsk } from "../api/contract.ts";
import { SousError } from "../api/client.ts";
import { useSend } from "../api/send.ts";
import { Button } from "../ui/button.tsx";
import { CommandBox } from "../ui/copy.tsx";
import { Refusal } from "../ui/refusal.tsx";
import { RelativeTime } from "../ui/relative-time.tsx";
import { StatusIcon } from "../ui/status-icon.tsx";

/** Every character that shows as nothing or moves the text around, and the line separators. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu;

/** The text with each hidden character as its code, such as \u{202e}, so an agent's text cannot
 *  reorder or hide the terms the person reads. */
const visible = (text: string): string => text.replace(HIDDEN, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);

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
  ].map(visible);
}

/** What the person reads and what Turn on sends. A request read again with other terms differs. */
const readAs = (ask: TriggerAsk) => JSON.stringify([askTerms(ask), ask.changed, ask.argv, ask.command]);

/**
 * One request. The row keeps the terms it first showed, and Turn on sends their hash. When the
 * page reads the request again with other terms, the row says so and offers Turn on only after
 * the person shows the new ones. Turn on turns on every entry of the file, and `together` counts
 * them, since each has a row of its own.
 */
export function TriggerAskRow({ ask: latest, together = 1 }: { ask: TriggerAsk; together?: number }) {
  const [ask, setAsk] = useState(latest);
  const moved = readAs(latest) !== readAs(ask);
  const name = visible(ask.workflow);

  const { send, error, pending } = useSend();
  const drop = ["trigger", "drop", ask.trigger];
  const argv = moved ? undefined : ask.argv;
  // A trigger that takes items from outside the team asks for --yes. The refusal says why, and its button gives the yes.
  const wantsYes = error instanceof SousError && error.code === "needs_person" && !!error.call?.endsWith(" --yes");
  return (
    <li className="flex gap-2.5 border-b border-line py-2.5">
      <span className="flex h-5 flex-none items-center">
        <StatusIcon status="needs" label={false} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 font-medium text-fg [overflow-wrap:anywhere]">Turn on {name}?</span>
          <span className="flex-none text-xs text-muted">
            <span className="sr-only">Asked </span>
            <RelativeTime at={ask.at} />
          </span>
        </div>
        <p className="mt-0.5 text-xs text-muted">
          {ask.program ? `An agent on ${ask.program === "codex" ? "Codex" : "Claude Code"}` : "An agent"} asks to start {name} on outside events. Only you turn it on.
        </p>
        {ask.changed && (
          <p role="status" className="mt-1.5 text-sm text-fg [overflow-wrap:anywhere]">
            Changed since the agent asked: {visible(ask.changed)}
          </p>
        )}
        {moved && (
          <p role="status" className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-fg">
            The agent's request changed while you read it.
            <Button variant="secondary" size="sm" onClick={() => setAsk(latest)}>
              Show the new terms
            </Button>
          </p>
        )}
        <ul className="mt-1.5 text-sm text-muted">
          {askTerms(ask).map((line) => (
            <li key={line} className="[overflow-wrap:anywhere]">
              {line}
            </li>
          ))}
        </ul>
        {together > 1 && (
          <p className="mt-1.5 text-sm text-muted">
            Turn on also turns on the other {together - 1} {together === 2 ? "entry" : "entries"} of this file, each in its own row here.
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {argv && (
            <Button variant="secondary" size="sm" disabled={pending ? "Sending." : false} onClick={() => void send(argv, () => `Turned on ${name}`)}>
              Turn on
            </Button>
          )}
          <Button variant="quiet" size="sm" disabled={pending ? "Sending." : false} onClick={() => void send(drop, () => `Dropped the request for ${name}`)}>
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
                  <Button variant="secondary" size="sm" onClick={() => void send([...argv, "--yes"], () => `Turned on ${name}`)}>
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
