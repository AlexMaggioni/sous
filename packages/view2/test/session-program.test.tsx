import { screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Program, Run } from "../src/api/contract.ts";
import { SoloCard } from "../src/pages/solo-card.tsx";
import { homeWith, openAt, renderInPage } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// A session's member with no agent file runs on Claude Code, or on Codex when its run set the
// harness: a helper started with harness codex, or sous run --set harness=codex. The solo card and
// the member card's Agent row name the program the member runs on, as MemberView.program gives it.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const PROGRAMS: Array<[Program, string]> = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
];

/** A copy of E's r-8c1d, a session whose one member, agent, has no agent file and runs on `program`. */
function session(program: Program): Run {
  const run = runs["r-8c1d"];
  if (!run) throw new Error("the fixtures have no r-8c1d");
  if (run.size !== "session" || run.members.length !== 1) throw new Error("r-8c1d is no session of one member");
  return { ...run, members: run.members.map((each) => ({ ...each, agentFile: false, program })) };
}

test.each(PROGRAMS)("the solo card of a session on no agent file on %s names that program", (program, name) => {
  const { container } = renderInPage(<SoloCard run={session(program)} />);
  expect(container.querySelector(".solo-n")).toHaveTextContent(`agent a plain ${name} session`);
});

test.each(PROGRAMS)("the member card of a session on no agent file on %s names that program in its Agent row", async (program, name) => {
  openAt("/runs/r-8c1d/agent", homeWith([]), { gets: { "/api/runs/r-8c1d": session(program) } });
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: "agent" });
  const agent = within(card).getByText("Agent", { selector: "dt" });
  expect(agent.nextElementSibling).toHaveTextContent(`none, a plain ${name} session`);
});
