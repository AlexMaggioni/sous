import type { EventView, ExitView, RunView } from "@sous-run/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowIcon, ChatIcon, PanelIcon, WaitingIcon } from "../ui/icons.tsx";
import { visible } from "../visible.ts";
import { type Aim, RunBox } from "./box.tsx";
import { Arrived, EventRow, type RowProps } from "./events.tsx";
import { clipWhen, takenOf } from "./layout.ts";
import { allFrames, exitGroups, findEntry, inFilter, lastOf, lastPart, stepOfEntry, type ThreadFilter } from "./model.ts";
import { EntryAvatar, EntryName } from "./parts.tsx";

// The run's thread pane: its head, the filter bar while a step or an edge is selected, the list of
// the run's events, and the box. The rail shows in its place while the pane is folded. The list
// keeps to its foot while the reader is within 40 px of it, and an event that arrives while the
// thread shows fades in.

/** How near the foot, in px, the reader is still at the foot. */
const PINNED_PX = 40;
/** How long, in ms, an event counts as just arrived: longer than style.css's fade of it. */
const ARRIVING_MS = 400;

/** The seq of each question or approval event that waits now: the last of its kind for its entry. */
function openSeqs(run: RunView): Set<number> {
  const open = new Set<number>();
  for (const wait of run.waits) {
    // A helper's approval waits at the helper's frame path, which its event carries in helper (decision 116).
    const event = lastOf(run.events, (each) => each.kind === wait.kind && "entry" in each && (each.kind === "approval" && each.helper !== undefined ? each.helper : each.entry) === wait.entry);
    if (event) open.add(event.seq);
  }
  return open;
}

/** The exits of an arrow as the filter bar says them, each with its `when`, ending in a period. */
function exitsSaid(exits: readonly ExitView[]): string {
  const said = exits.map((exit) => (exit.when ? `${exit.name}: ${clipWhen(exit.when)}` : exit.name)).join("; ");
  return /[.!?\u2026]$/.test(said) ? said : `${said}.`;
}

/** The bar over a filtered thread: what it shows only, and Show all. */
function FilterBar({ run, filter, onSelect }: { run: RunView; filter: ThreadFilter; onSelect: (filter: ThreadFilter) => void }) {
  if (!filter) return null;
  const edge = "from" in filter ? filter : null;
  const group = edge ? allFrames(run.frame).flatMap(exitGroups).find((each) => each.key === `${edge.from}>${edge.to}`) : undefined;
  const taken = group ? takenOf(group.exits) : 0;
  return (
    <div className="filter">
      <div className="fl">
        {edge ? (
          <>
            <span>Only</span> <span className="mono">{lastPart(edge.from)}</span>{" "}
            <span className="arr">
              <ArrowIcon />
            </span>{" "}
            <span className="mono">{edge.to.startsWith("done:") ? "done" : lastPart(edge.to)}</span>
          </>
        ) : (
          <span>
            Only the step <span className="mono">{"step" in filter ? filter.step : ""}</span>
          </span>
        )}
        {" "}
        <button type="button" className="link" onClick={() => onSelect(null)}>
          Show all
        </button>
      </div>
      {group ? (
        <div className="fs">
          {exitsSaid(group.exits)}{" "}
          {taken === 0 ? "Not taken yet." : taken === 1 ? "Taken once." : `Taken ${taken} times.`}
        </div>
      ) : null}
    </div>
  );
}

/** The line of each entry at work, with what it does now and typing dots. */
function LiveLines({ run, onSelect, onHover }: RowProps) {
  if (run.status !== "running") return null;
  return run.at.map((path) => {
    const now = findEntry(run, path)?.entry.now;
    return (
      <div key={path} className="line live" onMouseEnter={() => onHover(stepOfEntry(path))} onMouseLeave={() => onHover(null)}>
        <span className="lic">
          <EntryAvatar run={run} entry={path} size={18} />
        </span>
        <div className="lt">
          <EntryName run={run} entry={path} onSelect={onSelect} /> is {visible(now || "working")}
        </div>
        <span className="typing" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </div>
    );
  });
}

