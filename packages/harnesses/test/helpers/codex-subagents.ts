// The parts of a Codex subagent case that its test files share: a fake codex case that logs what
// the fake reads and writes, the child the rules start, sous's endpoint and the step's protocol,
// and a recorder of a run's history and subagent events.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HistoryEntry, Step, StepEvents } from "../../src/index.js";
import { fakeCase } from "./fake-case.js";
import type { CallLine } from "./fake-calls.js";

export interface SousServer {
  url: string;
  token: string;
  requests: { method?: string; params?: { turnId?: string }; auth?: string }[];
  close(): Promise<void>;
}
export const { sousServer } = (await import(new URL("./mcp-server.mjs", import.meta.url).href)) as { sousServer: () => Promise<SousServer> };

export type Protocol = NonNullable<Step["protocol"]>;
export type Event = Parameters<NonNullable<StepEvents["subagent"]>>[0];

const WORDS = "You work as one step of a sous run. sous gives you the tool mcp__sous__report.";
export const STOP = 'You have not reported to sous in this turn. Call mcp__sous__report with status "done" and your result, "working" if work is left, or "question" if you need the person. Then end your turn.';
export const protocol = (server: SousServer, fields: Partial<Protocol> = {}): Protocol => ({ url: server.url, token: server.token, instructions: WORDS, ...fields });

/** The child the rules start: it says KIWI as its last message. */
export const CHILD = { type: "worker", text: "KIWI" };

/** One line of the fake's log that these tests read. */
export interface FakeLine {
  sessionId?: string;
  subagent?: { id: string; calls: CallLine[]; ended: string };
  stopHook?: { active: boolean; blocked: boolean };
}

/** One message the fake wrote, as its FAKE_DEBUG file logs it. */
export interface Sent {
  method?: string;
  params?: { threadId?: string; turn?: { id: string; status?: string }; tokenUsage?: { last: Record<string, number>; total: { totalTokens: number } } };
}

/** A fake codex case that logs what the fake reads and writes to its own FAKE_DEBUG file. */
export function codexCase(root: string, rules: object[]) {
  const c = fakeCase(root, "codex", rules);
  const debug = join(c.dir, "debug.log");
  process.env.FAKE_DEBUG = debug;
  const debugLines = () => (existsSync(debug) ? readFileSync(debug, "utf8") : "").split("\n");
  const messages = (way: "in" | "out") =>
    debugLines().flatMap((line) => {
      const match = new RegExp(`^codex \\d+ ${way} (.*)$`).exec(line);
      return match ? [JSON.parse(match[1]!) as Sent] : [];
    });
  const fakeLines = () => c.lines() as FakeLine[];
  return {
    ...c,
    /** The JSON-RPC messages the fake read. */
    read: () => messages("in"),
    /** The JSON-RPC messages the fake wrote. */
    sent: () => messages("out"),
    /** The children the fake played, in order, each as it ended. */
    children: () => fakeLines().flatMap((line) => (line.subagent ? [line.subagent] : [])),
    /** The process ids of the fake codex servers that wrote, in the order they first wrote. */
    pids: () => [...new Set(debugLines().flatMap((line) => /^codex (\d+) /.exec(line)?.[1] ?? []).map(Number))],
    /** The SOUS_STOP_GATE paths the fake's Stop hook runs on the thread got, one for each run. */
    gates: (thread: string) =>
      debugLines().flatMap((line) => {
        const match = /^codex \d+ gate (\S+) (.*)$/.exec(line);
        return match && match[1] === thread ? [match[2]!] : [];
      }),
    /** The Stop hook runs the fake logged on the thread. */
    hooks: (thread: string) => fakeLines().flatMap((line) => (line.stopHook && line.sessionId === thread ? [line.stopHook] : [])),
  };
}

/** The one child the fake played. */
export function onlyChild(c: ReturnType<typeof codexCase>): { id: string; calls: CallLine[]; ended: string } {
  const children = c.children();
  assert.equal(children.length, 1, "the fake played one child");
  return children[0]!;
}

/** What a run of the step records: its history entries and its subagent events. */
export function recorder() {
  const history: HistoryEntry[] = [];
  const subagents: Event[] = [];
  const events: StepEvents = { history: (entry) => history.push(entry), subagent: (event) => subagents.push(event) };
  return { history, subagents, events };
}
