import type { Edge, EdgeProps } from "@xyflow/react";
import { RunIcon } from "../ui/icons.tsx";

// An arrow on the team graph, as E's graph() draws it. The path comes from layoutTeam in E's
// coordinates, so the edge moves it by the layout's origin, and React Flow's own positions go
// unused. RouteStops gives each route its one tab stop "Route a to b": its label button, or for a
// route with no label a hidden stop whose focus shows on the arrow as E's .on.

/** E's four arrowheads: plain, taken, last and ask. */
export type Marker = "ah" | "ah-taken" | "ah-last" | "ah-ask";

/** A route's label: its command or "approval", the fail icon, and the count. */
export interface RouteLabel {
  /** The middle of the label, in the graph's pixels. */
  x: number;
  y: number;
  run?: string;
  approval: boolean;
  failLast: boolean;
  count: number;
}

export type RouteEdgeData = {
  /** E's d, in E's coordinates. */
  path: string;
  /** Where E's coordinate 0, 0 sits in the graph. */
  origin: { x: number; y: number };
  /** The route, from>to. None for a helper's edge, which nothing selects. */
  route?: { from: string; to: string };
  /** E's state class: ask, idle-person, last, taken or helper, or none. */
  state?: "ask" | "idle-person" | "last" | "taken" | "helper";
  /** A helper's edge has no arrowhead. */
  marker?: Marker;
  label?: RouteLabel;
  /** The selection names this route (E's .on). */
  on: boolean;
  /** A hovered thread row names this route (E's .hl). */
  hl: boolean;
  /** The route's hidden stop has focus, which shows as E's .on. */
  focus: boolean;
  onClick?: () => void;
};

export type RouteEdgeType = Edge<RouteEdgeData, "route">;

/** The marker of an edge's state, as E picks it. */
export function markerOf(state: RouteEdgeData["state"]): Marker {
  if (state === "ask") return "ah-ask";
  if (state === "last") return "ah-last";
  if (state === "taken") return "ah-taken";
  return "ah";
}

/** E's markers, one per arrowhead color. */
const MARKERS: Array<[Marker, string]> = [
  ["ah", "var(--edge)"],
  ["ah-taken", "var(--icon-muted)"],
  ["ah-last", "var(--text)"],
  ["ah-ask", "var(--needs)"],
];

/** E's <defs> of the four arrowheads, which each edge's marker-end names. */
export function Markers() {
  return (
    <svg className="markers" width="0" height="0" aria-hidden="true">
      <defs>
        {MARKERS.map(([id, color]) => (
          <marker key={id} id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1 1.5L9 5 1 8.5z" style={{ fill: color }} />
          </marker>
        ))}
      </defs>
    </svg>
  );
}

/**
 * Text that a screen reader reads and the page does not show. `style.css` is E's and has no such
 * class.
 */
const HIDDEN = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

/** The inside of E's .elabel. */
function LabelInside({ label }: { label: RouteLabel }) {
  return (
    <>
      {label.run ? <span className="cmd">{label.run}</span> : label.approval ? <span className="appr">approval</span> : null}
      {label.failLast ? (
        <span className="fail" title="The last attempt failed">
          <RunIcon status="failed" />
        </span>
      ) : null}
      {label.count ? (
        <span className="cnt" title={`Taken ${label.count} ${label.count === 1 ? "time" : "times"}`}>
          {label.count}
        </span>
      ) : null}
    </>
  );
}

/**
 * A label's name: the route, then what the label shows, such as "Route implementer to reviewer,
 * pnpm test, taken 2 times". E's aria-label named only the route, which axe's
 * label-content-name-mismatch refuses, since the name must hold the label's visible words.
 */
function labelName(route: { from: string; to: string }, label: RouteLabel): string {
  const parts = [`Route ${route.from} to ${route.to}`];
  if (label.run) parts.push(label.run);
  else if (label.approval) parts.push("approval");
  if (label.failLast) parts.push("the last attempt failed");
  if (label.count) parts.push(`taken ${label.count} ${label.count === 1 ? "time" : "times"}`);
  return parts.join(", ");
}

/** True when a route's label shows anything: a command, "approval", the fail icon or a count. */
function hasLabel(label: RouteLabel | undefined): boolean {
  return !!label && !!(label.run || label.approval || label.failLast || label.count);
}

/** An edge of the team graph: E's .e path and its .hit path. */
export function RouteEdge({ id, data }: EdgeProps<RouteEdgeType>) {
  if (!data) return null;
  const { path, origin, route, state, on, hl, focus, onClick } = data;
  const cls = ["e", ...(state ? [state] : []), ...(on ? ["on"] : []), ...(hl ? ["hl"] : []), ...(focus ? ["focus"] : [])].join(" ");
  return (
    <g transform={`translate(${origin.x} ${origin.y})`}>
      <path className={cls} data-key={id} d={path} markerEnd={data.marker ? `url(#${data.marker})` : undefined} />
      {route ? <path className="hit" data-route={id} d={path} onClick={onClick} /> : null}
    </g>
  );
}

/**
 * The tab stop of each route, in the order of `edges`: E's .elabel button when the route has a
 * label, else a hidden stop at the label's place. Enter or Space on the hidden stop selects the
 * route, and `onFocus` names the route while the stop has focus, or null once it loses it.
 */
export function RouteStops({ edges, onFocus }: { edges: RouteEdgeType[]; onFocus: (key: string | null) => void }) {
  return (
    <>
      {edges.map(({ id, data }) => {
        if (!data?.route || !data.label) return null;
        const { route, label, on, hl, onClick } = data;
        const name = `Route ${route.from} to ${route.to}`;
        if (hasLabel(label)) {
          return (
            <button
              key={id}
              type="button"
              className={`elabel${label.run || label.approval ? "" : " bare"}${on ? " on" : ""}${hl ? " hl" : ""}`}
              data-route={id}
              style={{ left: label.x, top: label.y }}
              onClick={onClick}
            >
              <span style={HIDDEN}>{labelName(route, label)}</span>
              <span aria-hidden="true" style={{ display: "contents" }}>
                <LabelInside label={label} />
              </span>
            </button>
          );
        }
        return (
          <div
            key={id}
            role="button"
            tabIndex={0}
            className="route-stop"
            data-route={id}
            style={{ left: label.x, top: label.y }}
            aria-label={name}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              onClick?.();
            }}
            onFocus={() => onFocus(id)}
            onBlur={() => onFocus(null)}
          />
        );
      })}
    </>
  );
}
