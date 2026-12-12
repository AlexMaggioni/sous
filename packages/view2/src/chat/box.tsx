import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ApproveRequest, Need, Run, TellRequest } from "../api/contract.ts";
import { useApprove, useTell } from "../api/queries.ts";
import type { Aim } from "../pages/run.tsx";
import { WaitingIcon, XIcon } from "../ui/icons.tsx";
import { TOASTS, useToast } from "../ui/toast.tsx";
import { AvStack, NameAvatar } from "./entry.tsx";
import { MentionList, mentionItems, openMention, withoutQuery, type Mention } from "./mention.tsx";
import { defaultRecipients, EVERYONE, placeholderFor, tellOf, withPick } from "./recipients.ts";

// E's composer (DESIGN.md sections 5 and 11). It answers the oldest need's question, approves or
// sends back the oldest need's approval, or writes to the chips. Cmd or Ctrl and Enter does what the
// mode's ink button does. In a session there is no @ list, no removable chip and no "Write to
// someone else".

const ENDED = new Set(["done", "failed", "stopped"]);

const SEND_BACK_FIRST = "Write what should change, then send it back.";

/** E's rchip: a receiver's avatar, or everyone's stack, its name, and an x that removes it when `onRemove` is given. */
function Rchip({ run, name, onRemove }: { run: Run; name: string; onRemove?: () => void }) {
  return (
    <span className="rchip">
      {name === EVERYONE ? <AvStack run={run} /> : <NameAvatar run={run} name={name} size={18} />}
      <span>{name}</span>
      {onRemove ? (
        <button type="button" className="x" aria-label={`Remove ${name}`} onClick={onRemove}>
          <XIcon />
        </button>
      ) : null}
    </span>
  );
}

/**
 * E's toRow: To, the chips, the @ button, and "Back to the approval" or "Back to your answer" while
 * a need waits. A session has neither the @ button nor an x on its chip.
 */
function ToRow(props: { run: Run; list: string[]; session: boolean; need?: Need; onRemove: (name: string) => void; onAdd: () => void; onBack: () => void }) {
  const { run, list, session, need, onRemove, onAdd, onBack } = props;
  return (
    <div className="to-row" id="to-row">
      <span className="lbl">To</span>
      {list.map((name) => (
        <Rchip key={name} run={run} name={name} onRemove={session ? undefined : () => onRemove(name)} />
      ))}
      {session ? null : (
        <button type="button" className="add-to" aria-label="Add a member" title="Add a member" onClick={onAdd}>
          @
        </button>
      )}
      {need ? (
        <button type="button" className="link r" onClick={onBack}>
          {need.kind === "approval" ? "Back to the approval" : "Back to your answer"}
        </button>
      ) : null}
    </div>
  );
}

/** The box's setters a new aim changes. */
interface AimSetters {
  setOther: (other: boolean) => void;
  setPicked: (picked: string[]) => void;
  setAskNote: (askNote: boolean) => void;
}

/**
 * E's message action, once for each new `aim`: the box goes back to the answer when the aim's
 * member holds the oldest need. Else it writes to that member alone, leaving the answer if a need
 * waits. Either way the note's placeholder is the default again, as E's renderPane redraws it. It
 * sets the box's state while the box renders, as a new run does.
 */
function useAim(run: Run, aim: Aim | null, { setOther, setPicked, setAskNote }: AimSetters): void {
  const [seen, setSeen] = useState(aim?.n ?? 0);
  if (!aim || aim.n === seen) return;
  setSeen(aim.n);
  setAskNote(false);
  if (run.needs[0]?.member === aim.member) return setOther(false);
  if (run.needs.length) setOther(true);
  setPicked([aim.member]);
}

/**
 * E's composer for `run`. A send clears the text, a send to @everyone shows "Sent to everyone", and
 * a refused post shows sous serve's err and keeps the text. The buttons wait while a post is out.
 * An ended run has no box. Each new `aim` is a card's Message (useAim).
 */
