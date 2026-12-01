import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Delivery, StepDetail } from "../src/api/contract.ts";
import { Deliveries } from "../src/pages/run/deliveries.tsx";
import { CAN, detail, open, runPage, serve, step } from "./helpers/run-page.tsx";

// The messages no turn read, in the step's panel (DESIGN "Children"): a child's result that came
// after its parent's done report reaches nobody, and the page shows it with its sender, marked as
// read by no turn, in the store's order, apart from the messages a turn read. A subagent that sent
// a message goes by its type and its id when the record names its type.

/** The parser run, ended, with its agent step "build". */
const ended = runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, steps: [step(1, "build", { kind: "agent" })] });
const agentDetail = (more: Partial<StepDetail> = {}) => detail("build", { kind: "agent", command: undefined, output: undefined, prompt: "Build the parser.", ...more });

const fromLead: Delivery = { id: "m-1", from: { kind: "agent", session: "lead" }, text: "The fix needs a test." };
const lateDone: Delivery = { id: "m-2", from: { kind: "child", session: "fix-subtract", event: "done" }, text: "It reported done, with this result:", result: "Subtract fixed." };
const lateSay: Delivery = { id: "m-3", from: { kind: "agent", session: "fix-add" }, text: "Add is fixed too." };

/** The step's panel, once its call is read. */
async function panel() {
  const drop = await screen.findByRole("region", { name: "Details of build" });
  await within(drop).findByText("Prompt as sent");
  return drop;
}

const itemsOf = (drop: HTMLElement, name: string) => within(within(drop).getByRole("list", { name })).getAllByRole("listitem");

describe("the messages no turn read", () => {
  test("a step's panel lists each message no turn read with its sender, marked as read by no turn, in order, apart from the messages its turn read", async () => {
    serve([ended], [agentDetail({ deliveries: [fromLead], unread: [lateDone, lateSay] })]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    const read = itemsOf(drop, "Messages");
    expect(read).toHaveLength(1);
    expect(read[0]).toHaveTextContent("The fix needs a test.");
    expect(read[0]).not.toHaveTextContent("Read by no turn");

    const [first, second, ...rest] = itemsOf(drop, "Messages no turn read");
    expect(rest).toHaveLength(0);
    expect(first).toHaveTextContent("From child fix-subtract, done");
    expect(first).toHaveTextContent("It reported done, with this result:");
    expect(first).toHaveTextContent('"Subtract fixed."');
    expect(first).toHaveTextContent("Read by no turn");
    expect(second).toHaveTextContent("From fix-add");
    expect(second).toHaveTextContent("Add is fixed too.");
    expect(second).toHaveTextContent("Read by no turn");
  });

  test("a step whose turn read nothing still shows the messages no turn read", async () => {
    serve([ended], [agentDetail({ unread: [lateDone] })]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    expect(within(drop).queryByRole("list", { name: "Messages" })).toBeNull();
    const [item] = itemsOf(drop, "Messages no turn read");
    expect(item).toHaveTextContent("From child fix-subtract, done");
  });

  test("a step with no message no turn read shows no such part", async () => {
    serve([ended], [agentDetail({ deliveries: [fromLead] })]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    expect(within(drop).queryByRole("list", { name: "Messages no turn read" })).toBeNull();
    expect(within(drop).queryByText("Read by no turn")).toBeNull();
  });

  test("the list of messages no turn read marks each one, and the list of read messages marks none", () => {
    render(<><Deliveries deliveries={[lateDone]} unread /><Deliveries deliveries={[lateSay]} /></>);
    const [late] = within(screen.getByRole("list", { name: "Messages no turn read" })).getAllByRole("listitem");
    expect(late).toHaveTextContent("Read by no turn");
    const [read] = within(screen.getByRole("list", { name: "Messages" })).getAllByRole("listitem");
    expect(read).not.toHaveTextContent("Read by no turn");
  });

  test("a subagent's message names the subagent by its type and its id when the record has its type", async () => {
    const typed: Delivery = { id: "m-4", from: { kind: "agent", session: "lead", subagent: "task-7", subagentType: "Explore" }, text: "The tests are in test/parser." };
    const bare: Delivery = { id: "m-5", from: { kind: "agent", session: "lead", subagent: "task-8" }, text: "No type." };
    serve([ended], [agentDetail({ deliveries: [typed, bare] })]);
    open("/runs/r1?step=%2Fa");
    const [first, second] = itemsOf(await panel(), "Messages");
    expect(first).toHaveTextContent("From lead, subagent Explore task-7");
    expect(second).toHaveTextContent("From lead, subagent task-8");
  });
});
