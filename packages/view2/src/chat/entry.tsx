import { createContext, useContext, useId, useState, type ReactNode } from "react";
import type { Avatar, Check, MessageEntry, Run, ThreadEntry } from "../api/contract.ts";
import { formatDuration } from "../format.ts";
import type { Lit, Selection } from "../pages/run.tsx";
import { AvatarSvg, type AvatarKind } from "../ui/avatar.tsx";
import { CheckIcon, ChevRightIcon, RunIcon, StoppedIcon } from "../ui/icons.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { RelativeTime } from "../ui/relative-time.tsx";
import { visible, visibleLines } from "../visible.ts";

// E's threadItem and its parts: one row of the thread for each entry, plus the end and live lines.
// Hovering or focusing a row lights its route, else its members, on the graph (DESIGN.md section
// 5, Hover).

/** What a row needs of the run page: the run, a click on a name, and a hover. */
export interface RowProps {
  run: Run;
  onSelect: (selection: Selection) => void;
  onHover: (lit: Lit) => void;
}

const PERSON = "person";
const SETUP = "setup";
const OVERSEER = "overseer";

/** E's whoName: the person is "you". */
export const whoName = (name: string) => (name === PERSON ? "you" : name);

/** E's firstLine: the first line with any text. */
export const firstLine = (text: string) => text.split("\n").find((line) => line.trim()) ?? "";

/**
 * The first paragraph of `text`: the text up to its first blank line, a line with no text,
 * trimmed. A text with no blank line is its own first paragraph.
 */
function firstParagraph(text: string): string {
  return text.trim().split(/\r?\n[ \t]*\r?\n/)[0]!.trim();
}

/**
 * Setup's text as its note reads it after "readied the worktree: ": the first letter lowercased
 * when a lowercase letter follows it, so "Installed the packages" reads "installed the packages",
 * and "TK-139 ..." and "I ..." stay as written.
 */
function setupSaid(text: string): string {
  return /^\p{Lu}\p{Ll}/u.test(text) ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
}

/** How many characters beyond its first paragraph a brief says before "The full brief" shows. */
const MORE_THAN = 20;

/** A member of the team that the graph draws and a click selects. The overseer is not one (Q8). */
const isMember = (run: Run, name: string) => name !== OVERSEER && run.members.some((member) => member.name === name);

/** E's members(): the team but setup and the overseer, in team order. */
export function teamOf(run: Run): string[] {
  const names = run.team?.members ?? run.members.map((member) => member.name);
  return names.filter((name) => name !== SETUP && name !== OVERSEER);
}

/** E's specOf: a member's stored avatar, or E's drawing for the person, done, setup, everyone and a helper. */
function specOf(run: Run, name: string): Avatar | { kind: AvatarKind } {
  if (name === PERSON) return { kind: "you" };
  if (name === "done") return { kind: "done" };
  if (name === "everyone") return { kind: "all" };
  const member = isMember(run, name) ? run.members.find((each) => each.name === name) : undefined;
  if (member?.setup || name === SETUP) return { kind: "setup" };
  // A helper, the overseer and a name the run does not know take the helper's dashed circle.
  return member ? member.avatar : { kind: "helper" };
}

/** E's av(): the avatar of a name in this run. */
export function NameAvatar({ run, name, size }: { run: Run; name: string; size: number }) {
  return <AvatarSvg spec={specOf(run, name)} letter={name.charAt(0).toUpperCase()} size={size} />;
}

/**
 * E's who() and whoAttr: a helper's name is a button that opens its card by its id, a member's
 * name a button that selects it, and any other name, such as you, done or everyone, is text.
 */
function Who({ run, name, onSelect }: { run: Run; name: string; onSelect: RowProps["onSelect"] }) {
  const helper = run.helpers.find((each) => each.name === name);
  if (helper) {
    return (
      <button type="button" className="who" data-helper={helper.id} onClick={() => onSelect({ member: helper.id })}>
        {name}
      </button>
    );
  }
  if (!isMember(run, name)) return <span className="who">{whoName(name)}</span>;
  return (
    <button type="button" className="who" onClick={() => onSelect({ member: name })}>
      {name}
    </button>
  );
}

/** E's avStack: the first three members' avatars, for @everyone. */
export function AvStack({ run }: { run: Run }) {
  return (
    <span className="stack">
      {teamOf(run)
        .slice(0, 3)
        .map((name) => (
          <NameAvatar key={name} run={run} name={name} size={16} />
        ))}
    </span>
  );
}

