import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Delivery, SousCall, StepDetail } from "../src/api/contract.ts";
import { Deliveries } from "../src/pages/run/deliveries.tsx";
import { CAN, detail, open, runPage, serve, step } from "./helpers/run-page.tsx";

// The messages a step call's turn read at its start, in the step's panel: each in the order it was
// delivered, with its sender, the person, another agent's session and its subagent, or a child with
// what it reported. A say call names whom it went to. A child cannot send a message before stage 5,
// so its message here comes from the contract alone.

/** The parser run, ended, with its agent step "build". */
const ended = runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, steps: [step(1, "build", { kind: "agent" })] });
const agentDetail = (more: Partial<StepDetail> = {}) => detail("build", { kind: "agent", command: undefined, output: undefined, prompt: "Build the parser.", ...more });

const fromPerson: Delivery = { id: "m-1", from: { kind: "person" }, text: "Use the v2 API." };
const fromLead: Delivery = { id: "m-2", from: { kind: "agent", session: "lead" }, text: "The fix needs a test." };
const fromHelper: Delivery = { id: "m-3", from: { kind: "agent", session: "lead", subagent: "task-7" }, text: "The tests are in test/parser." };

/** The step's panel, once its call is read. */
async function panel() {
  const drop = await screen.findByRole("region", { name: "Details of build" });
  await within(drop).findByText("Prompt as sent");
  return drop;
}

/** The items of the panel's Messages list. */
const messagesIn = (drop: HTMLElement) => within(within(drop).getByRole("list", { name: "Messages" })).getAllByRole("listitem");

/** The items of the panel's Sous calls list. */
const callsIn = (drop: HTMLElement) => within(within(drop).getByRole("list", { name: "Sous calls" })).getAllByRole("listitem");

describe("the messages a step's turn read", () => {
  test("a step's panel lists each message delivered in its turn, in order, with its sender", async () => {
    serve([ended], [agentDetail({ deliveries: [fromPerson, fromLead, fromHelper] })]);
    open("/runs/r1?step=%2Fa");
    const items = messagesIn(await panel());
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Use the v2 API.");
    expect(items[1]).toHaveTextContent("From lead");
    expect(items[1]).toHaveTextContent("The fix needs a test.");
    expect(items[1]).not.toHaveTextContent("subagent");
    expect(items[2]).toHaveTextContent("From lead, subagent task-7");
    expect(items[2]).toHaveTextContent("The tests are in test/parser.");
  });

  test("a message from the person says it came from the person", async () => {
    serve([ended], [agentDetail({ deliveries: [fromPerson] })]);
    open("/runs/r1?step=%2Fa");
    const [item] = messagesIn(await panel());
    expect(item).toHaveTextContent("From you");
    expect(item).toHaveTextContent("Use the v2 API.");
  });

  test("a child's message names the child and whether it reported done, failed or asked", async () => {
    const done: Delivery = { id: "m-4", from: { kind: "child", session: "tests-1", event: "done" }, text: "Wrote the tests.", result: { passed: 12 } };
    const failed: Delivery = { id: "m-5", from: { kind: "child", session: "tests-2", event: "failed" }, text: "tests-2 failed: the tests do not build." };
    const asked: Delivery = { id: "m-6", from: { kind: "child", session: "tests-3", event: "asked" }, text: "tests-3 asked the person a question." };
    serve([ended], [agentDetail({ deliveries: [done, failed, asked] })]);
    open("/runs/r1?step=%2Fa");
    const [first, second, third] = messagesIn(await panel());
    expect(first).toHaveTextContent("From child tests-1, done");
    expect(first).toHaveTextContent('{"passed":12}');
    expect(second).toHaveTextContent("From child tests-2, failed");
    expect(second).toHaveTextContent("the tests do not build.");
    expect(third).toHaveTextContent("From child tests-3, asked the person");
  });

  test("a say call shows whom it went to, and a refused say its code", async () => {
    const said: SousCall = { tool: "say", args: { to: ["reviewer", "tester"], text: "Look again." }, turn: 0, accepted: true, text: "Sent to reviewer, tester.", to: ["reviewer", "tester"] };
    const toAll: SousCall = { tool: "say", args: { to: "all", text: "I agree." }, turn: 0, accepted: true, text: "Sent to the room.", to: "all" };
    const refused: SousCall = { tool: "say", args: { to: ["lead"], text: "Done." }, turn: 0, accepted: false, code: "outside_grant", text: "You may reach: reviewer.", to: ["lead"] };
    const report: SousCall = { tool: "report", args: { status: "done" }, turn: 0, accepted: true, text: "Recorded." };
    serve([ended], [agentDetail({ sousCalls: [said, toAll, refused, report] })]);
    open("/runs/r1?step=%2Fa");
    const [first, second, third, fourth] = callsIn(await panel());
    expect(first).toHaveTextContent("To reviewer, tester");
    expect(second).toHaveTextContent("To all");
    expect(third).toHaveTextContent("To lead");
    expect(third).toHaveTextContent("Refused, outside_grant");
    expect(fourth).not.toHaveTextContent(/\bTo\b/);
  });

  test("a message's text and its sender show each hidden character as their code", async () => {
    const hidden: Delivery = { id: "m-7", from: { kind: "agent", session: "le‮ad", subagent: "task​-7" }, text: "Use a‮b.", result: "x⁦y" };
    const call: SousCall = { tool: "say", args: { to: ["rev‮iewer"], text: "Hi." }, turn: 0, accepted: true, text: "Sent.", to: ["rev‮iewer"] };
    serve([ended], [agentDetail({ deliveries: [hidden], sousCalls: [call] })]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    const [item] = messagesIn(drop);
    expect(item).toHaveTextContent("From le\\u{202e}ad, subagent task\\u{200b}-7");
    expect(item).toHaveTextContent("Use a\\u{202e}b.");
    expect(item).toHaveTextContent('"x\\u{2066}y"');
    expect(item!.textContent).not.toMatch(/[‮​⁦]/);
    const [said] = callsIn(drop);
    expect(said).toHaveTextContent("To rev\\u{202e}iewer");
    expect(said!.textContent).not.toMatch(/[‮]/);
  });

  test("a child's result shows as JSON under its text, and a message with no result shows none", () => {
    const done: Delivery = { id: "m-8", from: { kind: "child", session: "tests-1", event: "done" }, text: "Wrote the tests.", result: { passed: 12 } };
    render(<Deliveries deliveries={[done, fromLead]} />);
    const [child, lead] = within(screen.getByRole("list", { name: "Messages" })).getAllByRole("listitem");
    expect(child!.querySelector("code")).toHaveTextContent('{"passed":12}');
    expect(lead!.querySelector("code")).toBeNull();
  });

  test("a turn that read no message shows no Messages part", async () => {
    serve([ended], [agentDetail()]);
    open("/runs/r1?step=%2Fa");
    const drop = await panel();
    expect(within(drop).queryByRole("list", { name: "Messages" })).toBeNull();
  });
});
