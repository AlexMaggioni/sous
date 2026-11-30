// A step's activity, one line per event with its time and kind, as the mock's feed. Five or more
// tool calls in a row fold into one line, and a long feed shows its last 50 lines first. A line
// that arrives while the feed shows rises in. The lines there when it opened don't move. The lines
// of a subagent the program started show together, set in under its name.
import { useState } from "react";
import type { Activity, Subagent } from "../../api/contract.ts";
import { clock, plural } from "../../format.ts";
import { Button } from "../../ui/button.tsx";
import { Fold } from "../../ui/fold.tsx";
import { StatusIcon } from "../../ui/status-icon.tsx";
import { visible, visibleLines } from "../../visible.ts";
import { foldActivity, linesOf, skipLines, type ActivityItem } from "./activity-fold.ts";
import { subagentName } from "./subagents.tsx";

/** Lines past this many wait behind "Show N earlier lines". Each line of a subagent's group counts. */
const LIMIT = 50;

const KIND: Record<Activity["kind"], string> = {
  prompt: "prompt",
  text: "says",
  tool: "tool",
  "tool-result": "result",
  command: "command",
  output: "output",
  error: "error",
  note: "note",
};

/** The class of what arrived after the feed opened. */
const ARRIVED = "animate-arrive";

// What an agent says and what its tools return can quote outside text, so each hidden character
// shows as its code, as in sous show and sous log.
function Line({ line, since }: { line: Activity; since: number }) {
  const tone = line.kind === "error" ? "text-fail" : line.kind === "text" || line.kind === "note" ? "text-fg" : "text-muted";
  return (
    <div className={`grid grid-cols-[64px_56px_minmax(0,1fr)] gap-2 py-0.5 max-[699px]:grid-cols-[56px_minmax(0,1fr)] ${tone} ${line.seq > since ? ARRIVED : ""}`}>
      <time dateTime={line.at} className="font-mono text-xs leading-5 text-muted tabular-nums max-[699px]:hidden">
        {clock(line.at)}
      </time>
      <span className="text-xs leading-5 text-muted">{KIND[line.kind]}</span>
      {line.kind === "tool" ? (
        <span className="min-w-0 leading-5 [overflow-wrap:anywhere]">
          <span className="font-mono text-xs font-medium text-fg">{visible(line.tool ?? "tool")}</span> <code className="font-mono text-xs">{visibleLines(line.text)}</code>
        </span>
      ) : (
        <span className={`min-w-0 leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] ${line.kind === "text" || line.kind === "note" || line.kind === "error" ? "" : "font-mono text-xs"}`}>{visibleLines(line.text)}</span>
      )}
    </div>
  );
}

const itemKey = (item: ActivityItem) => (item.t === "line" ? item.line.seq : item.t === "tools" ? `tools-${item.lines[0]!.seq}` : `subagent-${item.id}`);

function Item({ item, since, subagents }: { item: ActivityItem; since: number; subagents: readonly Subagent[] | undefined }) {
  if (item.t === "line") return <Line line={item.line} since={since} />;
  if (item.t === "subagent") {
    const name = subagentName(item.id, subagents);
    return (
      <div role="group" aria-label={`Activity of subagent ${name}`} className="my-1 border-l border-line pl-3">
        <p className="py-0.5 text-xs text-muted">Subagent {visible(name)}</p>
        {item.items.map((inner) => (
          <Item key={itemKey(inner)} item={inner} since={since} subagents={subagents} />
        ))}
      </div>
    );
  }
  return (
    <div className={`py-0.5 ${item.lines[0]!.seq > since ? ARRIVED : ""}`}>
      <Fold title={<span className="text-xs font-normal text-muted">{visible(item.summary)}</span>}>
        <div className="pl-5">
          {item.lines.map((line) => (
            <Line key={line.seq} line={line} since={since} />
          ))}
        </div>
      </Fold>
    </div>
  );
}

/**
 * The feed of one step call, oldest first. `live` keeps the last run of tool calls open and ends
 * the feed with "Working". `empty` says why there is nothing yet. `subagents` names the groups.
 */
export function ActivityList({ activity, live, empty = "No activity.", subagents }: { activity: readonly Activity[]; live: boolean; empty?: string; subagents?: readonly Subagent[] }) {
  const [all, setAll] = useState(false);
  // The last line there when the feed opened. Key the feed by its call, so another call starts again.
  const [since] = useState(() => activity.reduce((max, line) => Math.max(max, line.seq), -Infinity));
  const items = foldActivity(activity, live);
  const lines = items.reduce((sum, item) => sum + linesOf(item), 0);
  const hidden = all ? 0 : Math.max(0, lines - LIMIT);
  if (items.length === 0 && !live) return <p className="text-xs text-muted">{empty}</p>;
  return (
    <div className="max-w-[900px]">
      {hidden > 0 && (
        <Button variant="quiet" size="sm" className="mb-1" onClick={() => setAll(true)}>
          Show {plural(hidden, "earlier line")}
        </Button>
      )}
      {skipLines(items, hidden).map((item) => (
        <Item key={itemKey(item)} item={item} since={since} subagents={subagents} />
      ))}
      {items.length === 0 && <p className="text-xs text-muted">{empty}</p>}
      {live && (
        <div className="flex items-center gap-2 py-1 text-xs text-muted">
          <StatusIcon status="running" label={false} size={12} />
          Working
        </div>
      )}
    </div>
  );
}
