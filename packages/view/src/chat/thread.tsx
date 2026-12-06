import { useLayoutEffect, useRef } from "react";
import type { Run } from "../api/contract.ts";
import type { Selection } from "../pages/run.tsx";
import { EndLine, Entry, LiveLine, type RowProps } from "./entry.tsx";
import { selMatches } from "./filter-bar.tsx";

// E's .msgs: the entries the selection keeps, then the end and live lines while nothing is
// selected. Decision 33: the list keeps to its foot while the reader is within 40 px of it.

/** How near the foot, in px, the reader is still at the foot. */
const PINNED_PX = 40;

/** The thread of a run, under `selection`. `folded` tells it the pane opened again. */
export function Thread({ run, selection, folded, onSelect, onHover }: RowProps & { selection: Selection; folded: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  // Each entry keeps its place in the whole thread as its key, so a filter moves no row's state.
  const shown = run.thread.map((entry, place) => ({ entry, place })).filter(({ entry }) => selMatches(entry, selection));
  const key = selection ? JSON.stringify(selection) : "";

  // Opening the pane or changing the selection goes to the foot.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || folded) return;
    el.scrollTop = el.scrollHeight;
    pinned.current = true;
  }, [folded, key, run.id]);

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
        <Entry key={place} run={run} entry={entry} onSelect={onSelect} onHover={onHover} />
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
