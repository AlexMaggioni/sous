import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Run } from "../api/contract.ts";
import type { Selection } from "../pages/run.tsx";
import { Arrived, EndLine, Entry, LiveLine, type RowProps } from "./entry.tsx";
import { selMatches } from "./filter-bar.tsx";

// E's .msgs: the entries the selection keeps, then the end and live lines while nothing is
// selected. Decision 33: the list keeps to its foot while the reader is within 40 px of it. An
// entry that arrives while the thread shows fades in; the entries it opened with do not.

/** How near the foot, in px, the reader is still at the foot. */
const PINNED_PX = 40;

/** How long, in ms, an entry counts as just arrived: longer than style.css's fade of it. */
const ARRIVING_MS = 400;

/**
 * The thread of a run, under `selection`. `shown` tells it the thread shows: the pane is open, or a
 * phone's Thread tab is chosen. A list that is not drawn has no height to scroll by. `current`
 * tells it `run` was read as the page opened or after, and not on a visit before: a run the person
 * comes back to may show what the cache held until its read comes. Without it, the run is current.
 */
export function Thread({ run, selection, shown: drawn, current = true, onSelect, onHover }: RowProps & { selection: Selection; shown: boolean; current?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  // Each entry keeps its place in the whole thread as its key, so a filter moves no row's state.
  const shown = run.thread.map((entry, place) => ({ entry, place })).filter(({ entry }) => selMatches(entry, selection));
  const key = selection ? JSON.stringify(selection) : "";
  // The entries from `seen` on arrived after the first current read, so they fade in. The entries
  // that read holds were there as the page opened, so they show still, as does each entry before
  // that read. Once the thread has had no new entry for ARRIVING_MS, they count as seen, so a row
  // that shows again, as on the Thread tab or with no filter, does not fade in twice.
  const [seen, setSeen] = useState(current ? run.thread.length : undefined);
  if (seen === undefined && current) setSeen(run.thread.length);
  useEffect(() => {
    if (seen === undefined || seen >= run.thread.length) return;
    const timer = setTimeout(() => setSeen(run.thread.length), ARRIVING_MS);
    return () => clearTimeout(timer);
  }, [seen, run.thread.length]);

  // Showing the thread, as opening the pane or choosing the Thread tab, or changing the selection
  // goes to the foot.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !drawn) return;
    el.scrollTop = el.scrollHeight;
    pinned.current = true;
  }, [drawn, key, run.id]);

  // A new entry follows the foot only while the reader is there.
  useLayoutEffect(() => {
    const el = list.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [run.thread.length, run.holder?.now]);

  const onScroll = () => {
    const el = list.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight <= PINNED_PX;
  };

  return (
    <div className="msgs" ref={list} onScroll={onScroll}>
      {shown.map(({ entry, place }) => (
        <Arrived.Provider key={place} value={seen !== undefined && place >= seen}>
          <Entry run={run} entry={entry} onSelect={onSelect} onHover={onHover} />
        </Arrived.Provider>
      ))}
      {selection && shown.length === 0 ? (
        <p className="muted empty">Nothing on this {"from" in selection ? "route" : "member"} yet.</p>
      ) : null}
      {selection ? null : (
        <>
          <EndLine run={run} />
          <LiveLine run={run} onSelect={onSelect} onHover={onHover} />
        </>
      )}
    </div>
  );
}
