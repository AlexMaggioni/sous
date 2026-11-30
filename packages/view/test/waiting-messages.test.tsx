import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Delivery, StepDetail } from "../src/api/contract.ts";
import { Deliveries } from "../src/pages/run/deliveries.tsx";
import { CAN, detail, open, runPage, serve, step } from "./helpers/run-page.tsx";

// The messages to a step's session that no turn has read yet (DESIGN "Children"). While the step
// still runs, or after a failed call, a later turn may read them, so the panel lists them under
// Waiting for a turn, each marked Not read yet, where the messages no turn read show once the step
// has ended. None of them says Read by no turn.

const lateDone: Delivery = { id: "m-2", from: { kind: "child", session: "fix-add", event: "done" }, text: "It reported done, with this result:", result: "Add fixed." };
const fromLead: Delivery = { id: "m-1", from: { kind: "agent", session: "lead" }, text: "The fix needs a test." };

const agentDetail = (more: Partial<StepDetail> = {}) => detail("build", { kind: "agent", command: undefined, output: undefined, prompt: "Build the parser.", ...more });

/** The step's panel, once its call is read. */
async function panel() {
  const drop = await screen.findByRole("region", { name: "Details of build" });
  await within(drop).findByText("Prompt as sent");
  return drop;
}

const itemsOf = (drop: HTMLElement, name: string) => within(within(drop).getByRole("list", { name })).getAllByRole("listitem");

describe("the messages waiting for a turn", () => {
  for (const status of ["running", "failed"] as const) {
    test(`a ${status} step's panel lists the message no turn read yet under Waiting for a turn, marked Not read yet, never Read by no turn`, async () => {
      const page = runPage({ status: "running", statusText: "Running", pauseReason: undefined, can: CAN, steps: [step(1, "build", { kind: "agent", status })] });
      serve([page], [agentDetail({ status, deliveries: [fromLead], waiting: [lateDone] })]);
      open("/runs/r1?step=%2Fa");
      const drop = await panel();
      const [item, ...rest] = itemsOf(drop, "Waiting for a turn");
      expect(rest).toHaveLength(0);
      expect(item).toHaveTextContent("From child fix-add, done");
      expect(item).toHaveTextContent('"Add fixed."');
      expect(item).toHaveTextContent("Not read yet");
      expect(within(drop).queryByRole("list", { name: "Messages no turn read" })).toBeNull();
      expect(within(drop).queryByText("Read by no turn")).toBeNull();
      expect(itemsOf(drop, "Messages")[0]).not.toHaveTextContent("Not read yet");
    });
  }

  test("an ended step's panel lists the message no turn read as read by no turn, and nothing as waiting", async () => {
    const page = runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, steps: [step(1, "build", { kind: "agent" })] });
    serve([page], [agentDetail({ unread: [lateDone] })]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    expect(itemsOf(drop, "Messages no turn read")[0]).toHaveTextContent("Read by no turn");
    expect(within(drop).queryByRole("list", { name: "Waiting for a turn" })).toBeNull();
    expect(within(drop).queryByText("Not read yet")).toBeNull();
  });

  test("the list of messages waiting for a turn marks each one Not read yet", () => {
    render(<Deliveries deliveries={[lateDone]} waiting />);
    const [item] = within(screen.getByRole("list", { name: "Waiting for a turn" })).getAllByRole("listitem");
    expect(item).toHaveTextContent("Not read yet");
    expect(item).not.toHaveTextContent("Read by no turn");
  });
});
