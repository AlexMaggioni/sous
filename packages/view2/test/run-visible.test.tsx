import type { EventView, RunView, TranscriptLine } from "@sous-run/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { visible } from "../src/visible.ts";
import { openAt } from "./helpers/app.tsx";
import { runViews } from "./helpers/run-views.ts";

// The run page's plain-text rows show a character that hides or moves text as its code, as
// visible() writes it: the strip under the canvas, the line of an entry at work, the output of a
// handoff script that refused, and the folded lines of a transcript.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A right-to-left override, and the code the page shows for it. */
const RLO = "‮";
const RLO_SHOWN = "\\u{202e}";

/** Opens the run page of `id` with `view` in place of its run view, once its thread shows. */
async function pageWith(view: RunView): Promise<HTMLElement> {
  openAt(`/runs/${view.id}`, undefined, { views: { ...runViews, [view.id]: view } });
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  await waitFor(() => expect(pane.querySelector("[data-kind]")).not.toBeNull());
  return pane;
}

test("visible() writes a hidden character as its code", () => {
  expect(visible(`a${RLO}b`)).toBe(`a${RLO_SHOWN}b`);
});

test("the strip shows a hidden character of the question that waits as its code", async () => {
  const run = runViews["r-3f9a"]!;
  await pageWith({ ...run, waits: [{ ...run.waits[0]!, text: `Which code word${RLO}?` }] });
  expect(document.querySelector(".peek.needs .pt")).toHaveTextContent(`Which code word${RLO_SHOWN}?`);
});

test("the strip shows a hidden character of the last handoff's first line as its code", async () => {
  const run = runViews["r-7k2m"]!;
  const events = run.events.map((event) => (event.kind === "handoff" ? { ...event, message: `Saved the${RLO} export.\n\nMore.` } : event));
  await pageWith({ ...run, events });
  expect(document.querySelector(".canvas-wrap .peek .pt")).toHaveTextContent(`Saved the${RLO_SHOWN} export.`);
});

test("the line of an entry at work shows a hidden character of what it does now as its code", async () => {
  const run = runViews["r-7k2m"]!;
  const steps = run.frame.steps.map((step) =>
    step.id === "review" ? { ...step, entries: step.entries.map((entry) => ({ ...entry, now: `Reading src/${RLO}export.ts` })) } : step,
  );
  const pane = await pageWith({ ...run, frame: { ...run.frame, steps } });
  expect(pane.querySelector(".line.live .lt")).toHaveTextContent(`review.1 is Reading src/${RLO_SHOWN}export.ts`);
});

test("the thread's row of a refused handoff shows a hidden character of the script's output as its code", async () => {
  const run = runViews["r-7k2m"]!;
  const last = run.events.at(-1)!;
  const refused = { kind: "refused", entry: "review.1", why: "script", text: `FAIL${RLO} src/export.test.ts`, seq: last.seq + 1, at: last.at, frame: "" } as EventView;
  const pane = await pageWith({ ...run, events: [...run.events, refused] });
  expect(pane.querySelector('.msgs [data-kind="refused"] .out-text')).toHaveTextContent(`FAIL${RLO_SHOWN} src/export.test.ts`);
});

test("a transcript's folded lines show a hidden character of a tool's name, its one line and a subagent's name as its code", async () => {
  const lines: TranscriptLine[] = [
    { role: "assistant", kind: "toolCall", text: `{"command":"ls${RLO}"}`, toolName: `Bash${RLO}`, at: 1 },
    { role: "tool", kind: "toolResult", text: `total${RLO} 0`, at: 2 },
    { role: "assistant", kind: "text", text: "Looking.", subagent: `Expl${RLO}ore`, at: 3 },
  ];
  openAt("/runs/r-3f9a/transcript?entry=decide.1", undefined, { transcripts: { "r-3f9a decide.1": lines } });
  const main = await screen.findByRole("main");
  await waitFor(() => expect(main.querySelector(".t-lines")?.children.length).toBe(3));
  const [call, result, sub] = [...main.querySelector(".t-lines")!.children] as HTMLElement[];
  expect(call!.querySelector(".t-name")).toHaveTextContent(`Bash${RLO_SHOWN}`);
  expect(call!.querySelector(".t-one")).toHaveTextContent(`{"command":"ls${RLO_SHOWN}"}`);
  expect(result!.querySelector(".t-one")).toHaveTextContent(`total${RLO_SHOWN} 0`);
  expect(within(sub!).getByRole("button")).toHaveTextContent(`Subagent Expl${RLO_SHOWN}ore1 line`);
});
