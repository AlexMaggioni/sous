import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { ChildRun } from "../src/api/contract.ts";
import { ChildRuns } from "../src/pages/run/child-runs.tsx";
import { loaded, open, runPage, serve } from "./helpers/run-page.tsx";

// The runs a run's steps started, on the run's page, and the link back from a child run's page to
// the run that started it.

const review: ChildRun = { id: "r2", workflow: "review", status: "running", statusText: "Running", startedBy: "lead" };
const fix: ChildRun = { id: "r3", workflow: "fix", status: "done", statusText: "Done", startedBy: "lead" };

/** The Child runs part's items, once the page shows. */
async function childItems() {
  await loaded();
  const part = screen.getByRole("region", { name: "Child runs" });
  return within(part).getAllByRole("listitem");
}

/** The value under a label of the run's header, such as "Started by". */
const factOf = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;

describe("child runs", () => {
  test("lists each child run with its workflow, its status and the session that started it", async () => {
    serve([runPage({ childRuns: [review, fix] })]);
    open("/runs/r1");
    const items = await childItems();
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByRole("link", { name: "review" })).toHaveAttribute("href", "/runs/r2");
    expect(items[0]).toHaveTextContent("Running");
    expect(items[0]).toHaveTextContent("started by lead");
    expect(within(items[1]!).getByRole("link", { name: "fix" })).toHaveAttribute("href", "/runs/r3");
    expect(items[1]).toHaveTextContent("Done");
    expect(items[1]).toHaveTextContent("started by lead");
  });

  test("a child run started outside any session names no session", async () => {
    const { startedBy: _, ...alone } = review;
    serve([runPage({ childRuns: [alone] })]);
    open("/runs/r1");
    const [item] = await childItems();
    expect(within(item!).getByRole("link", { name: "review" })).toHaveAttribute("href", "/runs/r2");
    expect(item).not.toHaveTextContent("started by");
  });

  test("a run with no child runs shows no Child runs part", async () => {
    serve([runPage({ childRuns: [] })]);
    open("/runs/r1");
    await loaded();
    expect(screen.queryByRole("region", { name: "Child runs" })).toBeNull();
    expect(screen.queryByText("Child runs")).toBeNull();
    const { container } = render(<ChildRuns runs={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  test("a child run's page links back to the run that started it", async () => {
    serve([runPage({ startedBy: { run: "r0", session: "lead" } })]);
    open("/runs/r1");
    await loaded();
    const started = factOf("Started by");
    expect(within(started).getByRole("link", { name: "r0" })).toHaveAttribute("href", "/runs/r0");
    expect(started).toHaveTextContent("session lead");
  });

  test("a child run's workflow and its session's label show each hidden character as its code", async () => {
    serve([runPage({ childRuns: [{ ...review, workflow: "re‮view", startedBy: "le​ad" }], startedBy: { run: "r0", session: "lo‮gin" } })]);
    open("/runs/r1");
    const [item] = await childItems();
    expect(within(item!).getByRole("link", { name: "re\\u{202e}view" })).toBeInTheDocument();
    expect(item).toHaveTextContent("started by le\\u{200b}ad");
    expect(factOf("Started by")).toHaveTextContent("session lo\\u{202e}gin");
  });
});
