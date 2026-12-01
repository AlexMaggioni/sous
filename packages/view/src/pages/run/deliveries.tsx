// The messages a step call's turn read at its start, in the step's panel, in the order they were
// delivered. Each names its sender: the person, another agent's session by its label and the
// subagent of its program that sent it, by its type and id, or a child with what it reported. A
// child's result shows as JSON under its text. The session's last call also lists the messages no
// turn read. Those no turn can read any more, once the run is over or for a child's message its
// parent had not read when the parent's step ended, are each marked read by no turn. The others
// are each marked not read yet, since the session's next send may read them.
// Texts and labels are words a run or an agent wrote, so each hidden character shows as its code.
import type { Delivery, Sender } from "../../api/contract.ts";
import { visible, visibleLines } from "../../visible.ts";

const REPORTED: Record<Extract<Sender, { kind: "child" }>["event"], string> = { done: "done", failed: "failed", asked: "asked the person" };

/** Who sent a message, such as "From lead, subagent Explore task-7" or "From child tests-1, done". */
function senderText(from: Sender): string {
  if (from.kind === "person") return "From you";
  if (from.kind === "child") return `From child ${visible(from.session)}, ${REPORTED[from.event]}`;
  const subagent = from.subagent === undefined ? "" : `, subagent ${from.subagentType === undefined ? "" : `${visible(from.subagentType)} `}${visible(from.subagent)}`;
  return `From ${visible(from.session)}${subagent}`;
}

/** The list of the messages a step call's turn read, or with `unread`, of those no turn read and
 *  none can, or with `waiting`, of those no turn has read yet. */
export function Deliveries({ deliveries, unread = false, waiting = false }: { deliveries: readonly Delivery[]; unread?: boolean; waiting?: boolean }) {
  const mark = unread ? "Read by no turn" : waiting ? "Not read yet" : undefined;
  return (
    <ol aria-label={unread ? "Messages no turn read" : waiting ? "Waiting for a turn" : "Messages"} className="m-0 flex list-none flex-col gap-3 p-0 text-xs">
      {deliveries.map((message) => (
        <li key={message.id} className="min-w-0">
          <div className="font-medium">{senderText(message.from)}</div>
          {mark && <div className="text-muted">{mark}</div>}
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{visibleLines(message.text)}</p>
          {message.result !== undefined && <code className="mt-1 block font-mono text-muted [overflow-wrap:anywhere]">{visible(JSON.stringify(message.result))}</code>}
        </li>
      ))}
    </ol>
  );
}
