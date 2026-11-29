import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Activity, SousCall, StepDetail } from "../src/api/contract.ts";
import { STATUS_LABEL } from "../src/ui/status-icon.tsx";
import { CAN, detail, iso, open, runPage, serve, step } from "./helpers/run-page.tsx";

// The program's own subagents of a step call, in the step's panel: each with its type, what it was
// asked and how it ended, its activity apart from the step's own lines, and the sous calls it made.
// A subagent goes by its type and its id, such as "Explore task-1".

type Subagent = NonNullable<StepDetail["subagents"]>[number];

const explore: Subagent = { id: "task-1", type: "Explore", description: "Find the parser's tests", ended: "completed" };
const fixer: Subagent = { id: "task-2", type: "general-purpose", description: "Fix the tokenizer", ended: "failed" };
const halted: Subagent = { id: "task-3", type: "Plan", description: "Plan the change", ended: "stopped" };

/** The parser run, ended, with its agent step "build". */
const ended = runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, steps: [step(1, "build", { kind: "agent" })] });
const agentDetail = (more: Partial<StepDetail> = {}) => detail("build", { kind: "agent", command: undefined, output: undefined, prompt: "Build the parser.", ...more });

let seq = 0;
const line = (kind: Activity["kind"], text: string, more: Partial<Activity> = {}): Activity => ({ seq: ++seq, at: iso(seq * 1000), kind, text, ...more });

/** The step's panel, once its call is read. */
async function panel() {
  const drop = await screen.findByRole("region", { name: "Details of build" });
  await within(drop).findByText("Prompt as sent");
  return drop;
}

/** The items of the panel's Subagents list. */
const subagentsIn = (drop: HTMLElement) => within(within(drop).getByRole("list", { name: "Subagents" })).getAllByRole("listitem");

describe("a step's subagents", () => {
  test("a step's panel lists each subagent of its turn with its type, what it was asked and how it ended", async () => {
    serve([ended], [agentDetail({ subagents: [explore, fixer, halted] })]);
    open("/runs/r1?step=%2Fa");
    const items = subagentsIn(await panel());
    expect(items).toHaveLength(3);
    for (const [item, one, how] of [
      [items[0]!, explore, STATUS_LABEL.done],
      [items[1]!, fixer, STATUS_LABEL.failed],
      [items[2]!, halted, STATUS_LABEL.stopped],
    ] as const) {
      expect(item).toHaveTextContent(one.type!);
      expect(item).toHaveTextContent(one.description!);
      expect(item).toHaveTextContent(one.id);
      expect(within(item).getByRole("img", { name: how })).toBeInTheDocument();
    }
  });

  test("a subagent's activity shows under that subagent, apart from the step's own lines", async () => {
    const activity = [
      line("text", "I will ask a helper to find the tests."),
      line("tool", "{}", { tool: "Agent" }),
      line("tool", '{"pattern":"*.test.ts"}', { tool: "Glob", subagent: "task-1" }),
      line("text", "The tests are in test/parser.", { subagent: "task-1" }),
      line("text", "The helper found them.", {}),
    ];
    serve([ended], [agentDetail({ subagents: [explore], activity })]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    const group = within(drop).getByRole("group", { name: "Activity of subagent Explore task-1" });
    expect(group).toHaveTextContent("Glob");
    expect(group).toHaveTextContent("The tests are in test/parser.");
    expect(group).not.toHaveTextContent("I will ask a helper");
    expect(group).not.toHaveTextContent("The helper found them.");
    expect(within(drop).getByText("I will ask a helper to find the tests.")).toBeInTheDocument();
    expect(within(drop).getByText("The helper found them.")).toBeInTheDocument();
  });

  test("a subagent with no end yet shows as running", async () => {
    const running = runPage({ status: "running", statusText: "Running", pauseReason: undefined, can: CAN, steps: [step(1, "build", { kind: "agent", status: "running" })] });
    const { ended: _, ...going } = explore;
    serve([running], [agentDetail({ status: "running", subagents: [going, fixer] })]);
    open("/runs/r1?step=%2Fa");
    const items = subagentsIn(await panel());
    expect(within(items[0]!).getByRole("img", { name: STATUS_LABEL.running })).toBeInTheDocument();
    expect(within(items[1]!).queryByRole("img", { name: STATUS_LABEL.running })).toBeNull();
  });

  test("a subagent with no end on a call that ended shows no running state, and says no end was seen", async () => {
    const failed = runPage({ status: "paused", statusText: "Paused", pauseReason: undefined, can: CAN, steps: [step(1, "build", { kind: "agent", status: "failed" })] });
    const { ended: _, ...unended } = explore;
    serve([failed], [agentDetail({ status: "failed", subagents: [unended] })]);
    open("/runs/r1?step=%2Fa");
    const [item] = subagentsIn(await panel());
    expect(within(item!).queryByRole("img", { name: STATUS_LABEL.running })).toBeNull();
    expect(item).toHaveTextContent("No end seen");
  });

  test("a refused call from a subagent names the subagent", async () => {
    const refused: SousCall = { tool: "report", args: { status: "done", result: "ok" }, turn: 0, accepted: false, code: "subagent_report", text: "Only the step's own session reports.", subagent: "task-1" };
    const own: SousCall = { tool: "report", args: { status: "done", result: "ok" }, turn: 0, accepted: true, text: "Recorded." };
    serve([ended], [agentDetail({ subagents: [explore], sousCalls: [refused, own] })]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    const [first, second] = within(within(drop).getByRole("list", { name: "Sous calls" })).getAllByRole("listitem");
    expect(first).toHaveTextContent("From subagent Explore task-1");
    expect(second).not.toHaveTextContent("From subagent");
  });

  test("a step with no subagent shows no Subagents part", async () => {
    serve([ended], [agentDetail()]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    expect(within(drop).queryByText("Subagents")).toBeNull();
  });
});
