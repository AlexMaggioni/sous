import type { TranscriptLine } from "@sous-run/sdk";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { calls, openAt } from "./helpers/app.tsx";
import { REFUSED_TEXT, transcripts } from "./helpers/run-views.ts";

// The transcript view (brief item 6), its own route at /runs/$id/transcript?entry=<path>: the
// agent's text as Markdown, each tool call folded to one line that opens, each result folded the
// same way, errors marked, and a subagent's lines grouped. It follows an entry that runs, and keeps
// to the end only while the reader is there.

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Opens the transcript of `entry` of `id`, and returns the page once its lines show. */
async function transcriptOf(id: string, entry: string, served?: Record<string, TranscriptLine[]>): Promise<HTMLElement> {
  openAt(`/runs/${id}/transcript?entry=${encodeURIComponent(entry)}`, undefined, served ? { transcripts: served } : {});
  const main = await screen.findByRole("main");
  await within(main).findByRole("heading", { level: 1, name: `Transcript of ${entry}` });
  await waitFor(() => expect(main.querySelector(".t-lines")?.children.length).toBeGreaterThan(0));
  return main;
}

const transcriptReads = (entry: string) => calls.filter((call) => call.path.startsWith("/api/v1/runs/") && call.path.includes(`/transcript?entry=${encodeURIComponent(entry)}`));

test("an entry's transcript shows its lines in order: the message to it, its tool calls and results folded, and its text as Markdown", async () => {
  const main = await transcriptOf("r-8c1d", "build.1");
  expect(within(main).getByRole("link", { name: "Back to the run" })).toHaveAttribute("href", "/runs/r-8c1d?step=build");
  expect(main.querySelector(".t-state")).toHaveTextContent("done.");
  const lines = [...main.querySelector(".t-lines")!.children];
  expect(lines.map((line) => line.className)).toEqual(["t-user", "t-call", "t-res err", "t-call", "t-call", "t-res", "t-res", "t-text"]);
  expect(within(lines[0] as HTMLElement).getByText("Message to the agent")).toBeInTheDocument();
  expect(lines[0]).toHaveTextContent("This is a test of sous's handoff check.");

  const call = lines[1] as HTMLElement;
  const fold = within(call).getByRole("button");
  expect(fold).toHaveAttribute("aria-expanded", "false");
  expect(call.querySelector(".t-name")).toHaveTextContent("mcp__sous__handoff");
  expect(call.querySelector(".t-one")).toHaveTextContent('{"message":"first try"}');
  expect(call.querySelector("pre")).toBeNull();

  const text = lines[7] as HTMLElement;
  expect(within(text).getAllByRole("code").map((code) => code.textContent)).toEqual(["report.md", "REPORT-2421120570", "words.txt", "WORDS-2643113570"]);
});

test("a folded tool call opens to its input, pretty-printed, and folds again", async () => {
  const user = userEvent.setup();
  const main = await transcriptOf("r-8c1d", "build.1");
  const call = main.querySelectorAll<HTMLElement>(".t-call")[0]!;
  const fold = within(call).getByRole("button");
  await user.click(fold);
  expect(fold).toHaveAttribute("aria-expanded", "true");
  const shown = call.querySelector("pre.out")!;
  expect(fold).toHaveAttribute("aria-controls", shown.id);
  expect(shown.textContent).toBe('{\n  "message": "first try"\n}');
  await user.click(fold);
  expect(fold).toHaveAttribute("aria-expanded", "false");
  expect(call.querySelector("pre")).toBeNull();
});

test("a long line folds to one line of 140 characters, and opens to the whole text", async () => {
  const user = userEvent.setup();
  const main = await transcriptOf("r-8c1d", "build.1");
  const bash = main.querySelectorAll<HTMLElement>(".t-call")[1]!;
  expect(bash.querySelector(".t-name")).toHaveTextContent("Bash");
  const one = bash.querySelector(".t-one")!.textContent!;
  expect(one).toHaveLength(140);
  expect(one.endsWith("…")).toBe(true);
  await user.click(within(bash).getByRole("button"));
  expect(bash.querySelector("pre.out")).toHaveTextContent("Create build.1 folder and save both files");
});

test("a result that failed is marked as an error, and opens to its whole text", async () => {
  const user = userEvent.setup();
  const main = await transcriptOf("r-8c1d", "build.1");
  const failed = main.querySelector<HTMLElement>(".t-res.err")!;
  expect(failed.querySelector(".t-name")).toHaveTextContent("Error");
  expect(failed.querySelector(".bad svg")).not.toBeNull();
  expect(main.querySelectorAll(".t-res.err")).toHaveLength(1);
  const fine = main.querySelectorAll<HTMLElement>(".t-res:not(.err)");
  expect([...fine].map((line) => line.querySelector(".t-name")?.textContent)).toEqual(["Result", "Result"]);
  await user.click(within(failed).getByRole("button"));
  expect(failed.querySelector("pre.out")!.textContent).toBe(REFUSED_TEXT);
});

