// The arrowheads of E's graph(), which the run's graph and a workflow's graph draw their arrows with.

/** E's four arrowheads: plain, taken, last and ask. */
export type Marker = "ah" | "ah-taken" | "ah-last" | "ah-ask";

/** The marker of an edge's state, as E picks it. */
export function markerOf(state: "ask" | "idle-person" | "last" | "taken" | "helper" | undefined): Marker {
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
