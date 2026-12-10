import { screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { HelperRow } from "../src/api/contract.ts";
import { HelperCard } from "../src/member/helper-card.tsx";
import { homeWith, renderAt } from "./helpers/app.tsx";

// The card of a helper (dynamic workflows DESIGN.md section 6, "On the page"): besides who started
// it, it shows the starter's reason, what the helper is (a plain session, an agent, or a workflow
// with its members), each member's harness, model and effort, its folder under the person's home
// as ~/..., and its branch when it has one. A helper that works in its starter's worktree shows the
// starter's branch and says it shares it with its starter. A workflow whose file is in neither workflow
// folder is made for this run. homeWith gives the person's home as /home/me.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** A done helper of lead in r-top, a plain session on Claude Code in lead's folder, with `more` over it. */
function helperWith(more: Partial<HelperRow>): HelperRow {
  return {
    id: "r-probe",
    name: "probe",
    member: "lead",
    status: "done",
    needsYou: false,
    depth: 1,
    task: "Check the date parser alone.",
    result: "The parser drops the week number.",
    joined: false,
    join: { run: "r-probe", member: "probe", can: true, command: "sous join r-probe probe" },
    kind: "session",
    members: [{ name: "probe", harness: "claude" }],
    place: "folder",
    folder: "/home/me/work/web",
    ...more,
  };
}

/** The card's rows, each label with its value, once the card shows its folder under the person's home. */
async function rowsOf(helper: HelperRow): Promise<Map<string, HTMLElement>> {
  await renderAt(<HelperCard helper={helper} ended titleId="helper-title" onClose={() => {}} />, "/runs/r-top", homeWith([]));
  await screen.findByText(/^~\//);
  const rows = new Map<string, HTMLElement>();
  for (const label of document.querySelectorAll("dl.kv > dt")) {
    const value = label.nextElementSibling;
    if (value instanceof HTMLElement) rows.set(label.textContent ?? "", value);
  }
  return rows;
}

const text = (rows: Map<string, HTMLElement>, label: string) => rows.get(label)?.textContent;

test("a plain session shows the starter's reason, what it is, its settings and the folder it shares", async () => {
  const why = "Check the parser alone, before the fix.";
  const rows = await rowsOf(helperWith({ why, members: [{ name: "probe", harness: "claude", model: "sonnet", effort: "high" }] }));
  expect(text(rows, "Why")).toBe(why);
  expect(text(rows, "What")).toBe("A plain session");
  expect(text(rows, "Settings")).toBe("Claude Code, sonnet, high effort");
  expect(text(rows, "Folder")).toBe("~/work/web");
  expect(rows.has("Branch")).toBe(false);
  expect(text(rows, "Session")).toBe("r-probe");
});

test("an agent names itself and its harness, and a helper started with no reason has no Why", async () => {
  const rows = await rowsOf(helperWith({ name: "critic", kind: "agent", members: [{ name: "critic", harness: "codex", model: "gpt-fake" }] }));
  expect(rows.has("Why")).toBe(false);
  expect(text(rows, "What")).toBe("The agent critic");
  expect(text(rows, "Settings")).toBe("Codex, gpt-fake");
});

test("a member with no model of its own says it runs the program's default model", async () => {
  const rows = await rowsOf(helperWith({ members: [{ name: "probe", harness: "claude", effort: "low" }] }));
  expect(text(rows, "Settings")).toBe("Claude Code, the program's default model, low effort");
});

test("a workflow made for this run lists each member's settings, in its worktree on its branch", async () => {
  const rows = await rowsOf(
    helperWith({
      name: "fix-loop",
      kind: "workflow",
      workflow: { name: "fix-loop", file: "/home/me/work/web/plans/fix-loop.md", made: true },
      members: [
        { name: "fixer", harness: "claude", model: "sonnet" },
        { name: "checker", harness: "codex", model: "gpt-fake", effort: "high" },
      ],
      place: "worktree",
      folder: "/home/me/.sous/worktrees/r-loop",
      branch: "sous/r-loop",
    }),
  );
  expect(text(rows, "What")).toBe("The workflow fix-loop, made for this run");
  expect(rows.has("Settings")).toBe(false);
  const members = rows.get("Members");
  expect([...(members?.children ?? [])].map((line) => line.textContent)).toEqual(["fixer: Claude Code, sonnet", "checker: Codex, gpt-fake, high effort"]);
  expect(text(rows, "Folder")).toBe("~/.sous/worktrees/r-loop");
  expect(text(rows, "Branch")).toBe("sous/r-loop");
});

test("a helper in its starter's worktree shows the starter's branch and says it shares it with its starter", async () => {
  const rows = await rowsOf(helperWith({ folder: "/home/me/.sous/worktrees/r-top", branch: "sous/r-top", sharedBranch: true }));
  expect(text(rows, "Folder")).toBe("~/.sous/worktrees/r-top");
  expect(text(rows, "Branch")).toBe("sous/r-top, shared with lead");
});

test("a saved workflow is named without the mark", async () => {
  const rows = await rowsOf(
    helperWith({
      name: "ticket",
      kind: "workflow",
      workflow: { name: "ticket", file: "/home/me/work/web/.sous/workflows/ticket.md" },
      members: [{ name: "implementer", harness: "claude" }],
    }),
  );
  expect(text(rows, "What")).toBe("The workflow ticket");
});

test("a helper that asks its starter shows Asked and the question in place of its work", async () => {
  await rowsOf(helperWith({ status: "waiting", result: undefined, asks: "Which database?" }));
  expect(document.querySelector(".now")?.textContent).toBe("Asked lead: Which database?");
});

test("a helper that still runs while one of its members asked its starter shows Asked and the question", async () => {
  await rowsOf(helperWith({ status: "running", result: undefined, asks: "Which database?" }));
  expect(document.querySelector(".now")?.textContent).toBe("Asked lead: Which database?");
});

test("a helper that stopped with its question open says it stopped, not what it asked", async () => {
  await rowsOf(helperWith({ status: "stopped", result: undefined, asks: "Which database?" }));
  expect(document.querySelector(".now")?.textContent).toBe("Stopped before it sent a result.");
});
