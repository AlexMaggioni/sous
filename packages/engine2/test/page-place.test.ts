// The page keeps the reader's place as it reads itself again: decided item 6 of step 4 in
// docs/features/teams/DESIGN.md. Details the person opened stay open, and the element at the top of
// the window stays where it was. The first test reads a member's transcript page over HTTP as it
// grows. The second runs the page's script, page/page.js, on a fake window that lays out a column
// of lines, since the place is a matter of where each line sits.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { readTranscript } from "../src/store.js";
import { handoff, runOf, start, world } from "./helpers/world.js";

/** The page at `path`, as HTML. */
async function page(url: string, path: string): Promise<string> {
  const response = await fetch(new URL(path, url));
  const text = await response.text();
  assert.equal(response.status, 200, `GET ${path} gave ${response.status}: ${text}`);
  return text;
}

/** The HTML of the element whose id is `id`, from its start tag to its end tag, or undefined. */
function element(html: string, id: string): string | undefined {
  const open = new RegExp(`<([a-z0-9]+)\\b[^>]*\\bid="${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).exec(html);
  if (!open) return undefined;
  const tag = open[1]!;
  const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  tags.lastIndex = open.index;
  let depth = 0;
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    depth += match[1] ? -1 : 1;
    if (depth === 0) return html.slice(open.index, match.index + match[0].length);
  }
  throw new Error(`The element ${id} has no end tag.`);
}

/** The start tags in a transcript of its lines and its turn headings, with the id each has. */
function lineTags(transcript: string): Array<{ tag: string; kind: "line" | "turn"; id?: string }> {
  return [...transcript.matchAll(/<[a-z0-9]+\b[^>]*\bclass="(line|turn)\b[^"]*"[^>]*>/g)].map((match) => ({
    tag: match[0],
    kind: match[1] as "line" | "turn",
    id: /\bid="([^"]+)"/.exec(match[0])?.[1],
  }));
}

test("each line and turn of a member's transcript keeps its own id as the transcript grows, so the page can keep a line open and in place", async (t) => {
  const w = world(t, [
    { match: "^Tidy the docs\\.$", tool: "echo first turn", calls: [], answer: "Half done." },
    { match: "^Continue, or hand off when you are done\\.$", tool: "echo second turn", hold: "go", calls: [handoff("The docs are tidy.")], answer: "Done." },
  ]);
  const id = await start(w, "Tidy the docs.");
  const url = await w.serve();
  const path = `/runs/${id}/members/agent`;
  await w.until("the second turn's tool call in the transcript", () => readTranscript(runOf(w, id), "agent").some((line) => line.turn === 2 && line.kind === "toolCall"));
  const before = element(await page(url, path), "transcript")!;
  const tags = lineTags(before);
  assert.deepEqual(
    tags.filter((tag) => tag.id === undefined).map((tag) => tag.tag),
    [],
    "each line and turn heading has an id",
  );
  const ids = tags.map((tag) => tag.id!);
  assert.equal(new Set(ids).size, ids.length, `the ids are unique: ${ids.join(", ")}`);
  assert.equal(tags.filter((tag) => tag.kind === "line").length, readTranscript(runOf(w, id), "agent").length, "one element for each line of the transcript");
  assert.equal(tags.filter((tag) => tag.kind === "turn").length, 2);

  writeFileSync(join(w.dir, "go"), "");
  assert.equal((await w.sous2("wait", id)).code, 0);
  const after = element(await page(url, path), "transcript")!;
  assert.ok(lineTags(after).length > tags.length, "the transcript grew");
  for (const name of ids) assert.equal(element(after, name), element(before, name), `${name} names the same line before and after the transcript grew`);
});

/** A line of the fake page: its id, its height, and what its body adds while it is open, when it is a details. */
interface FakeLine {
  id: string;
  height: number;
  body?: number;
  open?: boolean;
}

/**
 * Runs page/page.js on a fake window 800 pixels high that shows a head 120 pixels high and then
 * one live part, #transcript, as a column of lines. It gives the script's swap, the window's
 * scroll, and the place of a line in the window.
 */
function fakePage(lines: FakeLine[], scrollY: number) {
  const above = 120;
  const innerHeight = 800;
  const state = { lines, scrollY };
  const height = (line: FakeLine) => line.height + (line.open ? (line.body ?? 0) : 0);
  const total = () => above + state.lines.reduce((sum, line) => sum + height(line), 0);
  const clamp = (y: number) => Math.max(0, Math.min(y, total() - innerHeight));
  const rect = (line: FakeLine) => {
    let top = above - state.scrollY;
    for (const other of state.lines) {
      if (other === line) break;
      top += height(other);
    }
    return { top, bottom: top + height(line) };
  };
  const element = (line: FakeLine) => ({ id: line.id, getBoundingClientRect: () => rect(line) });
  const part = (of: FakeLine[]) => ({
    id: "transcript",
    outerHTML: JSON.stringify(of),
    lines: of,
    querySelectorAll: (selector: string) => {
      assert.equal(selector, "details[id]");
      return of.filter((line) => line.body !== undefined);
    },
    replaceWith: (fresh: { lines: FakeLine[] }) => (state.lines = fresh.lines),
  });
  const document = {
    hidden: true,
    title: "",
    documentElement: {
      get scrollHeight() {
        return total();
      },
    },
    getElementById: (id: string) => {
      if (id === "live") return { dataset: {} };
      const line = state.lines.find((one) => one.id === id);
      return line ? element(line) : null;
    },
    querySelectorAll: (selector: string) => {
      if (selector === "[data-live] [id]") return state.lines.map(element);
      if (selector === "details[open][id]") return state.lines.filter((line) => line.open).map(element);
      if (selector === "[data-live]") return [part(state.lines)];
      throw new Error(`The fake page has no ${selector}.`);
    },
    importNode: (node: unknown) => node,
    addEventListener: () => {},
  };
  const window = {
    innerHeight,
    get scrollY() {
      return state.scrollY;
    },
    scrollBy: (_x: number, y: number) => (state.scrollY = clamp(state.scrollY + y)),
    scrollTo: (_x: number, y: number) => (state.scrollY = clamp(y)),
  };
  const context: Record<string, unknown> = { document, window, setTimeout: () => {}, location: { pathname: "/" } };
  runInNewContext(readFileSync(new URL("../page/page.js", import.meta.url), "utf8"), context);
  const swap = context.swap as (next: unknown) => void;
  return {
    /** Swaps in the page the server gave next, whose details all come closed. */
    swap: (next: FakeLine[]) => swap({ title: "", getElementById: (id: string) => (id === "transcript" ? part(next) : null) }),
    get scrollY() {
      return state.scrollY;
    },
    line: (id: string) => {
      const line = state.lines.find((one) => one.id === id);
      assert.ok(line, `the page has ${id}`);
      return { ...rect(line), open: line.open === true };
    },
  };
}

/**
 * Twenty tool calls and a long result, then `more` new tool calls, then the live line. The page
 * the server gives has every details closed, and the reader may have opened the result.
 */
function transcript(open: boolean, more = 0): FakeLine[] {
  const calls = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `line-${from + i}`, height: 30, body: 60 }));
  return [...calls(0, 20), { id: "line-20", height: 30, body: 2000, open }, ...calls(21, more), { id: "live-agent", height: 40 }];
}

test("a refresh keeps open the result the reader opened and keeps the part they read at the top of the window, also when the line after it moves", async () => {
  // The reader opened the last result and reads 300 pixels into it. The live line is below the window.
  const reading = fakePage(transcript(true), 120 + 20 * 30 + 300);
  assert.deepEqual(reading.line("line-20"), { top: -300, bottom: 1730, open: true });
  assert.equal(reading.line("live-agent").top, 1730);
  // Two new lines come before the live line, which moves down.
  reading.swap(transcript(false, 2));
  assert.deepEqual(reading.line("line-20"), { top: -300, bottom: 1730, open: true }, "the result stays open where the reader was");
  assert.equal(reading.line("live-agent").top, 1730 + 2 * 30, "the live line moved down");

  // The reader is above the transcript, so no line holds the top of the window: the first line in the window stays.
  const above = fakePage(transcript(true), 50);
  assert.equal(above.line("line-0").top, 70);
  above.swap(transcript(false, 2));
  assert.deepEqual([above.scrollY, above.line("line-0").top, above.line("line-20").open], [50, 70, true]);
});
