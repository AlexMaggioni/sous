import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { SousError } from "../api/client.ts";
import type { Run } from "../api/contract.ts";
import { EACH_SECOND, runQuery, useDiscarding } from "../api/queries.ts";
import { Pane } from "../chat/pane.tsx";
import { Strip } from "../graph/strip.tsx";
import { TeamGraph } from "../graph/team-graph.tsx";
import { MemberCard } from "../member/card.tsx";
import { PHONE, useMedia } from "../ui/use-media.ts";
import { RunHead } from "./run-head.tsx";
import { SoloCard } from "./solo-card.tsx";

// E's pageRun: the run head, the canvas with the team graph or a session's solo card, the strip,
// and the thread pane beside it.

/** The search of /runs/$id (DESIGN.md section 2): a route filter, or a member filter with the card closed. */
export interface RunSearch {
  from?: string;
  to?: string;
  member?: string;
}

/** What the graph and the thread show only: one member, or one route. */
export type Selection = { member: string } | { from: string; to: string } | null;

/** What a hover on a thread row lights: its route, or its members. */
export type Lit = { from: string; to: string } | { members: string[] } | null;

/** The phone tab the run view shows, Team or Thread. */
export type RunTab = "team" | "thread";

/** A card's Message: the member the box writes to, and a count that changes with each click. */
export interface Aim {
  member: string;
  n: number;
}

/**
 * What a click inside the canvas leaves alone: a node, a route, the open card, or any other button,
 * which acts on its own, as E's click handler returns on an earlier match.
 */
const ON_GRAPH = ".react-flow__node, .elabel, .hit, .route-stop, .pop, button";

/** True when `name` is a member of the run's team, not done, person or a helper. */
function isMember(run: Run, name: string): boolean {
  return run.members.some((member) => member.name === name);
}

/**
 * What the thread shows only. A member's card filters by that member. The card of done, person or
 * a helper filters nothing, since E clears the selection when it opens one (W2).
 */
function selectionOf(run: Run, member: string | undefined, search: RunSearch): Selection {
  if (member) return isMember(run, member) ? { member } : null;
  if (search.member) return { member: search.member };
  if (search.from && search.to) return { from: search.from, to: search.to };
  return null;
}

/**
 * The run page of /runs/$id, and of /runs/$id/$member with that member's card open. `visited` is
 * when the visit started, in Date.now's milliseconds, as the route's loader noted it before its
 * read.
 */
