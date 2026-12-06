import { useEffect, useRef } from "react";
import type { Run } from "../api/contract.ts";
import type { Aim, Lit, Selection } from "../pages/run.tsx";
import { ChatIcon, PanelIcon, WaitingIcon } from "../ui/icons.tsx";
import { Box } from "./box.tsx";
import { NameAvatar } from "./entry.tsx";
import { FilterBar } from "./filter-bar.tsx";
import { Thread } from "./thread.tsx";

// E's thread pane and its folded rail (DESIGN.md section 6). The pane holds the filter bar, the
// thread and the box. The rail shows in its place while .pane-closed is set; the box stays mounted,
// so a fold keeps its text.

export interface PaneProps {
  run: Run;
  /** The member or route the thread shows only. */
  selection: Selection;
  /** The member a card's Message last aimed the box at. */
  aim: Aim | null;
  folded: boolean;
  /**
   * Whether the thread shows: the pane is open, or on a phone the Thread tab is chosen. Each time
   * it starts to show, the thread goes to its foot, as E's scrollMsgs. Without it, the thread shows
   * while the pane is not folded.
   */
  shown?: boolean;
  /** Whether `run` was read as the page opened or after, as Thread's `current`. Without it, it was. */
  current?: boolean;
  /** Folds the pane to its rail, or opens it again. */
  onFold: () => void;
  onSelect: (selection: Selection) => void;
  onHover: (lit: Lit) => void;
}

/** E's speakers: the last three names that spoke, newest first, without the person. */
function speakersOf(run: Run): string[] {
  const names: string[] = [];
  for (const entry of [...run.thread].reverse()) {
    if (!("from" in entry) || entry.from === "person" || names.includes(entry.from)) continue;
    names.push(entry.from);
    if (names.length === 3) break;
  }
  return names;
}

/** E's paneHtml: the pane, and the rail style.css shows in its place while .pane-closed is set. */
export function Pane({ run, selection, aim, folded, shown = !folded, current = true, onFold, onSelect, onHover }: PaneProps) {
  const fold = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);

  // The button that folded or opened the pane hides with it, so focus moves to the other one, with
  // no scroll (DESIGN.md section 5, Panels). The rail's count and needs buttons open it the same way.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (folded ? open : fold).current?.focus({ preventScroll: true });
  }, [folded]);

  const toggle = () => {
    moved.current = true;
    onFold();
  };
  const count = run.thread.length;
  const need = run.needs[0];
  const members = new Set(run.members.map((member) => member.name));
  // E's whoAttr: a helper's avatar opens its card, a member's selects it, and any other opens the pane.
  const pick = (name: string) => {
    const helper = run.helpers.find((each) => each.name === name);
    if (helper) onSelect({ member: helper.id });
    else if (members.has(name) && name !== "overseer") onSelect({ member: name });
    else onFold();
  };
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
        <FilterBar run={run} selection={selection} onSelect={onSelect} />
        <Thread run={run} selection={selection} shown={shown} current={current} onSelect={onSelect} onHover={onHover} />
        <Box run={run} aim={aim} />
      </aside>
      <aside className="rail" aria-label="Thread, folded">
        <button type="button" ref={open} className="icon-btn" aria-label="Open the thread" title="Open the thread" onClick={toggle}>
          <PanelIcon />
        </button>
        <button type="button" className="rail-n" title={`${count} messages`} onClick={toggle}>
          <ChatIcon />
          <span>{count}</span>
        </button>
        {need ? (
          <button type="button" className="rail-needs" title={`${need.member} waits for you`} aria-label={`${need.member} waits for you`} onClick={toggle}>
            <WaitingIcon />
          </button>
        ) : null}
        <div className="rail-avs">
          {speakersOf(run).map((name) => (
            <button
              key={name}
              type="button"
              title={name}
              aria-label={name}
              onClick={() => pick(name)}
            >
              <NameAvatar run={run} name={name} size={24} />
            </button>
          ))}
        </div>
      </aside>
    </>
  );
}