test("a subagent's lines show grouped under one fold with its name", async () => {
  const user = userEvent.setup();
  const main = await transcriptOf("r-3f9a", "decide.1");
  expect([...main.querySelector(".t-lines")!.children].map((line) => line.className)).toEqual(["t-call", "t-res", "t-sub", "t-text"]);
  const group = main.querySelector<HTMLElement>(".t-sub")!;
  const fold = within(group).getByRole("button", { name: /Subagent Explore/ });
  expect(fold).toHaveTextContent("Subagent Explore2 lines");
  expect(group).not.toHaveTextContent("Looking for notes first.");
  await user.click(fold);
  expect(group).toHaveTextContent("Looking for notes first.");
  expect(group.querySelector(".t-call .t-name")).toHaveTextContent("Grep");
});

test("an error line of the agent is marked, as a note", async () => {
  const main = await transcriptOf("r-7k2m", "review.1");
  const error = within(main).getByRole("note");
  expect(error).toHaveClass("t-err");
  expect(error).toHaveTextContent("You've hit your usage limit.");
  expect(error.querySelector("svg")).not.toBeNull();
});

test("an entry with no line yet says so", async () => {
  openAt("/runs/r-2b7e/transcript?entry=draft.1");
  const main = await screen.findByRole("main");
  expect(await within(main).findByText("No line yet.")).toBeInTheDocument();
});

test("the transcript of an entry that runs follows it, and reads only the lines after those it has", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const lines = [...transcripts["r-7k2m review.1"]!];
  const served = { ...transcripts, "r-7k2m review.1": lines };
  const main = await transcriptOf("r-7k2m", "review.1", served);
  expect(main.querySelector(".t-state")).toHaveTextContent("running, so this view follows it.");
  expect(main.querySelector(".t-lines")!.children).toHaveLength(2);
  expect(transcriptReads("review.1").map((call) => call.path)).toEqual(["/api/v1/runs/r-7k2m/transcript?entry=review.1&after=0"]);

  lines.push({ role: "assistant", kind: "text", text: "The header row is **there**.", at: 1797048672000 });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  await waitFor(() => expect(main.querySelector(".t-lines")!.children).toHaveLength(3));
  expect(within(main).getByText("there").tagName).toBe("STRONG");
  expect(transcriptReads("review.1").at(-1)!.path).toBe("/api/v1/runs/r-7k2m/transcript?entry=review.1&after=2");
});

test("the transcript of an entry that ended does not read again", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const main = await transcriptOf("r-8c1d", "build.1");
  expect(main.querySelector(".t-state")).toHaveTextContent(/^done\.$/);
  const before = transcriptReads("build.1").length;
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(transcriptReads("build.1")).toHaveLength(before);
});

test("the view keeps to the end while the reader is there, and stays where the reader scrolled up to", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const lines = [...transcripts["r-7k2m review.1"]!];
  const main = await transcriptOf("r-7k2m", "review.1", { ...transcripts, "r-7k2m review.1": lines });
  const scroller = main.querySelector(".page.transcript")!.closest<HTMLElement>(".scroll")!;
  // jsdom lays nothing out, so the scroller gets a height of 400 px and 300 px per line.
  let top = 0;
  Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => 400 });
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, get: () => 300 * scroller.querySelector(".t-lines")!.children.length });
  Object.defineProperty(scroller, "scrollTop", { configurable: true, get: () => top, set: (value: number) => (top = value) });
  const add = async (n: number) => {
    lines.push({ role: "assistant", kind: "text", text: `Line ${lines.length + 1}.`, at: 1797048672000 + lines.length });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    await waitFor(() => expect(scroller.querySelector(".t-lines")!.children).toHaveLength(n));
  };

  await add(3);
  expect(top).toBe(900);

  top = 100;
  fireEvent.scroll(scroller);
  await add(4);
  expect(top).toBe(100);

  top = 1200 - 400;
  fireEvent.scroll(scroller);
  await add(5);
  expect(top).toBe(1500);
});

test("the transcript's route names the entry in its URL", async () => {
  await transcriptOf("r-8c1d", "build.1");
  expect(router.state.location.pathname).toBe("/runs/r-8c1d/transcript");
  expect(router.state.location.search).toEqual({ entry: "build.1" });
});
