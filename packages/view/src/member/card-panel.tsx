import { Drawer } from "@base-ui/react/drawer";
import { Popover } from "@base-ui/react/popover";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { focusQuiet } from "../ui/panel.ts";
import { PHONE, useMedia } from "../ui/use-media.ts";

// The frame of a card on a graph, a run's or a workflow's. Above 760 wide the card is a Popover
// beside its graph node. When the canvas has no room beside the node, it goes under the node and
// moves up as far as it must to stay inside the canvas, as E's place() keeps it in the window. At
// 760 or less it is a Drawer from the bottom. Only Escape, or a swipe on a phone, dismisses it
// from outside: a click outside it, such as on another node, selects that instead. The card's
// first button or link takes focus when it opens, with no scroll. A card that `enter`s grows in
// as it opens (style.css .pop.enter): Base UI plays no open transition for a popup that mounts open.

/**
 * The graph node of `id`, a .react-flow__node with that data-id, else the canvas. A session has no
 * graph, so a card there, such as a helper's opened from the thread, sits beside its solo card.
 */
function nodeOf(id: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>("#canvas .react-flow__node");
  return [...nodes].find((node) => node.dataset.id === id) ?? document.getElementById("canvas") ?? document.querySelector<HTMLElement>("#canvas-wrap .solo");
}

/** The control of the graph node `id`: its button, else the node, else the canvas. */
export function controlOf(id: string): HTMLElement | null {
  const node = nodeOf(id);
  return node?.querySelector<HTMLElement>("button") ?? node;
}

/** Where a card sits: the node it is beside, the #canvas-wrap that bounds it, and whether it is a phone's Drawer. */
export interface CardPlace {
  anchor: HTMLElement | null;
  boundary: HTMLElement | null;
  phone: boolean;
}

/**
 * The place of the card of the graph node `id`. The node and the canvas come from the graph, which
 * may draw after the card. Each render, as when a run reads again each second, finds them again.
 */
export function useCardPlace(id: string): CardPlace {
  const phone = useMedia(PHONE);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [boundary, setBoundary] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = nodeOf(id);
    if (node !== anchor) setAnchor(node);
    const wrap = document.getElementById("canvas-wrap");
    if (wrap !== boundary) setBoundary(wrap);
  });
  return { anchor, boundary, phone };
}

/**
 * The card's own style beside a node. The card is no taller than the canvas has room for, and
 * scrolls when its content is taller.
 */
const CARD = { position: "static", maxHeight: "var(--available-height)", overflowY: "auto" } as const;

/**
 * The card's frame at `place`, which `titleId` names. `onDismiss` runs on Escape, or on a swipe on a
 * phone. With `enter`, the default, it grows in as it opens. A card that shows as its page opens
 * passes false, so it shows still.
 */
export function CardPanel(props: { place: CardPlace; className: string; titleId: string; enter?: boolean; onDismiss: () => void; children: ReactNode }) {
  const { place, titleId, enter = true, onDismiss, children } = props;
  const className = enter ? `${props.className} enter` : props.className;
  const popup = useRef<HTMLDivElement>(null);
  const first = focusQuiet(() => popup.current?.querySelector<HTMLElement>("button, a"));

  if (place.phone) {
    return (
      <Drawer.Root open onOpenChange={(open) => (open ? undefined : onDismiss())} swipeDirection="down">
        <Drawer.Portal>
          <Drawer.Backdrop className="sheet-scrim" />
          <Drawer.Viewport>
            <Drawer.Popup ref={popup} className={className} aria-labelledby={titleId} initialFocus={first} finalFocus={false}>
              {children}
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    );
  }
  return (
    // Only Escape closes the card. A click outside it, such as on another node, selects that instead.
    <Popover.Root open modal={false} onOpenChange={(open, details) => (open || details.reason !== "escape-key" ? undefined : onDismiss())}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={place.anchor}
          side="right"
          align="start"
          sideOffset={12}
          collisionBoundary={place.boundary ?? "clipping-ancestors"}
          collisionPadding={8}
          collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "end" }}
          sticky
          positionMethod="fixed"
          style={{ zIndex: 40 }}
        >
          {/* style.css makes .pop fixed. Here the positioner places it, so the popup stays in its flow. */}
          <Popover.Popup ref={popup} className={className} style={CARD} aria-labelledby={titleId} initialFocus={first} finalFocus={false}>
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
