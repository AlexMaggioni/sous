import type { RunView } from "@sous-run/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { acts, homeWith, openAt, rowOf } from "./helpers/app.tsx";
import { QUESTION, runViews } from "./helpers/run-views.ts";

// sous's own question (decision 107): after three turns in a row with no handoff, sous asks the
// person about the entry, and the wait and the question event carry from "sous". Every place the
// page shows the question reads "sous asks about <entry>:", then the bare text: the needs card on
// Home, the strip under the run's canvas, the thread's row and the step's panel. The usual tell box
// answers it, with a tell to the entry.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const BARE = "decide.1 ended three turns in a row without calling handoff. Tell it what to do, or stop the run.";

/** ticket 8's run r-3f9a, whose decide.1 waits, with sous's question in place of the agent's. */
const asked = runViews["r-3f9a"]!;
const sousAsks: RunView = {
  ...asked,
  events: asked.events.map((event) => (event.kind === "question" ? { ...event, text: BARE, from: "sous" } : event)),
  waits: asked.waits.map((wait) => ({ ...wait, text: BARE, from: "sous" })),
};
const views = { ...runViews, [sousAsks.id]: sousAsks };

test("Home's needs card reads sous asks about decide.1, then the bare text, its answer is a tell to decide.1, and its title opens the run", async () => {
  const user = userEvent.setup();
  openAt("/", homeWith([rowOf(sousAsks)]));
  const main = within(await screen.findByRole("main"));
  const card = (await main.findAllByRole("article", { name: sousAsks.title }))[0] as HTMLElement;
  expect(card.querySelector(".ihead .asks-h")).toHaveTextContent(/^sous asks about decide\.1:$/);
  expect(card.querySelector(".ihead .who")).toHaveTextContent(/^decide\.1$/);
  expect(within(card).queryByText("asks you")).toBeNull();
  expect(card.querySelector(".q")).toHaveTextContent(new RegExp(`^${BARE.replace(/\./g, "\\.")}$`));

  await user.type(within(card).getByRole("textbox", { name: "Your answer" }), "Use SQLite.");
  await user.click(within(card).getByRole("button", { name: "Send answer" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-3f9a/tell", body: { text: "Use SQLite.", entry: "decide.1" } })]));

  await user.click(within(card).getByRole("link", { name: sousAsks.title }));
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-3f9a"));
});

test("the strip under the run's canvas and the thread's row read sous asks about decide.1, then the bare text, and the box answers it with a tell", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-3f9a", undefined, { views });
  const pane = await screen.findByRole("complementary", { name: "Thread" });
  await waitFor(() => expect(pane.querySelector('[data-kind="question"]')).not.toBeNull());

  const strip = document.querySelector<HTMLElement>(".canvas-wrap .peek.needs")!;
  expect(strip.querySelector(".ph1")).toHaveTextContent(/^sous asks about decide\.1:$/);
  expect(strip.querySelector(".pt")).toHaveTextContent(BARE);

  const row = pane.querySelector<HTMLElement>('[data-kind="question"]')!;
  expect(row).toHaveClass("msg", "asks");
  expect(row.querySelector(".asks-h")).toHaveTextContent(/^sous asks about decide\.1:$/);
  expect(row.querySelector(".mh")).not.toHaveTextContent("asks you");
  expect(row.querySelector(".mt")).toHaveTextContent(BARE);

  const box = within(pane).getByRole("textbox", { name: "Your answer" });
  await user.type(box, "Use SQLite.");
  await user.click(within(pane).getByRole("button", { name: "Send answer" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-3f9a/tell", body: { text: "Use SQLite.", entry: "decide.1" } })]));
});

/** The section of the step panel's entry decide.1 that shows the question that waits. */
async function asksSection(): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(".step-pop")).not.toBeNull());
  const entry = within(document.querySelector<HTMLElement>(".step-pop")!).getByRole("region", { name: "Entry decide.1" });
  await waitFor(() => expect(entry.querySelector(".asks-sec")).not.toBeNull());
  return entry.querySelector<HTMLElement>(".asks-sec")!;
}

test("the step's panel shows sous's question that waits as sous asks about decide.1, then the bare text", async () => {
  openAt("/runs/r-3f9a?step=decide", undefined, { views });
  const asks = await asksSection();
  expect(asks.querySelector(".lbl")).toHaveTextContent(/^sous asks about decide\.1:$/);
  expect(asks.querySelector(".quote")).toHaveTextContent(BARE);
});

test("the step's panel shows an agent's own question that waits as It asks you, then its text", async () => {
  openAt("/runs/r-3f9a?step=decide");
  const asks = await asksSection();
  expect(asks.querySelector(".lbl")).toHaveTextContent(/^It asks you$/);
  expect(asks.querySelector(".quote")).toHaveTextContent(QUESTION);
});
