// Folders of files for the tests of the files ticket: a project, a home, and the example of design
// 3.1 with its agents. Also a fixed answer for what the programs offer, so no program starts.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Asked, Offers } from "../../src/settings.js";

/** The `t` of a test, for its cleanup. */
export interface Cleanup {
  after(fn: () => void): void;
}

/** Writes each file of `files`, by its path from `dir`, making the folders it needs. */
export function write(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** A new folder that holds `files`, removed after the test. Its path has no link in it. */
export function folder(t: Cleanup, files: Record<string, string> = {}): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sous-files-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  write(dir, files);
  return dir;
}

/** Makes `dir` a git repository with one commit of everything in it. */
export function commitAll(dir: string): void {
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "start"]]) {
    const ran = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    if (ran.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${ran.stderr}`);
  }
}

/** The models each program lists in these tests. */
export const MODELS = { claude: ["default", "sonnet", "opus", "haiku"], codex: ["gpt-5.5", "gpt-5.5-mini"] };

/** What the programs offer in these tests: each is ready and lists MODELS. It records what it was asked. */
export function fixedOffers(asked: Asked[] = []): (ask: Asked) => Promise<Offers> {
  return async (ask) => {
    asked.push(ask);
    const offers: Offers = {};
    for (const program of ["claude", "codex"] as const) {
      if (ask[program] === "models") offers[program] = { models: MODELS[program] };
      else if (ask[program] === "ready") offers[program] = {};
    }
    return offers;
  };
}

/** Offers that list no model, so no model is checked. */
export const noModels = async (): Promise<Offers> => ({});

/** The workflow of design 3.1, as `sous init` writes it. */
export const TICKET = `name: ticket
description: Plan a ticket, get the plan approved, implement it behind a test script, review it from two sides at once, and wrap it up.
inputs:
  ticket:
    type: string
    required: true
    description: The ticket to deliver, as text.
context: |
  You work on the repository in your folder. This run delivers one ticket:

  {{ticket}}
defaults:
  model: sonnet
steps:
  - id: plan
    agent: planner
    prompt: Read the code the ticket touches and write the plan.
    outputs:
      plan.md: The plan, as numbered steps, each with the files it changes and how to test it.

  - id: approve-plan
    approval: Read the plan. Approve it, or send it back with a note.
    inputs: [plan/plan.md]
    to:
      - step: implement
        name: approve
      - step: plan
        name: revise
        when: The plan needs changes. The note says which.

  - id: implement
    agent: implementer
    prompt: Implement the plan with its tests, then commit your work on this branch.
    inputs: [plan/plan.md]
    handoff:
      - .sous/scripts/tests.sh
    max_entries: 3

  - id: review
    parallel:
      - id: correctness
        agent: reviewer
        prompt: Review the last commits for bugs against the plan. Change no file.
        inputs: [plan/plan.md]
        outputs:
          findings.md: Each blocker with its file and line, or "No blockers."
      - id: tests
        agent: reviewer
        prompt: Review the tests of the last commits. Name each behavior of the plan no test covers. Change no file.
        inputs: [plan/plan.md]
        outputs:
          findings.md: Each missing test, or "No blockers."

  - id: decide
    agent: reviewer
    fresh: true
    prompt: Read both findings files and decide whether the change can ship.
    inputs: [review/correctness/findings.md, review/tests/findings.md]
    outputs:
      verdict.json:
        description: Your decision.
        schema:
          type: object
          required: [ship, blockers]
          properties:
            ship: { type: boolean }
            blockers: { type: array, items: { type: string } }
    to:
      - step: implement
        when: A finding is a blocker. Your message lists each one.
      - step: wrap-up
        when: No finding is a blocker.

  - id: wrap-up
    workflow: wrap-up
    with:
      ticket: "{{ticket}}"
`;

/** The nested workflow of design 3.1. */
export const WRAP_UP = `name: wrap-up
description: Run the tests one last time and write the summary of a delivered ticket.
inputs:
  ticket: { type: string, required: true }
steps:
  - id: last-tests
    script: .sous/scripts/tests.sh
  - id: summary
    prompt: Write the summary of what this run changed for the ticket "{{ticket}}", from the git log of this branch.
    outputs:
      summary.md: What changed, how it was tested, and what the reviewer should look at first.
`;

/** The agent file of design 4.1. */
export const IMPLEMENTER = `---
description: Writes the change and its tests.
harness: claude
model: sonnet
effort: high
skills: [tdd]
mcp_servers:
  linear:
    command: npx
    args: [-y, "@linear/mcp"]
    env: { LINEAR_API_KEY: "\${LINEAR_API_KEY}" }
  docs:
    url: https://mcp.example.com/docs
tools:
  deny: [WebSearch]
avatar: { shape: hex, color: teal }
---
You implement one plan at a time, tests first. Run the tests before you hand off, and say in your
message what you ran.
`;

/** The project of design 3.1: both workflows, the three agents and the test script. */
export const EXAMPLE: Record<string, string> = {
  ".sous/workflows/ticket.yaml": TICKET,
  ".sous/workflows/wrap-up.yaml": WRAP_UP,
  ".sous/agents/planner.md": "---\ndescription: Plans a ticket.\n---\nYou plan.\n",
  ".sous/agents/implementer.md": IMPLEMENTER,
  ".sous/agents/reviewer.md": "---\ndescription: Reviews a change.\nmodel: opus\n---\nYou review.\n",
  ".sous/scripts/tests.sh": "#!/bin/sh\nexit 0\n",
};