export function Box({ run, aim = null }: { run: Run; aim?: Aim | null }) {
  const [text, setText] = useState("");
  // The chips the person picked, or null for E's default. Kept per run, as E's state.rcpt.
  const [picked, setPicked] = useState<string[] | null>(null);
  // True after "Write to someone else", until "Back to".
  const [other, setOther] = useState(false);
  const [askNote, setAskNote] = useState(false);
  const [mention, setMention] = useState<Mention | null>(null);
  const [shownRun, setShownRun] = useState(run.id);
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const focusNext = useRef(false);
  const caretNext = useRef<number | null>(null);
  const toast = useToast();
  const telling = useTell(run.id);
  const approving = useApprove(run.id);
  const busy = telling.isPending || approving.isPending;

  // Another run's page starts its box afresh.
  if (shownRun !== run.id) {
    setShownRun(run.id);
    setText("");
    setPicked(null);
    setOther(false);
    setAskNote(false);
    setMention(null);
  }
  useAim(run, aim, { setOther, setPicked, setAskNote });

  useLayoutEffect(() => {
    const caret = caretNext.current;
    if (caret === null || !area.current) return;
    caretNext.current = null;
    area.current.setSelectionRange(caret, caret);
  });
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    area.current?.focus({ preventScroll: true });
  });

  if (ENDED.has(run.status)) {
    return <div className="composer-done">{run.status === "done" ? "The run is done, so the box is closed." : "Resume the run to write to its members."}</div>;
  }

  const session = run.size === "session";
  const need: Need | undefined = run.needs[0];
  const mode = need && !other ? need.kind : "message";
  const list = picked ?? defaultRecipients(run);
  const items = mention ? mentionItems(run, mention.q, list) : [];
  const listOpen = mention !== null && items.length > 0;
  const idx = mention ? Math.min(mention.idx, items.length - 1) : 0;

  const focus = () => area.current?.focus({ preventScroll: true });
  const refocus = () => {
    focusNext.current = true;
  };
  /** What a settled post does: a sent one clears the text, and a refused one shows its err. */
  const after = (everyone = false) => ({
    onSuccess: () => {
      setText("");
      setAskNote(false);
      if (everyone) toast(TOASTS.everyone);
    },
    onError: (error: Error) => toast(error.message),
  });
  const tell = (body: TellRequest, everyone = false) => telling.mutate(body, after(everyone));
  const sendApproval = (body: ApproveRequest) => approving.mutate(body, after());

  const answer = (asker: string) => {
    const said = text.trim();
    if (!said) return focus();
    tell({ text: said, member: asker });
  };
  const approve = (asker: string) => {
    const note = text.trim();
    sendApproval(note ? { member: asker, note } : { member: asker });
  };
  const sendBack = (asker: string) => {
    const note = text.trim();
    if (!note) {
      setAskNote(true);
      return focus();
    }
    tell({ text: note, member: asker });
  };
  const sendMessage = () => {
    const said = text.trim();
    if (!said || !list.length) return focus();
    tell(tellOf(run, list, said), list.includes(EVERYONE));
  };
  // Cmd+Enter or Ctrl+Enter does what the mode's main button does, so it waits while a post is out.
  const primary = () => {
    if (busy) return;
    if (mode === "question" && need) answer(need.member);
    else if (mode === "approval" && need) approve(need.member);
    else sendMessage();
  };

  const writeToOther = () => {
    if (need && list.length === 1 && list[0] === need.member) setPicked([]);
    setOther(true);
    setAskNote(false);
    refocus();
  };
  const backToNeed = () => {
    setOther(false);
    setMention(null);
    refocus();
  };

  const pickMention = (name: string) => {
    const now = area.current;
    if (mention && !mention.fromButton && now) {
      const taken = withoutQuery(now.value, now.selectionStart);
      setText(taken.value);
      caretNext.current = taken.caret;
    }
    setPicked(withPick(list, name));
    setMention(null);
    focus();
  };
  const removeChip = (name: string) => {
    setPicked(list.filter((each) => each !== name));
    focus();
  };
  const toggleList = () => {
    setMention(listOpen ? null : { q: "", idx: 0, fromButton: true });
    focus();
  };

  const onChange = (value: string, caret: number) => {
    setText(value);
    if (mode !== "message" || session) return;
    setMention(openMention(run, value.slice(0, caret), list, mention));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (listOpen) {
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? items.length - 1 : 0;
      if (step) {
        event.preventDefault();
        setMention({ ...mention, idx: (idx + step) % items.length });
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const item = items[idx];
        if (item) pickMention(item.name);
        return;
      }
      if (event.key === "Escape") {
        // The list closes, and nothing else hears this Escape (decision 37).
        event.preventDefault();
        event.stopPropagation();
        setMention(null);
        return;
      }
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      primary();
    }
  };

  const textarea = (rows: number, placeholder: string, label: string) => (
    <div className="cbox">
      <textarea
        ref={area}
        rows={rows}
        value={text}
        onChange={(event) => onChange(event.target.value, event.target.selectionStart)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label={label}
      />
    </div>
  );
  const button = (label: string, onClick: () => void, ink = true) => (
    <button type="button" className={ink ? "btn ink sm" : "btn sm"} disabled={busy} onClick={onClick}>
      {label}
    </button>
  );
  const writeOther = session ? null : (
    <button type="button" className="link r" onClick={writeToOther}>
      Write to someone else
    </button>
  );

  let body: ReactNode;
  if (mode === "question" && need) {
    body = (
      <div className="composer answer" id="composer" ref={box}>
        <div className="to-row">
          <WaitingIcon />
          <span className="lbl">Answer</span>
          <Rchip run={run} name={need.member} />
          {writeOther}
        </div>
        {textarea(3, `Your answer to ${need.member}`, "Your answer")}
        <div className="c-foot">
          <span className="hint">The run goes on as soon as you answer.</span>
          {button("Send answer", () => answer(need.member))}
        </div>
      </div>
    );
  } else if (mode === "approval" && need) {
    body = (
      <div className="composer answer" id="composer" ref={box}>
        <div className="to-row">
          <WaitingIcon />
          <Rchip run={run} name={need.member} />
          <span className="lbl">waits for your approval</span>
          {writeOther}
        </div>
        {textarea(2, askNote ? SEND_BACK_FIRST : "What should change? Needed to send it back.", `Note for ${need.member}`)}
        <div className="c-foot">
          <span className="hint">
            {need.next ? (
              <>
                Approve runs <span className="mono">{need.next}</span> next.
              </>
            ) : null}
          </span>
          {button("Send back", () => sendBack(need.member), false)}
          {button("Approve", () => approve(need.member))}
        </div>
      </div>
    );
  } else {
    body = (
      <div className="composer" id="composer" ref={box}>
        <ToRow run={run} list={list} session={session} need={need} onRemove={removeChip} onAdd={toggleList} onBack={backToNeed} />
        {textarea(2, placeholderFor(list), "Message")}
        <div className="c-foot">
          <span className="hint">{session ? "⌘Enter sends." : "Type @ to add a member, or @everyone."}</span>
          {button("Send", sendMessage)}
        </div>
        {listOpen ? <MentionList run={run} items={items} idx={idx} anchor={box} onActive={(next) => setMention({ ...mention, idx: next })} onPick={pickMention} onClose={() => setMention(null)} /> : null}
      </div>
    );
  }
  return body;
}
