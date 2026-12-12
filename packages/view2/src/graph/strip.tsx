import type { Run } from "../api/contract.ts";
import { NameAvatar, firstLine, lastSpoken, whoName } from "../chat/entry.tsx";
import { formatAgo, formatFull } from "../format.ts";
import { visible } from "../visible.ts";

// E's peek strip at the foot of the canvas while the thread is folded: the oldest open need, else
// the last message. A click opens the thread. Its time is plain text, since the strip is one button
// and RelativeTime is a button of its own.

function When({ at }: { at: string }) {
  return (
    <span className="when" title={formatFull(new Date(at))}>
      {formatAgo(new Date(at))}
    </span>
  );
}

/** The strip of a run, which opens the thread. A run with no need and no message shows none. */
export function Strip({ run, onOpen }: { run: Run; onOpen: () => void }) {
  const need = run.needs[0];
  if (need) {
    return (
      <button type="button" className="peek needs" onClick={onOpen}>
        <NameAvatar run={run} name={need.member} size={28} />
        <span className="pk">
          <span className="ph1">
            <b>{need.member}</b> {need.kind === "approval" ? "waits for your approval" : "asks you"}
            <When at={need.at} />
          </span>
          <span className="pt">
            {visible(firstLine(need.text))}
            {run.needs.length > 1 ? <span className="muted"> 1 of {run.needs.length}</span> : null}
          </span>
        </span>
        <span className="go">{need.kind === "approval" ? "Review" : "Answer"}</span>
      </button>
    );
  }
  const said = lastSpoken(run);
  if (!said) return null;
  return (
    <button type="button" className="peek" onClick={onOpen}>
      <NameAvatar run={run} name={said.from} size={28} />
      <span className="pk">
        <span className="ph1">
          <b>{whoName(said.from)}</b> to {said.everyone ? "everyone" : said.to.map(whoName).join(", ")}
          <When at={said.at} />
        </span>
        <span className="pt">{visible(firstLine(said.text))}</span>
      </span>
      <span className="go">Open the thread</span>
    </button>
  );
}
