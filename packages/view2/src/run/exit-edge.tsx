import type { ExitView } from "@sous-run/sdk";
import type { Edge, EdgeProps } from "@xyflow/react";
import { markerOf } from "../graph/route-edge.tsx";
import { clipWhen, takenOf } from "./layout.ts";

// An arrow of the run's graph: the exits of one step that lead to one node, drawn on the path the
// layout gave, and its label, the arrow's one tab stop. The label shows each exit's name and its
// `when` cut short, and how many times the run took them. Its title and its name hold the whole.

export type ExitEdgeData = {
  /** The SVG path, in its frame's coordinates, and where that frame sits in the graph. */
  path: string;
  offset: { x: number; y: number };
  /** The names of the two ends, for the label's name. */
  fromName: string;
  toName: string;
  /** The exits the arrow stands for. A helper's line has none. */
  exits: ExitView[];
  /** The middle of the label, in the graph's pixels. */
  label?: { x: number; y: number };
  /** last for the exit the run took last, taken for any other it took, helper for a helper's line. */
  state?: "last" | "taken" | "helper";
  /** The step panel or the thread names this arrow. */
  on: boolean;
  /** A hovered thread row names this arrow. */
  hl: boolean;
  onClick?: () => void;
};

export type ExitEdgeType = Edge<ExitEdgeData, "exit">;

/** Text a screen reader reads and the page does not show. */
const HIDDEN = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

const times = (n: number) => `taken ${n} ${n === 1 ? "time" : "times"}`;

/** The label's name: "Exit pass from build to review, when the tests pass, taken 2 times". */
function exitName(data: Pick<ExitEdgeData, "fromName" | "toName" | "exits">): string {
  const exits = data.exits.map((exit) => (exit.when ? `${exit.name}, when ${exit.when}` : exit.name)).join("; ");
  const taken = takenOf(data.exits);
  return `Exit ${exits}, from ${data.fromName} to ${data.toName}${taken ? `, ${times(taken)}` : ""}`;
}

/** An arrow: its path, and a wider path round it that takes a click. */
export function ExitEdge({ id, data }: EdgeProps<ExitEdgeType>) {
  if (!data) return null;
  const { path, offset, state, on, hl, onClick } = data;
  const cls = ["e", ...(state ? [state] : []), ...(on ? ["on"] : []), ...(hl ? ["hl"] : [])].join(" ");
  const marker = state === "helper" ? undefined : markerOf(state);
  return (
    <g transform={`translate(${offset.x} ${offset.y})`}>
      <path className={cls} data-key={id} d={path} markerEnd={marker ? `url(#${marker})` : undefined} />
      {data.exits.length ? <path className="hit" data-edge={id} d={path} onClick={onClick} /> : null}
    </g>
  );
}

/** The label of each arrow, in the order of `edges`: one button each, which opens the arrow's events. */
export function ExitLabels({ edges }: { edges: ExitEdgeType[] }) {
  return (
    <>
      {edges.map(({ id, data }) => {
        if (!data?.label || !data.exits.length) return null;
        const { label, exits, on, hl, onClick } = data;
        const taken = takenOf(exits);
        const name = exitName(data);
        return (
          <button
            key={id}
            type="button"
            className={`elabel exit${on ? " on" : ""}${hl ? " hl" : ""}`}
            data-edge={id}
            title={name}
            style={{ left: label.x, top: label.y }}
            onClick={onClick}
          >
            <span style={HIDDEN}>{name}</span>
            <span aria-hidden="true" style={{ display: "contents" }}>
              {exits.map((exit, i) => (
                <span key={exit.name} className="xn">
                  {i > 0 ? ", " : ""}
                  <span className="cmd">{exit.name}</span>
                  {exit.when ? <span className="xw">{clipWhen(exit.when)}</span> : null}
                </span>
              ))}
              {taken ? <span className="cnt">{taken}</span> : null}
            </span>
          </button>
        );
      })}
    </>
  );
}
