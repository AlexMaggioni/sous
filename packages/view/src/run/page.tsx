import { type RunView, SousError } from "@sous-run/sdk";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { runViewQuery, useDiscarding } from "../api/run-queries.ts";
import { PHONE, useMedia } from "../ui/use-media.ts";
import { visible } from "../visible.ts";
import type { Aim } from "./box.tsx";
import { RunGraph } from "./graph.tsx";
import { RunHead, type RunTab } from "./head.tsx";
import { findStep, lastOf, type ThreadFilter } from "./model.ts";
import { EntryAvatar } from "./parts.tsx";
import { StepPanel } from "./step-panel.tsx";
import { Pane } from "./thread.tsx";

// The run page of /runs/$id: the run's head, the canvas with its graph of steps and exits, the
// strip, the thread pane beside it, and the panel of the selected step. The search names the
// selection: ?step=<key> opens a step's panel and shows its events only, and ?from and ?to show an
// edge's events only.

/** The search of /runs/$id. */
export interface RunSearch {
  step?: string;
  from?: string;
  to?: string;
}

/** What a click inside the canvas leaves alone: a box, an edge, the open panel, or any button. */
const ON_GRAPH = ".react-flow__node, .elabel, .hit, .pop, button";

/** The filter the search names. */
function filterOf(search: RunSearch): ThreadFilter {
  if (search.step) return { step: search.step };
  if (search.from && search.to) return { from: search.from, to: search.to };
  return null;
}

/** The first line with any text, less the Markdown marks of a heading, quote or list item, bold and code. */
const firstLine = (text: string) =>
  (text.split("\n").find((line) => line.trim()) ?? "")
    .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, "")
    .replace(/\*\*|`/g, "");

/**
 * The strip at the foot of the canvas while the thread is folded: what waits, else the last
 * handoff. sous's own question reads "sous asks about <entry>:" (decision 107).
 */
function Strip({ run, onOpen }: { run: RunView; onOpen: () => void }) {
  const wait = run.waits[0];
  if (wait) {
    return (
      <button type="button" className="peek needs" onClick={onOpen}>
        <EntryAvatar run={run} entry={wait.entry} size={28} />
        <span className="pk">
          <span className="ph1">
            {wait.from === "sous" ? (
              <span className="asks-h">
                sous asks about <b className="mono">{wait.entry}</b>:
              </span>
            ) : (
              <>
                <b className="mono">{wait.entry}</b> {wait.kind === "approval" ? "waits for your approval" : "asks you"}
              </>
            )}
          </span>
          <span className="pt">
            {visible(firstLine(wait.text))}
            {run.waits.length > 1 ? <span className="muted"> 1 of {run.waits.length}</span> : null}
          </span>
        </span>
        <span className="go">{wait.kind === "approval" ? "Review" : "Answer"}</span>
      </button>
    );
  }
  const handoff = lastOf(run.events, (event) => event.kind === "handoff");
  if (handoff?.kind !== "handoff") return null;
  return (
    <button type="button" className="peek" onClick={onOpen}>
      <EntryAvatar run={run} entry={handoff.entry} size={28} />
      <span className="pk">
        <span className="ph1">
          <b className="mono">{handoff.entry}</b> handed off to {handoff.to}
        </span>
        <span className="pt">{visible(firstLine(handoff.message))}</span>
      </span>
      <span className="go">Open the thread</span>
    </button>
  );
}

/** The run page. A new run is a new RunPage, as the route keys it by the run's id. */
export function RunPage({ id, search }: { id: string; search: RunSearch }) {
  // A run whose discard is sent is read no more.
  const discarding = useDiscarding(id);
  const run = useQuery(discarding ? { ...runViewQuery(id), refetchInterval: false } : runViewQuery(id));
  const navigate = useNavigate();
  const [folded, setFolded] = useState(false);
  const [tab, setTab] = useState<RunTab>("team");
  const phone = useMedia(PHONE);
  const threadShown = phone ? tab === "thread" : !folded;
  const [lit, setLit] = useState<string | null>(null);
  const [aim, setAim] = useState<Aim | null>(null);
  // The panel the page opened with shows still. Each panel that opens after it grows in.
  const [openedWith, setOpenedWith] = useState(search.step);
  if (openedWith !== undefined && search.step !== openedWith) setOpenedWith(undefined);
  // The box takes focus once the thread a Message or the strip opened shows.
  const focusBox = useRef(false);
  useEffect(() => {
    if (!threadShown || !focusBox.current) return;
    focusBox.current = false;
    document.querySelector<HTMLElement>("#composer textarea")?.focus({ preventScroll: true });
  });

  const filter = filterOf(search);
  // Each selection replaces the history entry, so Back leaves the run page.
  const select = useCallback(
    (next: ThreadFilter) => void navigate({ to: "/runs/$id", params: { id }, search: next ?? {}, replace: true }),
    [navigate, id],
  );
  // Escape clears the selection, once the open panel or a menu, which hear it first, left it alone.
  const escape = useRef<() => void>(() => undefined);
  escape.current = () => {
    if (filter) select(null);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      escape.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shown = run.data;
  if (!shown) {
    if (!(run.error instanceof SousError)) return null;
    return (
      <div className="scroll">
        <div className="page">
          <h1>No such run</h1>
          <p className="muted">{run.error.message}</p>
        </div>
      </div>
    );
  }

  const openThread = (focus: boolean) => {
    focusBox.current = focus;
    setFolded(false);
    setTab("thread");
  };
  const message = (entry: string) => {
    setAim((was) => ({ entry, n: (was?.n ?? 0) + 1 }));
    openThread(true);
  };
  const onCanvas = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest(ON_GRAPH)) return;
    select(null);
  };
  const found = search.step ? findStep(shown, search.step) : undefined;
  // A helper's step sits in the helper's box, which the panel opens beside.
  const anchor = found && search.step ? (found.frame.kind === "helper" ? `helper:${found.frame.path}` : search.step) : "";

  return (
    <div className={`runview${folded ? " pane-closed" : ""} tab-${tab}`} id="runview">
      <section className="stage">
        <RunHead run={shown} tab={tab} onTab={setTab} />
        <div className="canvas-wrap" id="canvas-wrap">
          <div className="canvas" id="canvas" onClick={onCanvas}>
            <RunGraph run={shown} selection={filter} lit={lit} onSelect={select} />
          </div>
          <div className="canvas-hint">Click a step or an exit to read only its events.</div>
          <Strip run={shown} onOpen={() => openThread(true)} />
        </div>
      </section>
      <div className="pane-slot" id="pane-slot">
        <Pane
          run={shown}
          filter={filter}
          aim={aim}
          folded={folded}
          shown={threadShown}
          onFold={() => setFolded((was) => !was)}
          onSelect={select}
          onHover={setLit}
        />
      </div>
      {found ? <StepPanel run={shown} found={found} anchor={anchor} enter={openedWith === undefined} onClose={() => select(null)} onMessage={message} /> : null}
    </div>
  );
}