export function RunPage({ id, member, search, visited }: { id: string; member?: string; search: RunSearch; visited: number }) {
  // A run whose discard is posted is read no more (useDiscarding).
  const discarding = useDiscarding(id);
  const run = useQuery(discarding ? { ...runQuery(id), refetchInterval: false } : runQuery(id));
  // The run is current once its answer is at most a second older than the visit, as the loader
  // reads it again when it is older then (router.tsx preload), and keeps it when it is not. An
  // older answer is the one the cache kept from a visit before, so the thread fades in none of
  // what the next read adds (Thread's `current`).
  const current = run.dataUpdatedAt >= visited - EACH_SECOND;
  const navigate = useNavigate();
  // The fold is not kept across visits (Q17).
  const [folded, setFolded] = useState(false);
  // Once folded, the pane slides in as it opens again (style.css .pane-reopened). As the page
  // opens it shows still.
  const [wasFolded, setWasFolded] = useState(false);
  if (folded && !wasFolded) setWasFolded(true);
  // The card the page opened with shows still. Once the route's member changes, each card that
  // opens grows in.
  const [openedWith, setOpenedWith] = useState(member);
  if (openedWith !== undefined && member !== openedWith) setOpenedWith(undefined);
  // The tab starts on Team and keeps through the run's own routes. A new run is a new RunPage
  // (router.tsx keys it by its id), so it starts on Team again, as E's render resets it.
  const [tab, setTab] = useState<RunTab>("team");
  const phone = useMedia(PHONE);
  // The thread shows on a phone's Thread tab, and elsewhere while the pane is not folded.
  const threadShown = phone ? tab === "thread" : !folded;
  const [lit, setLit] = useState<Lit>(null);
  const [aim, setAim] = useState<Aim | null>(null);
  // The box takes focus once the thread the strip opened shows (W4).
  const focusBox = useRef(false);
  useEffect(() => {
    if (!threadShown || !focusBox.current) return;
    focusBox.current = false;
    document.querySelector<HTMLElement>("#composer textarea")?.focus({ preventScroll: true });
  });

  const shown = run.data;
  const selection = shown ? selectionOf(shown, member, search) : null;
  // Each selection replaces the history entry, so Back leaves the run page (decision 24).
  const select = (next: Selection) => {
    if (!shown) return;
    // A card's route has no search: a member's card filters by it, and E clears the filter when the
    // card of done, person or a helper opens.
    if (next && "member" in next) void navigate({ to: "/runs/$id/$member", params: { id, member: next.member }, search: {}, replace: true });
    else void navigate({ to: "/runs/$id", params: { id }, search: next ?? {}, replace: true });
  };
  /** Closes the card. A member's card clears its filter with it, and no other card has one. */
  const closeCard = () => select(null);

  // E's Escape order: the open menu, then the card, then the filter. A menu or a card closes on
  // Escape itself and marks the event, so this window listener, which hears it after them, clears
  // the filter only when nothing else took the Escape.
  const escape = useRef<() => void>(() => undefined);
  escape.current = () => {
    if (!member && selection) select(null);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      escape.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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

  /**
   * E's openThread: the pane unfolds, on the phone's Thread tab, so the thread shows at either width
   * and after a resize. It goes to its foot as it shows (Thread's `shown`). With `focus`, as the
   * strip's action, the box takes focus too, with no scroll.
   */
  const openThread = (focus: boolean) => {
    focusBox.current = focus;
    setFolded(false);
    setTab("thread");
  };
  const session = shown.size === "session";
  /**
   * E's message action: the box writes to `name`, or goes back to its answer when `name` holds the
   * oldest need. On a team the card closes and the thread keeps the member's filter, as E's hidePop.
   */
  const message = (name: string) => {
    setAim((was) => ({ member: name, n: (was?.n ?? 0) + 1 }));
    if (!session) void navigate({ to: "/runs/$id", params: { id }, search: { member: name }, replace: true });
    openThread(true);
  };
  /** E's click on the empty canvas: anything but a node, a route or the open card clears the selection. */
  const onCanvas = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest(ON_GRAPH)) return;
    select(null);
  };
  return (
    <div className={`runview${folded ? " pane-closed" : ""}${wasFolded ? " pane-reopened" : ""} tab-${tab}`} id="runview">
      <section className="stage">
        <RunHead run={shown} tab={tab} onTab={setTab} />
        <div className="canvas-wrap" id="canvas-wrap">
          {session ? (
            <div className="canvas">
              <SoloCard run={shown} onMessage={message} />
            </div>
          ) : (
            <>
              <div className="canvas" id="canvas" onClick={onCanvas}>
                <TeamGraph run={shown} selection={member ? { member } : selection} lit={lit} onSelect={select} />
              </div>
              <div className="canvas-hint">Click a member or an arrow to read only its messages.</div>
            </>
          )}
          <Strip run={shown} onOpen={() => openThread(true)} />
        </div>
      </section>
      <div className="pane-slot" id="pane-slot">
        <Pane run={shown} selection={selection} aim={aim} folded={folded} shown={threadShown} current={current} onFold={() => setFolded((was) => !was)} onSelect={select} onHover={setLit} />
      </div>
      {member ? <MemberCard run={shown} member={member} enter={openedWith === undefined} onClose={closeCard} onOpenThread={openThread} onMessage={message} /> : null}
    </div>
  );
}
