import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import type { Flow, Room, Step } from "../src/api/contract.ts";
import { runGraph } from "../src/graph/overlay.ts";
import { findPart } from "../src/graph/tree.ts";
import { CAN, detail, open, runPage, serve, step } from "./helpers/run-page.tsx";

// A room member that started a helper in its turn: the room's panel still names the member with a
// link to its lane, and names the helper, which is no member, with no link.

const text: Flow = { nodes: [{ t: "step", id: "p", line: 1, kind: "room", label: "plan", members: ["a", "b"], prompt: "Agree on a plan." }], notes: [] };
const turn = (i: number, label: string, more: Partial<Step> = {}) => step(i, label, { kind: "agent", room: { name: "plan", call: 1 }, ...more });
const room: Room = {
  scope: "r1",
  name: "plan",
  call: 1,
  goal: "Agree on a plan.",
  members: ["a", "b"],
  turns: "together",
  hears: "all",
  rounds: 1,
  transcript: [
    { round: 1, from: "a", to: "b", text: "fix checks the parser." },
    { round: 1, from: "b", to: "fix", text: "Thanks." },
  ],
  ended: "agreed",
};
/** a's turn started the helper fix. */
const STEPS = [turn(1, "a"), turn(2, "b"), step(3, "fix", { kind: "agent", parent: { session: "a", turn: 0, key: "r1:1" } })];

test("a member that started a helper keeps its link to its lane, and the helper gets none", async () => {
  const lane = findPart(runGraph({ flow: text, steps: STEPS, rooms: [room], status: "done" }).graph, "r1:1")!.key;
  serve([runPage({ status: "done", statusText: "Done", pauseReason: undefined, can: CAN, flow: text, steps: STEPS, rooms: [room] })], [detail("a", { kind: "agent", command: undefined, output: undefined, prompt: "Round 1" })]);
  const router = open("/runs/r1?step=%2Fp");
  const drop = await screen.findByRole("region", { name: "Details of plan" });
  const [first, second] = within(drop).getAllByRole("listitem");
  expect(within(second!).queryByRole("button", { name: "fix" })).toBeNull();
  await userEvent.click(within(first!).getByRole("button", { name: "a" }));
  await waitFor(() => expect(router.state.location.search).toEqual({ step: lane }));
  expect(await screen.findByRole("region", { name: "Details of a" })).toBeInTheDocument();
});
