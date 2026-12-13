import type { EventView, RunView } from "@sous-run/sdk";
import { createContext, useContext, type ReactNode } from "react";
import { formatDuration } from "../format.ts";
import { CheckIcon, StateIcon } from "../ui/icons.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { RelativeTime } from "../ui/relative-time.tsx";
import { visibleLines } from "../visible.ts";
import { edgeOfEvent, lastPart, stepOfEntry, targetKey, type ThreadFilter } from "./model.ts";
import { ArtifactLinks, EntryAvatar, EntryName } from "./parts.tsx";

// One row of the run's thread for each kind of event of the design's 17.3. Each row has its kind in
// data-kind. Hovering or focusing a row lights its edge, else its step, on the graph.

/** What a row needs of the run page. */
export interface RowProps {
  run: RunView;
  onSelect: (filter: ThreadFilter) => void;
  /** Lights a step's key or an edge's from>to on the graph, or nothing. */
  onHover: (lit: string | null) => void;
}

/** Whether the row's event arrived while the page was open, so it fades in (style.css .arrived). */
export const Arrived = createContext(false);

/** What a row lights: the edge its event took, else the step of its entry. */
function litOfEvent(event: EventView): string | null {
  if (event.kind === "handoff") return `${stepOfEntry(event.entry)}>${targetKey(event.frame, event.to)}`;
  const edge = edgeOfEvent(event);
  if (edge) return edge;
  return "entry" in event && event.entry ? stepOfEntry(event.entry) : null;
}

/** The handlers that light `lit` while a row is hovered or focused. */
function lights(onHover: RowProps["onHover"], lit: string | null) {
  if (!lit) return {};
  return {
    onMouseEnter: () => onHover(lit),
    onMouseLeave: () => onHover(null),
    onFocus: () => onHover(lit),
    onBlur: () => onHover(null),
  };
}

function When({ at }: { at: string }) {
  return (
    <span className="when">
      <RelativeTime at={at} />
    </span>
  );
}

/** A row's classes, with arrived while its event just arrived. */
function useClass(className: string): string {
  return useContext(Arrived) ? `${className} arrived` : className;
}

/** A gray line: an icon, its text and its time. */
function Line(props: RowProps & { event: EventView; icon: ReactNode; className?: string; children: ReactNode }) {
  const { event, icon, onHover, children } = props;
  const lit = litOfEvent(event);
  const className = useClass(props.className ? `line ${props.className}` : "line");
  return (
    <div className={className} data-kind={event.kind} {...lights(onHover, lit)}>
      <span className="lic">{icon}</span>
      <div className="lt">{children}</div>
      <When at={event.at} />
    </div>
  );
}

/**
 * A message from an entry's agent: its avatar, its head and its body. `sous` marks sous's own
 * question about the entry, whose head reads "sous asks about <entry>:" (decision 107).
 */
function FromEntry(props: RowProps & { event: EventView & { entry: string }; head: ReactNode; tag?: ReactNode; open?: boolean; sous?: boolean; children: ReactNode }) {
  const { run, event, head, tag, open, sous, onSelect, onHover, children } = props;
  const name = <EntryName run={run} entry={event.entry} onSelect={onSelect} />;
  const className = useClass(open ? "msg asks" : "msg");
  return (
    <div className={className} data-kind={event.kind} {...lights(onHover, litOfEvent(event))}>
      <span className="av-b">
        <EntryAvatar run={run} entry={event.entry} size={28} />
      </span>
      <div className="mc">
        <div className="mh">
          {sous ? <span className="asks-h">sous asks about {name}:</span> : name}{" "}
          {head}
          {tag ? <span className="tag">{tag}</span> : null}
          <When at={event.at} />
        </div>
        {children}
      </div>
    </div>
  );
}

/** A message to an entry from the person, or from another entry's own sous tell. */
function ToEntry(props: RowProps & { event: EventView & { entry: string }; by?: string; tag?: string; children: ReactNode }) {
  const { run, event, by, tag, onSelect, onHover, children } = props;
  const className = useClass("msg me");
  return (
    <div className={className} data-kind={event.kind} {...lights(onHover, litOfEvent(event))}>
      <div className="mh">
        <span className="to-l">{by && by !== "person" ? by : "You"} to</span>{" "}
        <EntryName run={run} entry={event.entry} onSelect={onSelect} />
        {tag ? <span className="tag">{tag}</span> : null}
        <When at={event.at} />
      </div>
      <div className="bubble">{children}</div>
    </div>
  );
}

const PHASE: Record<"handoff" | "step" | "setup" | "teardown", string> = {
  handoff: "The handoff script",
  step: "The script",
  setup: "The setup script",
  teardown: "The teardown script",
};

const STATUS: Record<"queued" | "running" | "waiting" | "blocked" | "done" | "failed" | "stopped", string> = {
  queued: "The run waits for a slot.",
  running: "The run is running.",
  waiting: "The run waits for you.",
  blocked: "The run is blocked.",
  done: "The run is done.",
  failed: "The run failed.",
  stopped: "The run stopped.",
};

const QUESTION_TO: Record<"person" | "overseer" | "starter" | "nobody", string> = {
  person: "asks you",
  overseer: "asks the overseer",
  starter: "asks its starter",
  nobody: "asked, and nobody could answer",
};

const HELPER_WHAT: Record<"started" | "ended" | "stopped" | "refused", string> = {
  started: "started the helper",
  ended: "has its helper back:",
  stopped: "had its helper stopped:",
  refused: "could not start the helper",
};

