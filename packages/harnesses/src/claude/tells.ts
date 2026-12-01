// The messages a Claude step sends after its prompt, and what became of each one.
//
// A tell goes in with priority "next": Claude Code reads it after the current tool call, in the
// same turn. "now" aborts the turn with an empty result, and "later" starts a second turn, so
// neither is ever sent.

import type { UUID } from "node:crypto";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Steer, SteerOutcome } from "../seam.js";

export class Tells {
  private readonly outbox: SDKUserMessage[] = [];
  private readonly waiting = new Map<string, { text: string; settle(outcome: SteerOutcome): void }>();
  /** Every tell sent, by id, so a repeated id gets the first one's outcome and sends nothing. */
  private readonly sent = new Map<string, Promise<SteerOutcome>>();
  /** The tells sent that no result has listed yet and that did not end. */
  private readonly unanswered = new Set<string>();
  private state: "new" | "open" | "closed" = "new";
  private wake?: () => void;

  /** delivered gets the text of each tell the turn read. */
  constructor(private readonly delivered: (text: string) => void) {}

  /** Opens the seam once the turn has started. Undefined when it was open already or has closed. */
  open(): Steer | undefined {
    if (this.state !== "new") return undefined;
    this.state = "open";
    return (text, id) => this.send(text, id);
  }

  /**
   * Ends the seam. Each tell still waiting resolves ended. open is true when the seam was open,
   * and unread when a tell was still waiting, which Claude Code would run as a turn of its own.
   */
  close(): { open: boolean; unread: boolean } {
    const open = this.state === "open";
    const unread = this.waiting.size > 0;
    this.state = "closed";
    this.outbox.length = 0;
    for (const id of [...this.waiting.keys()]) this.settle(id, "ended");
    this.wake?.();
    return { open, unread };
  }

  /** A command_lifecycle frame from Claude Code. */
  lifecycle(uuid: string, state: string) {
    if (state === "started" || state === "completed") this.settle(uuid, "delivered");
    else if (state === "cancelled") this.settle(uuid, "ended");
    // Claude Code ends a message's command once the turn that read it ends.
    if (state === "completed" || state === "cancelled") this.unanswered.delete(uuid);
  }

  /** The uuids a result lists in user_message_uuids: the messages its turn read. True when one of them is a tell. */
  consumed(uuids: readonly string[] = []): boolean {
    for (const uuid of uuids) {
      this.settle(uuid, "delivered");
      this.unanswered.delete(uuid);
    }
    return uuids.some((uuid) => this.sent.has(uuid));
  }

  /** A tell went to the program and no result has listed it yet: the turn that reads it is still to come. */
  pending(): boolean {
    return this.unanswered.size > 0;
  }

  /** Each tell as the SDK should send it, until the seam closes. */
  async *messages(): AsyncGenerator<SDKUserMessage> {
    while (this.state !== "closed") {
      const next = this.outbox.shift();
      if (next) yield next;
      else await new Promise<void>((resolve) => (this.wake = resolve));
    }
  }

  private send(text: string, id: string): Promise<SteerOutcome> {
    const earlier = this.sent.get(id);
    if (earlier) return earlier;
    if (this.state !== "open") return Promise.resolve("ended");
    const outcome = new Promise<SteerOutcome>((settle) => {
      this.waiting.set(id, { text, settle });
      this.unanswered.add(id);
      this.outbox.push({
        type: "user",
        message: { role: "user", content: [{ type: "text", text }] },
        parent_tool_use_id: null,
        priority: "next",
        uuid: id as UUID,
      });
      this.wake?.();
    });
    this.sent.set(id, outcome);
    return outcome;
  }

  private settle(id: string, outcome: SteerOutcome) {
    const tell = this.waiting.get(id);
    if (!tell) return;
    this.waiting.delete(id);
    if (outcome === "ended") this.unanswered.delete(id);
    if (outcome === "delivered") this.delivered(tell.text);
    tell.settle(outcome);
  }
}
