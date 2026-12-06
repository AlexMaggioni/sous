import type { Run, ThreadEntry } from "../api/contract.ts";
import type { Selection } from "../pages/run.tsx";
import { ArrowIcon } from "../ui/icons.tsx";
import { Chip } from "./entry.tsx";

// E's filterBar over the thread while a member or a route is selected, and the rule that picks the
// entries it keeps (DESIGN.md section 6, Filter).

/**
 * E's selMatches: whether the thread keeps `entry` under `selection`. A member keeps what it sent
 * or got, and a route keeps what went from its first end to its second, as the entry's first
 * receiver. A note of sous belongs to no member, so a filter hides it.
 */
export function selMatches(entry: ThreadEntry, selection: Selection): boolean {
  if (!selection) return true;
  switch (entry.kind) {
    case "note":
      return false;
    case "refused":
      return "member" in selection && entry.from === selection.member;
    case "helper":
      return "member" in selection && (entry.helper.member === selection.member || entry.helper.name === selection.member);
    case "failed":
      if ("member" in selection) return entry.from === selection.member || entry.to === selection.member;
      return entry.from === selection.from && entry.to === selection.to;
    default:
      if ("member" in selection) return entry.from === selection.member || entry.to.includes(selection.member);
      return entry.from === selection.from && entry.to[0] === selection.to;
  }
}

/** The second line of a route's bar: its rule, how often it was taken and how often it failed. */
function routeLine(run: Run, from: string, to: string): string {
  const route = run.team?.routes.find((each) => each.from === from && each.to === to);
  const taken = route?.taken ?? 0;
  const failed = route?.failed ?? 0;
  const times = taken === 0 ? "Not taken yet" : taken === 1 ? "Taken once" : `Taken ${taken} times`;
  return ` ${times}${failed ? `, and ${failed} ${failed === 1 ? "attempt" : "attempts"} failed` : ""}.`;
}

/** The rule of a route: its gate command, an approval, or a question for the person. */
function RouteRule({ run, from, to }: { run: Run; from: string; to: string }) {
  const route = run.team?.routes.find((each) => each.from === from && each.to === to);
  if (route?.run) {
    return (
      <>
        <span className="mono">{route.run}</span> must pass first.
      </>
    );
  }
  if (route?.approval) return <>You approve each handoff.</>;
  return <>{to === "person" ? "A question for you." : "No command on this route."}</>;
}

/** E's filterBar: what the thread shows only, and Show all, which clears the selection. */
export function FilterBar({ run, selection, onSelect }: { run: Run; selection: Selection; onSelect: (selection: Selection) => void }) {
  if (!selection) return null;
  const route = "from" in selection ? selection : null;
  return (
    <div className="filter">
      <div className="fl">
        {route ? (
          <>
            <span>Only</span>
            <Chip run={run} name={route.from} />
            <span className="arr">
              <ArrowIcon />
            </span>
            <Chip run={run} name={route.to} />
          </>
        ) : (
          <span>
            Only what <Chip run={run} name={"member" in selection ? selection.member : ""} /> sent or got
          </span>
        )}
        <button type="button" className="link" onClick={() => onSelect(null)}>
          Show all
        </button>
      </div>
      {route ? (
        <div className="fs">
          <RouteRule run={run} from={route.from} to={route.to} />
          {routeLine(run, route.from, route.to)}
        </div>
      ) : null}
    </div>
  );
}