/** The row of one event, by its kind. `open` marks a question or approval that waits now. */
export function EventRow(props: RowProps & { event: EventView; open?: boolean }) {
  const { run, event, open, onSelect } = props;
  switch (event.kind) {
    case "entered":
      return (
        <Line {...props} event={event} icon={<EntryAvatar run={run} entry={event.entry} size={18} />}>
          <EntryName run={run} entry={event.entry} onSelect={onSelect} /> started
          {event.from ? (
            <>
              , after <EntryName run={run} entry={event.from} onSelect={onSelect} /> took <span className="mono">{event.exit}</span>
            </>
          ) : null}
          .
        </Line>
      );
    case "handoff":
      return (
        <FromEntry
          {...props}
          event={event}
          head={
            <span className="to-l">
              handed off to <b>{event.to}</b>
            </span>
          }
          tag={event.exit}
        >
          <Markdown className="mt">{event.message}</Markdown>
          <ArtifactLinks run={run} entry={event.entry} files={event.artifacts} />
        </FromEntry>
      );
    case "refused":
      return (
        <Line {...props} event={event} icon={<StateIcon state="failed" />} className="failed">
          <div>
            The handoff of <EntryName run={run} entry={event.entry} onSelect={onSelect} /> did not go through.
          </div>
          <div className="out-text muted">{visibleLines(event.text)}</div>
        </Line>
      );
    case "script": {
      const ok = event.code === 0 && !event.problems?.length;
      return (
        <Line {...props} event={event} icon={<span className={ok ? "ok" : "bad"}>{ok ? <CheckIcon /> : <StateIcon state="failed" />}</span>}>
          <div>
            {PHASE[event.phase]} <span className="mono cmd">{event.command}</span>
            {event.entry ? (
              <>
                {" "}of <EntryName run={run} entry={event.entry} onSelect={onSelect} />
              </>
            ) : null}{" "}
            exited with code {event.code} in {formatDuration(event.ms)}.
            {event.changed ? " The agent changed the script file, and sous ran its own copy." : null}
          </div>
          {event.problems?.length ? (
            <ul className="problems">
              {event.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
        </Line>
      );
    }
    case "question":
      // sous's own question names the entry in its head, so its tag says only that it waits.
      if (event.from === "sous") {
        return (
          <FromEntry {...props} event={event} head={null} open={open} sous tag={open ? <span className="needs-t">needs you</span> : undefined}>
            <Markdown className="mt">{event.text}</Markdown>
          </FromEntry>
        );
      }
      return (
        <FromEntry {...props} event={event} head={null} open={open} tag={open ? <span className="needs-t">asks you</span> : QUESTION_TO[event.to]}>
          <Markdown className="mt">{event.text}</Markdown>
        </FromEntry>
      );
    case "answer":
      return (
        <ToEntry {...props} event={event} by={event.by} tag="answer">
          <Markdown>{event.text}</Markdown>
        </ToEntry>
      );
    case "approval":
      return (
        <FromEntry {...props} event={event} head={null} open={open} tag={open ? <span className="needs-t">waits for your approval</span> : "approval"}>
          <Markdown className="mt">{event.text}</Markdown>
          <div className="exits-l muted">
            {event.helper ? `Starts the helper ${lastPart(event.helper)}. ` : null}
            Exits: <span className="mono">{event.exits.join(", ")}</span>
            {event.inputs.length ? (
              <>
                . Files: <span className="mono">{event.inputs.join(", ")}</span>
              </>
            ) : null}
          </div>
        </FromEntry>
      );
    case "approved":
      return (
        <Line {...props} event={event} icon={<CheckIcon />}>
          You picked <span className="mono">{event.exit}</span>{" "}
          {event.helper ? (
            <>
              for the helper <b>{lastPart(event.helper)}</b> of{" "}
            </>
          ) : (
            "at "
          )}
          <EntryName run={run} entry={event.entry} onSelect={onSelect} />.
          {event.note ? <Markdown className="mt">{event.note}</Markdown> : null}
        </Line>
      );
    case "tell":
      return (
        <ToEntry {...props} event={event} {...(event.by ? { by: event.by } : {})}>
          <Markdown>{event.text}</Markdown>
        </ToEntry>
      );
    case "helper":
      return (
        <Line {...props} event={event} icon={<EntryAvatar run={run} entry={event.entry} size={18} />}>
          <EntryName run={run} entry={event.entry} onSelect={onSelect} /> {HELPER_WHAT[event.what]} <b>{event.name}</b>
          {event.why ? `: ${event.why}` : "."}
        </Line>
      );
    case "blocked":
      return (
        <Line {...props} event={event} icon={<StateIcon state="blocked" />} className="failed">
          <EntryName run={run} entry={event.entry} onSelect={onSelect} /> is blocked. {event.reason}
        </Line>
      );
    case "status":
      return (
        <Line {...props} event={event} icon={<StateIcon state={event.status} />} className="end">
          {STATUS[event.status]}
          {event.reason ? ` ${event.reason}` : null}
        </Line>
      );
    case "note":
      return <NoteRow text={event.text} />;
  }
}

/** What sous itself says: one centered gray line that lights nothing. */
function NoteRow({ text }: { text: string }) {
  return (
    <div className={useClass("line note")} data-kind="note">
      {visibleLines(text)}
    </div>
  );
}