/** One of E's chips: a name with its avatar. */
export function Chip({ run, name }: { run: Run; name: string }) {
  return (
    <span className="tochip">
      <NameAvatar run={run} name={name} size={16} />
      {whoName(name)}
    </span>
  );
}

/** E's toChips: one chip per receiver, or one everyone chip with the avatar stack. */
function ToChips({ run, to, everyone }: { run: Run; to: string[]; everyone: boolean }) {
  if (everyone) {
    return (
      <span className="tochip">
        <AvStack run={run} />
        everyone
      </span>
    );
  }
  return to.map((name) => <Chip key={name} run={run} name={name} />);
}

/** E's gateLine: the command, "passed in X" or "failed", and its output behind aria-expanded. */
function GateLine({ check }: { check: Check }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ok = check.code === 0;
  return (
    <div className="gate-w">
      <button type="button" className="gate" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <span className={ok ? "ok" : "bad"}>{ok ? <CheckIcon /> : <RunIcon status="failed" />}</span>
        <span className="cmd">{check.command}</span>
        <span>{ok ? `passed in ${formatDuration(check.ms)}` : "failed"}</span>
        <span className="chev">
          <ChevRightIcon />
        </span>
      </button>
      {open ? (
        <pre className="out" id={id}>
          {visibleLines(check.output)}
        </pre>
      ) : null}
    </div>
  );
}

/** E's "The full brief" toggle, under a brief that says much more than its first paragraph. */
function FullBrief({ brief }: { brief: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="gate-w">
      <button type="button" className="gate light" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <span>The full brief</span>
        <span className="chev">
          <ChevRightIcon />
        </span>
      </button>
      {open ? <Markdown className="out prose">{brief}</Markdown> : null}
    </div>
  );
}

/** The handlers that light `lit` while a row is hovered or focused. */
function lights(onHover: RowProps["onHover"], lit: Lit) {
  return {
    onMouseEnter: () => onHover(lit),
    onMouseLeave: () => onHover(null),
    onFocus: () => onHover(lit),
    onBlur: () => onHover(null),
  };
}

/** E's data-route or data-nodes of a lit row, which style.css gives its hover background. */
const litData = (lit: Lit) => (lit && "from" in lit ? { "data-route": `${lit.from}>${lit.to}` } : lit ? { "data-nodes": lit.members.join(",") } : {});

function When({ at }: { at?: string }) {
  if (!at) return null;
  return (
    <span className="when">
      <RelativeTime at={at} />
    </span>
  );
}

/**
 * Whether the entry arrived while the run's page was open. Thread sets it for a short while after
 * the entry first shows, and the row then has the class arrived, which style.css fades in.
 */
export const Arrived = createContext(false);

/** `className`, with arrived added when the row's entry just arrived. */
const arrivedTo = (className: string, arrived: boolean) => (arrived ? `${className} arrived` : className);

/** E's line(): an icon, a gray line of text and its time. */
function Line(props: { icon?: ReactNode; at?: string; className?: string; lit?: Lit; onHover?: RowProps["onHover"]; children: ReactNode }) {
  const { icon, at, className, lit = null, onHover, children } = props;
  const arrived = useContext(Arrived);
  return (
    <div className={arrivedTo(className ? `line ${className}` : "line", arrived)} {...litData(lit)} {...(onHover && lit ? lights(onHover, lit) : {})}>
      <span className="lic">{icon}</span>
      <div className="lt">{children}</div>
      <When at={at} />
    </div>
  );
}

/** What a message lights: its one route, else its sender and receivers. */
function litOf(run: Run, entry: MessageEntry): Lit {
  const to = entry.everyone ? teamOf(run) : entry.to;
  if (entry.from === PERSON || entry.kind === "approved") return { members: to };
  if (to.length === 1 && to[0] !== undefined) return { from: entry.from, to: to[0] };
  return { members: [entry.from, ...to.filter((name) => name !== entry.from)] };
}