/**
 * The run's events under `filter`. `shown` says the list shows: the pane is open, or a phone's
 * Thread tab is chosen. A list that is not drawn has no height to scroll by.
 */
function Thread({ run, filter, shown: drawn, onSelect, onHover }: RowProps & { filter: ThreadFilter; shown: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const shown: EventView[] = run.events.filter((event) => inFilter(event, filter));
  const open = openSeqs(run);
  const key = filter ? JSON.stringify(filter) : "";
  const last = run.events.at(-1)?.seq ?? 0;
  // The events after `seen` arrived while the page showed, so they fade in. Once no new one came
  // for ARRIVING_MS, they count as seen.
  const [seen, setSeen] = useState(last);
  useEffect(() => {
    if (seen >= last) return;
    const timer = setTimeout(() => setSeen(last), ARRIVING_MS);
    return () => clearTimeout(timer);
  }, [seen, last]);
  // Showing the thread, or changing the filter, goes to the foot.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !drawn) return;
    el.scrollTop = el.scrollHeight;
    pinned.current = true;
  }, [drawn, key, run.id]);
  // A new event follows the foot only while the reader is there.
  useLayoutEffect(() => {
    const el = list.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [last, run.at.length]);
  const onScroll = () => {
    const el = list.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight <= PINNED_PX;
  };
  return (
    <div className="msgs" ref={list} onScroll={onScroll}>
      {shown.map((event) => (
        <Arrived.Provider key={event.seq} value={event.seq > seen}>
          <EventRow run={run} event={event} open={open.has(event.seq)} onSelect={onSelect} onHover={onHover} />
        </Arrived.Provider>
      ))}
      {filter && shown.length === 0 ? <p className="muted empty">Nothing on this {"from" in filter ? "exit" : "step"} yet.</p> : null}
      {filter ? null : <LiveLines run={run} onSelect={onSelect} onHover={onHover} />}
    </div>
  );
}

export interface PaneProps extends RowProps {
  filter: ThreadFilter;
  aim: Aim | null;
  folded: boolean;
  /** Whether the thread shows: the pane is open, or on a phone the Thread tab is chosen. */
  shown: boolean;
  onFold: () => void;
}

/** The thread pane, and the rail style.css shows in its place while .pane-closed is set. */
export function Pane({ run, filter, aim, folded, shown, onFold, onSelect, onHover }: PaneProps) {
  const fold = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  // The button that folded or opened the pane hides with it, so focus moves to the other one.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (folded ? open : fold).current?.focus({ preventScroll: true });
  }, [folded]);
  const toggle = () => {
    moved.current = true;
    onFold();
  };
  const count = run.events.length;
  const wait = run.waits[0];
  return (
    <>
      <aside className="pane" id="pane" aria-label="Thread">
        <div className="pane-head">
          <h2>Thread</h2>
          <span className="n">{count}</span>
          <button type="button" ref={fold} className="icon-btn" aria-label="Fold the thread" title="Fold the thread" onClick={toggle}>
            <PanelIcon />
          </button>
        </div>
        <FilterBar run={run} filter={filter} onSelect={onSelect} />
        <Thread run={run} filter={filter} shown={shown} onSelect={onSelect} onHover={onHover} />
        <RunBox run={run} aim={aim} />
      </aside>
      <aside className="rail" aria-label="Thread, folded">
        <button type="button" ref={open} className="icon-btn" aria-label="Open the thread" title="Open the thread" onClick={toggle}>
          <PanelIcon />
        </button>
        <button type="button" className="rail-n" title={`${count} events`} onClick={toggle}>
          <ChatIcon />
          <span>{count}</span>
        </button>
        {wait ? (
          <button type="button" className="rail-needs" title={`${wait.entry} waits for you`} aria-label={`${wait.entry} waits for you`} onClick={toggle}>
            <WaitingIcon />
          </button>
        ) : null}
      </aside>
    </>
  );
}
