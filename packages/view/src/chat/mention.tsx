import { Popover } from "@base-ui/react/popover";
import { Command } from "cmdk";
import type { CSSProperties, RefObject } from "react";
import type { Run } from "../api/contract.ts";
import { AvStack, NameAvatar, teamOf } from "./entry.tsx";
import { EVERYONE } from "./recipients.ts";

// E's @ list: cmdk inside a Base UI Popover (DESIGN.md section 5, decision 37). Focus stays in the
// box's textarea. The box handles the keys and drives cmdk's controlled value, and filters the list
// itself, so cmdk filters nothing.

/** One name the @ list offers, with E's line beside it. */
export interface MentionItem {
  name: string;
  line: string;
}

/** The @ query the person is typing: an @ at the start or after a space, then the name so far. */
const QUERY = /(^|\s)@([\w-]*)$/;

/** The open @ list: what was typed after @, the option the keys are on, and whether the @ button opened it. */
export interface Mention {
  q: string;
  idx: number;
  fromButton: boolean;
}

/** E's memberLine: what a member does now, as the @ list and the member card say it. */
function memberLine(run: Run, name: string): string {
  const member = run.members.find((each) => each.name === name);
  if (!member) return "not started";
  switch (member.state) {
    case "joined":
      return "you are in this session";
    case "working":
      return member.now ?? "working";
    case "asking":
      return run.needs.find((need) => need.member === name)?.kind === "approval" ? "waits for your approval" : "asks you a question";
    case "failed":
      return "its handoff failed";
    default:
      return member.state;
  }
}

/** E's mentionItems: everyone, then each member in team order, whose name starts with `q` and is not picked yet. */
export function mentionItems(run: Run, q: string, picked: string[]): MentionItem[] {
  const team = teamOf(run);
  const all = [{ name: EVERYONE, line: `all ${team.length} members` }, ...team.map((name) => ({ name, line: memberLine(run, name) }))];
  const prefix = q.toLowerCase();
  return all.filter((item) => item.name.startsWith(prefix) && !picked.includes(item.name));
}

/**
 * E's openMention for typed text: the list to show for the text before the caret, or null when no @
 * query ends there or no name fits it. The option the keys were on stays while the query does.
 */
export function openMention(run: Run, before: string, picked: string[], was: Mention | null): Mention | null {
  const query = QUERY.exec(before);
  if (!query) return null;
  const q = query[2] ?? "";
  const items = mentionItems(run, q, picked);
  if (!items.length) return null;
  return { q, idx: was && was.q === q ? Math.min(was.idx, items.length - 1) : 0, fromButton: false };
}

/** E's pickMention on the text: the text with the typed @query before the caret taken out, and where the caret goes. */
export function withoutQuery(value: string, caret: number): { value: string; caret: number } {
  const before = value.slice(0, caret).replace(/@[\w-]*$/, "");
  return { value: before + value.slice(caret), caret: before.length };
}

// E's .menu.mention sits on the composer, 12 px in from each side and 4 px over its top edge. Base
// UI's positioner places it, so the popup drops the rule's own offsets and takes the anchor's width.
const POPUP: CSSProperties = { position: "relative", left: "auto", right: "auto", bottom: "auto", width: "calc(var(--anchor-width) - 24px)" };

/**
 * The open @ list, above `anchor`, the composer. It takes no focus and gives none back, so the
 * textarea keeps it. A press outside the composer, or Escape, calls `onClose`.
 */
export function MentionList(props: {
  run: Run;
  items: MentionItem[];
  idx: number;
  anchor: RefObject<HTMLElement | null>;
  onActive: (idx: number) => void;
  onPick: (name: string) => void;
  onClose: () => void;
}) {
  const { run, items, idx, anchor, onActive, onPick, onClose } = props;
  return (
    <Popover.Root
      open
      modal={false}
      onOpenChange={(open, details) => {
        const target = details.event?.target;
        if (!open && !(target instanceof Node && anchor.current?.contains(target))) onClose();
      }}
    >
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side="top" align="start" sideOffset={-4} alignOffset={12}>
          <Popover.Popup
            className="menu mention"
            aria-label="Mention someone"
            style={POPUP}
            initialFocus={false}
            finalFocus={false}
            // The list takes the keys while it is open, so the page's shortcuts leave them alone.
            data-takes-keys=""
            // A press in the list keeps the focus in the textarea.
            onMouseDown={(event) => event.preventDefault()}
          >
            <div className="mh">Send to</div>
            <Command
              label="Members who get the message"
              value={items[idx]?.name ?? ""}
              onValueChange={(name) => onActive(Math.max(0, items.findIndex((item) => item.name === name)))}
              shouldFilter={false}
            >
              <Command.List label="Mention someone">
                {items.map((item, i) => (
                  <Command.Item key={item.name} value={item.name} onSelect={() => onPick(item.name)} asChild>
                    <button type="button" tabIndex={-1} className={i === idx ? "on" : undefined}>
                      {item.name === EVERYONE ? <AvStack run={run} /> : <NameAvatar run={run} name={item.name} size={20} />}
                      <span className="mn">@{item.name}</span>
                      <span className="r">{item.line}</span>
                    </button>
                  </Command.Item>
                ))}
              </Command.List>
            </Command>
            <div className="mfoot">Each one you add gets the message.</div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
