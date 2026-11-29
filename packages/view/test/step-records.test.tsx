import { cleanup, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { SousCall } from "../src/api/contract.ts";
import { rowId } from "../src/plan/steps-list.tsx";
import { CAN, detail, loaded, open, runPage, serve, step } from "./helpers/run-page.tsx";

// What the protocol recorded of each step, on the run's page: the recovery counts in the step's
// facts, on its Steps row and as the run's total in the header, and the calls its agent made to
// sous's tools in the step's panel. A step that failed shows them as a step that ended does.

const took = { refusedStops: 1, statusQuestions: 0, refusedCalls: 2 };
const asked = { refusedStops: 0, statusQuestions: 1, refusedCalls: 0 };

/** The parser run, ended, with an agent step "build" and a code step "test". */
const ended = (build: Parameters<typeof step>[2] = {}, test: Parameters<typeof step>[2] = {}) =>
  runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, steps: [step(1, "build", { kind: "agent", ...build }), step(2, "test", test)] });
const agentDetail = (more: Parameters<typeof detail>[1] = {}) => detail("build", { kind: "agent", command: undefined, output: undefined, prompt: "Build the parser.", ...more });

/** A step's row in the Steps view, by its part's key. */
const rowOf = (key: string) => document.getElementById(rowId(key)) as HTMLElement;

/** The value beside a label, in the step's facts or the run's header. */
const valueOf = (inside: HTMLElement, label: string) => within(inside).getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;

const refused: SousCall = { tool: "say", args: { to: "fix", text: "Look again." }, turn: 0, accepted: false, code: "outside_grant", text: "You may reach: impl.", subagent: "task-1" };
const report: SousCall = { tool: "report", args: { status: "done", result: "ok" }, turn: 0, accepted: true, text: "Recorded." };

/** The step's panel, once its call is read. */
async function panel() {
  const drop = await screen.findByRole("region", { name: "Details of build" });
  await within(drop).findByText("Prompt as sent");
  return drop;
}

describe("a step's recovery counts", () => {
  test("a step's panel shows its refused stops, status questions and refused calls", async () => {
    serve([ended({ recoveries: took })], [agentDetail()]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    expect(valueOf(drop, "Refused stops")).toHaveTextContent(/^1$/);
    expect(valueOf(drop, "Status questions")).toHaveTextContent(/^0$/);
    expect(valueOf(drop, "Refused calls")).toHaveTextContent(/^2$/);
  });

  test("a step that took no recovery shows no count rows", async () => {
    serve([ended()], [agentDetail()]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    for (const label of ["Refused stops", "Status questions", "Refused calls"]) expect(within(drop).queryByText(label)).toBeNull();
  });

  test("the header shows the run's total recoveries, and nothing when the total is 0", async () => {
    serve([ended({ recoveries: took }, { recoveries: asked })]);
    open("/runs/r1");
    await loaded();
    const total = took.refusedStops + took.statusQuestions + took.refusedCalls + asked.refusedStops + asked.statusQuestions + asked.refusedCalls;
    expect(valueOf(document.body, "Recoveries")).toHaveTextContent(new RegExp(`^${total}$`));
    cleanup();

    serve([ended()]);
    open("/runs/r1");
    await loaded();
    expect(screen.queryByText("Recoveries")).toBeNull();
  });

  test("a step row in the Steps view marks a step that took a recovery", async () => {
    serve([ended({ recoveries: took })]);
    open("/runs/r1?view=steps");
    await loaded();
    const count = took.refusedStops + took.statusQuestions + took.refusedCalls;
    expect(within(rowOf("/a")).getByRole("img", { name: `Took ${count} recoveries` })).toBeInTheDocument();
    expect(within(rowOf("/b")).queryByRole("img", { name: /recover/ })).toBeNull();
  });
});

describe("a step's sous calls", () => {
  /** The items of the panel's Sous calls list. */
  const callsIn = (drop: HTMLElement) => within(within(drop).getByRole("list", { name: "Sous calls" })).getAllByRole("listitem");

  test("the panel lists each sous call in the order it came, a refused one with its code and its reply", async () => {
    serve([ended()], [agentDetail({ sousCalls: [refused, report] })]);
    open("/runs/r1?step=%2Fa");
    const items = callsIn(await panel());
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("say")).toBeInTheDocument();
    expect(items[0]).toHaveTextContent("Refused, outside_grant");
    expect(items[0]).toHaveTextContent("You may reach: impl.");
    expect(items[0]).toHaveTextContent('{"to":"fix","text":"Look again."}');
    expect(items[0]).toHaveTextContent("From subagent task-1");
    expect(within(items[1]!).getByText("report")).toBeInTheDocument();
    expect(items[1]).toHaveTextContent("Accepted");
    expect(items[1]).toHaveTextContent("Recorded.");
    expect(items[1]).not.toHaveTextContent("Refused");
    expect(items[1]).not.toHaveTextContent("subagent");
  });

  test("a call from the person's joined session says so", async () => {
    serve([ended()], [agentDetail({ sousCalls: [report, { ...report, joined: true }] })]);
    open("/runs/r1?step=%2Fa");
    const items = callsIn(await panel());
    expect(items[0]).not.toHaveTextContent("From your joined session");
    expect(items[1]).toHaveTextContent("From your joined session");
  });

  test("a call's arguments and reply show each hidden character as their code", async () => {
    serve([ended()], [agentDetail({ sousCalls: [{ ...refused, args: { to: "fix", text: "a‮b" }, text: "No such session: fi​x." }] })]);
    open("/runs/r1?step=%2Fa");
    const [item] = callsIn(await panel());
    expect(item).toHaveTextContent('{"to":"fix","text":"a\\u{202e}b"}');
    expect(item).toHaveTextContent("No such session: fi\\u{200b}x.");
    expect(item!.textContent).not.toMatch(/[‮​]/);
  });

  test("a call with no sous call shows no Sous calls part", async () => {
    serve([ended()], [agentDetail()]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    expect(within(drop).queryByText("Sous calls")).toBeNull();
  });
});

describe("the records of a step that failed", () => {
  const failing = { status: "failed" as const, error: "The model refused to answer." };
  const bogus: SousCall = { tool: "report", args: { status: "bogus" }, turn: 0, accepted: false, code: "bad_arguments", text: "Your report does not fit the tool." };

  test("a failed step's panel shows its counts and its refused sous call", async () => {
    const paused = runPage({ status: "paused", statusText: "Paused, a step failed", can: CAN, steps: [step(1, "build", { kind: "agent", ...failing, recoveries: { refusedStops: 1, statusQuestions: 0, refusedCalls: 1 } })] });
    serve([paused], [agentDetail({ ...failing, sousCalls: [bogus] })]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    expect(valueOf(drop, "Refused stops")).toHaveTextContent(/^1$/);
    expect(valueOf(drop, "Status questions")).toHaveTextContent(/^0$/);
    expect(valueOf(drop, "Refused calls")).toHaveTextContent(/^1$/);
    const [item] = within(within(drop).getByRole("list", { name: "Sous calls" })).getAllByRole("listitem");
    expect(item).toHaveTextContent("Refused, bad_arguments");
    expect(item).toHaveTextContent('{"status":"bogus"}');
  });
});