/** E's msgFrom: a member's message, its avatar and name on the left and its receivers as chips. */
function MsgFrom(props: RowProps & { entry: MessageEntry; className?: string; tag?: ReactNode; children: ReactNode }) {
  const { run, entry, className, tag, onSelect, onHover, children } = props;
  const lit = litOf(run, entry);
  const avatar = <NameAvatar run={run} name={entry.from} size={28} />;
  const arrived = useContext(Arrived);
  return (
    <div className={arrivedTo(className ? `msg ${className}` : "msg", arrived)} {...litData(lit)} {...lights(onHover, lit)}>
      {isMember(run, entry.from) ? (
        <button type="button" className="av-b" aria-label={entry.from} onClick={() => onSelect({ member: entry.from })}>
          {avatar}
        </button>
      ) : (
        <span className="av-b">{avatar}</span>
      )}
      <div className="mc">
        <div className="mh">
          <Who run={run} name={entry.from} onSelect={onSelect} />
          <span className="to-l">to</span>
          <ToChips run={run} to={entry.to} everyone={entry.everyone} />
          {tag ? <span className="tag">{tag}</span> : null}
          <When at={entry.at} />
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * Who sent a message from the person: "You", or the member whose sous tell wrote it. The member that
 * started this run is named alone, and a member of another run with its run.
 */
function senderOf(run: Run, entry: MessageEntry): string {
  const by = entry.by;
  if (!by) return "You";
  return run.parent?.run === by.run && run.parent.member === by.member ? by.member : `${by.member} of run ${by.run}`;
}

/** E's msgMine: the person's own message, on the right in a bubble, headed "You to", or a member's tell, headed with its sender. */
function MsgMine({ run, entry, tag, onHover, children }: RowProps & { entry: MessageEntry; tag?: string; children: ReactNode }) {
  const lit = litOf(run, entry);
  const arrived = useContext(Arrived);
  return (
    <div className={arrivedTo("msg me", arrived)} {...litData(lit)} {...lights(onHover, lit)}>
      <div className="mh">
        <span className="to-l">{senderOf(run, entry)} to</span>
        <ToChips run={run} to={entry.to} everyone={entry.everyone} />
        {tag ? <span className="tag">{tag}</span> : null}
        <When at={entry.at} />
      </div>
      <div className="bubble">{children}</div>
    </div>
  );
}

/** E's threadItem for a message entry, by its kind (DESIGN.md section 1, Thread kinds). */
function Message(props: RowProps & { entry: MessageEntry }) {
  const { run, entry, onSelect, onHover } = props;
  const open = run.needs.find((need) => need.seq === entry.seq);
  const text = <Markdown className="mt">{entry.text}</Markdown>;
  switch (entry.kind) {
    case "brief": {
      // The entry is the whole brief, as api.ts writes RunRecord.brief. It shows its first
      // paragraph and E's toggle when the brief says more than MORE_THAN characters beyond it,
      // else all of it.
      const first = firstParagraph(entry.text);
      const more = entry.text.trim().length > first.length + MORE_THAN;
      return (
        <MsgMine {...props} tag="brief">
          <Markdown>{more ? first : entry.text}</Markdown>
          {more ? <FullBrief brief={entry.text} /> : null}
        </MsgMine>
      );
    }
    case "setup":
      return (
        <Line icon={<NameAvatar run={run} name={SETUP} size={18} />} at={entry.at} lit={litOf(run, entry)} onHover={onHover}>
          <Who run={run} name={entry.from} onSelect={onSelect} /> readied the {run.place === "worktree" ? "worktree" : "folder"}: {visibleLines(setupSaid(entry.text))}
        </Line>
      );
    case "question":
      return (
        <MsgFrom {...props} className={open ? "asks" : undefined} tag={open ? <span className="needs-t">asks you</span> : "question"}>
          {text}
        </MsgFrom>
      );
    case "approval":
      return (
        <MsgFrom {...props} className={open ? "asks" : undefined} tag={open ? <span className="needs-t">waits for your approval</span> : "approval"}>
          {open ? <div className="draft">{visibleLines(entry.text)}</div> : text}
        </MsgFrom>
      );
    case "answer":
      return (
        <MsgMine {...props} tag="answer">
          <Markdown>{entry.text}</Markdown>
        </MsgMine>
      );
    case "approved":
      return (
        <Line icon={<CheckIcon />} at={entry.at} lit={litOf(run, entry)} onHover={onHover}>
          You approved the draft of <Who run={run} name={entry.to[0] ?? ""} onSelect={onSelect} />.{entry.text ? ` ${visible(entry.text)}` : null}
        </Line>
      );
    case "result":
      return (
        <MsgFrom {...props} className="result" tag="result">
          {entry.check ? <GateLine check={entry.check} /> : null}
          <Markdown className="rbox">{entry.text}</Markdown>
        </MsgFrom>
      );
    case "message":
      if (entry.from === PERSON) {
        return (
          <MsgMine {...props}>
            <Markdown>{entry.text}</Markdown>
          </MsgMine>
        );
      }
      return (
        <MsgFrom {...props} tag={isMember(run, entry.from) ? undefined : "helper"}>
          {text}
          {entry.check ? <GateLine check={entry.check} /> : null}
        </MsgFrom>
      );
  }
}

/** E's threadItem: one entry of the thread as its row. */
export function Entry(props: RowProps & { entry: ThreadEntry }) {
  const { run, entry, onSelect, onHover } = props;
  const arrived = useContext(Arrived);
  switch (entry.kind) {
    case "failed":
      return (
        <Line icon={<RunIcon status="failed" />} at={entry.at} className="failed" lit={{ from: entry.from, to: entry.to }} onHover={onHover}>
          <div>
            <Who run={run} name={entry.from} onSelect={onSelect} /> to <Who run={run} name={entry.to} onSelect={onSelect} /> did not go
            through, so the work stayed with {entry.from}.
          </div>
          <GateLine check={entry.check} />
        </Line>
      );
    case "refused":
      // Q13: a hands-off run had nobody to answer its question, so the member went on alone. A
      // helper's question went to its starter, which answers in the person's place.
      return (
        <Line icon={<NameAvatar run={run} name={entry.from} size={18} />} at={entry.at} lit={{ members: [entry.from] }} onHover={onHover}>
          <div>
            {entry.starter
              ? `${entry.from} asked you, and ${entry.starter} answers in your place, since this run is hands-off.`
              : `${entry.from} asked you, but nobody could answer, so it went on alone.`}
          </div>
          <div className="muted" style={{ whiteSpace: "pre-wrap" }}>
            {visibleLines(entry.nobody)}
          </div>
        </Line>
      );
    case "note":
      // Decision 32: what sous itself says, one centered gray line that lights nothing.
      return (
        <div className={arrivedTo("line note", arrived)} style={{ justifyContent: "center", textAlign: "center" }}>
          {visibleLines(entry.text)}
        </div>
      );
    case "helper": {
      const { member, name, task } = entry.helper;
      return (
        <Line icon={<NameAvatar run={run} name={member} size={18} />} at={entry.at} lit={{ members: [member, name] }} onHover={onHover}>
          <Who run={run} name={member} onSelect={onSelect} /> started a helper, <Who run={run} name={name} onSelect={onSelect} />, to{" "}
          {visible(firstLine(task)).replace(/\.$/, "")}.
        </Line>
      );
    }
    default:
      return <Message {...props} entry={entry} />;
  }
}

/** E's endLine: how a done, failed or stopped run ended. An interrupted or live run has none. */
export function EndLine({ run }: { run: Run }) {
  if (run.status === "done") {
    return (
      <Line icon={<RunIcon status="done" />} at={run.endedAt} className="end">
        The run is done. The last message is its result.
      </Line>
    );
  }
  if (run.status === "failed") {
    return (
      <Line icon={<RunIcon status="failed" />} at={run.endedAt} className="end">
        The run failed. {run.reason}
      </Line>
    );
  }
  if (run.status === "stopped") {
    return (
      <Line icon={<StoppedIcon />} at={run.endedAt} className="end">
        {run.reason} Resume starts it again from where it stopped.
      </Line>
    );
  }
  return null;
}

/** E's liveLine: "X is <now>" with typing dots, while the holder works. */
export function LiveLine({ run, onSelect, onHover }: RowProps) {
  const holder = run.holder;
  if (!holder || holder.state !== "working") return null;
  const now = run.members.find((member) => member.name === holder.member)?.now ?? holder.now;
  const lit: Lit = { members: [holder.member] };
  return (
    <div className="line live" {...litData(lit)} {...lights(onHover, lit)}>
      <span className="lic">
        <NameAvatar run={run} name={holder.member} size={18} />
      </span>
      <div className="lt">
        <Who run={run} name={holder.member} onSelect={onSelect} /> is {visible(now || "working")}
      </div>
      <span className="typing" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    </div>
  );
}

/** E's lastSpoken: the newest message of the thread, for the strip. */
export function lastSpoken(run: Run): MessageEntry | undefined {
  const spoken = new Set(["message", "question", "approval", "answer", "result", "brief"]);
  const said = run.thread.filter((entry): entry is MessageEntry => spoken.has(entry.kind));
  return said[said.length - 1];
}
