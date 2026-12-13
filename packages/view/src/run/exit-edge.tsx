import type { ExitView } from "@sous-run/sdk";
import type { Edge, EdgeProps } from "@xyflow/react";
import { markerOf } from "../graph/route-edge.tsx";
import { clipWhen, takenOf, whenAfter } from "./layout.ts";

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

/** `text` with a period at its end, unless it ends a sentence already. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

const times = (n: number) => `Taken ${n} ${n === 1 ? "time" : "times"}.`;

/**
 * The label's name: a sentence for each exit, with its `when` as the step panel words it, then how
 * many times the run took them, as in "Exit pass from build to review, when the tests pass. Taken
 * 2 times." or "Exit changes from review to implement. The change needs more work."
 */
function exitName(data: Pick<ExitEdgeData, "fromName" | "toName" | "exits">): string {
  const exits = data.exits.map((exit) => sentence(`Exit ${exit.name} from ${data.fromName} to ${data.toName}${exit.when ? whenAfter(exit.when) : ""}`));
  const taken = takenOf(data.exits);
  return [...exits, ...(taken ? [times(taken)] : [])].join(" ");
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
            <span className="ename">{name}</span>
            <span className="eshow" aria-hidden="true">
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
