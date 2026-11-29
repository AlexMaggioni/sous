// The messages a step call's turn read at its start, in the step's panel, in the order they were
// delivered. Each names its sender: the person, another agent's session by its label and the
// subagent of its program that sent it, or a child with what it reported. A child's result shows
// as JSON under its text. Texts and labels are words a run or an agent wrote, so each hidden
// character shows as its code.
import type { Delivery, Sender } from "../../api/contract.ts";
import { visible, visibleLines } from "../../visible.ts";

const REPORTED: Record<Extract<Sender, { kind: "child" }>["event"], string> = { done: "done", failed: "failed", asked: "asked the person" };

/** Who sent a message, such as "From lead, subagent task-7" or "From child tests-1, done". */
function senderText(from: Sender): string {
  if (from.kind === "person") return "From you";
  if (from.kind === "child") return `From child ${visible(from.session)}, ${REPORTED[from.event]}`;
  return `From ${visible(from.session)}${from.subagent === undefined ? "" : `, subagent ${visible(from.subagent)}`}`;
}

/** The list of the messages a step call's turn read. */
export function Deliveries({ deliveries }: { deliveries: readonly Delivery[] }) {
  return (
    <ol aria-label="Messages" className="m-0 flex list-none flex-col gap-3 p-0 text-xs">
      {deliveries.map((message) => (
        <li key={message.id} className="min-w-0">
          <div className="font-medium">{senderText(message.from)}</div>
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{visibleLines(message.text)}</p>
          {message.result !== undefined && <code className="mt-1 block font-mono text-muted [overflow-wrap:anywhere]">{visible(JSON.stringify(message.result))}</code>}
        </li>
      ))}
    </ol>
  );
}
