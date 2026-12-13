import type { TranscriptLine } from "@sous-run/sdk";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { runViewQuery, useTranscript } from "../api/run-queries.ts";
import { ChevRightIcon, StateIcon } from "../ui/icons.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { visible, visibleLines } from "../visible.ts";
import { findEntry, stepOfEntry } from "./model.ts";

// The transcript view of /runs/$id/transcript?entry=<path>: one entry's history. The agent's text
// shows as Markdown, each tool call as its name and its input on one line that opens, each result
// folded the same way, errors marked, and a subagent's lines grouped under one fold. While the entry
// runs, the view reads more each second, and keeps to the end only while the reader is there.

/** How near the end, in px, the reader is still at the end. */
const PINNED_PX = 40;
/** How many characters a folded line shows. */
const ONE_LINE = 140;

/** A text on one line, cut to ONE_LINE characters. */
function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > ONE_LINE ? `${flat.slice(0, ONE_LINE - 1).trimEnd()}…` : flat;
}

/** A tool call's input pretty-printed when it is JSON, else as it is. */
function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** A line that folds to one line and opens to its whole text. */
function Fold({ className, label, text, error }: { className: string; label: string; text: string; error?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={`${className}${error ? " err" : ""}`}>
      <button type="button" className="t-fold" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <span className="chev">
          <ChevRightIcon />
        </span>
        {error ? (
          <span className="bad">
            <StateIcon state="failed" />
          </span>
        ) : null}
        <span className="t-name">{visible(label)}</span>
        <span className="t-one">{visible(oneLine(text))}</span>
      </button>
      {open ? (
        <pre className="out" id={id}>
          {visibleLines(className === "t-call" ? pretty(text) : text)}
        </pre>
      ) : null}
    </div>
  );
}

/** One line of the transcript. */
function Line({ line }: { line: TranscriptLine }) {
  if (line.kind === "toolCall") return <Fold className="t-call" label={line.toolName ?? "tool"} text={line.text} />;
  if (line.kind === "toolResult") return <Fold className="t-res" label={line.isError ? "Error" : "Result"} text={line.text} error={!!line.isError} />;
  if (line.kind === "error" || line.isError) {
    return (
      <div className="t-err" role="note">
        <StateIcon state="failed" />
        <span>{visibleLines(line.text)}</span>
      </div>
    );
  }
  if (line.role === "user") {
    return (
      <div className="t-user">
        <div className="lbl">Message to the agent</div>
        <Markdown>{line.text}</Markdown>
      </div>
    );
  }
  return <Markdown className="t-text">{line.text}</Markdown>;
}

/** A run of lines that share one subagent, folded under its name. */
function Subagent({ name, lines }: { name: string; lines: TranscriptLine[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="t-sub">
      <button type="button" className="t-fold" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <span className="chev">
          <ChevRightIcon />
        </span>
        <span className="t-name">Subagent {visible(name)}</span>
        <span className="t-one">{lines.length === 1 ? "1 line" : `${lines.length} lines`}</span>
      </button>
      {open ? (
        <div className="t-sub-lines" id={id}>
          {lines.map((line, index) => (
            <Line key={index} line={line} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The lines in groups: each line alone, and each run of a subagent's lines together. */
function groupsOf(lines: readonly TranscriptLine[]): Array<{ at: number; subagent?: string; lines: TranscriptLine[] }> {
  const groups: Array<{ at: number; subagent?: string; lines: TranscriptLine[] }> = [];
  lines.forEach((line, at) => {
    const last = groups.at(-1);
    if (line.subagent && last?.subagent === line.subagent) last.lines.push(line);
    else groups.push({ at, ...(line.subagent ? { subagent: line.subagent } : {}), lines: [line] });
  });
  return groups;
}

/** The transcript view of one entry of a run. */
export function TranscriptPage({ id, entry }: { id: string; entry: string }) {
  const run = useQuery(runViewQuery(id));
  const found = run.data ? findEntry(run.data, entry) : undefined;
  const follow = found?.entry.state === "running";
  const transcript = useTranscript(id, entry, follow);
  const lines = transcript.data ?? [];
  const scroll = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  const onScroll = () => {
    const el = scroll.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight <= PINNED_PX;
  };
  return (
    <div className="scroll" ref={scroll} onScroll={onScroll}>
      <div className="page transcript">
        <Link to="/runs/$id" params={{ id }} search={{ step: stepOfEntry(entry) }} className="link back">
          Back to the run
        </Link>
        <h1>
          Transcript of <span className="mono">{entry}</span>
        </h1>
        <p className="muted t-state">
          {found ? (
            <>
              <StateIcon state={found.entry.state} /> {found.entry.state}
              {follow ? ", so this view follows it." : "."}
            </>
          ) : null}
        </p>
        {transcript.error ? <p className="muted">{transcript.error.message}</p> : null}
        {transcript.data && lines.length === 0 ? <p className="muted">No line yet.</p> : null}
        <div className="t-lines">
          {groupsOf(lines).map((group) =>
            group.subagent ? <Subagent key={group.at} name={group.subagent} lines={group.lines} /> : <Line key={group.at} line={group.lines[0]!} />,
          )}
        </div>
      </div>
    </div>
  );
}
