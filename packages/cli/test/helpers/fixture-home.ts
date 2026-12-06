// The fixture home of the browser stories: mock E's sample data (docs/features/view/mocks/shared/
// data.js and e-graph-chat/data-extra.js) as real runs, so a story's screen compares with E's.
//
// fixtureHome(t) makes a world (helpers/world.ts) and, in its folder:
//
// - E's three projects, billing-api, web and sous, as git folders in user/code/, each with one
//   commit. They sit under HOME, as E's ~/code/<project> do, so the page shows ~/code/<project>.
//   billing-api holds the implement-ticket workflow and the setup agent, and web holds the
//   release-notes workflow, the writer agent, the release-notes skill and the slack server in
//   .mcp.json. The sous home holds the triage workflow.
// - The user's files in user/: the agents implementer, reviewer and verifier for Claude Code, and
//   codex-fixer for Codex, each with E's avatar line, E's user skills, and the linear and github
//   servers in Claude Code's .claude.json. Each run resolves its agents while HOME,
//   CLAUDE_CONFIG_DIR and CODEX_HOME point at user/, so run.json keeps E's avatars. The world's env
//   points them at user/ too, so each sous the world starts, such as sous serve, lists these files.
// - E's eight runs with E's ids, teams, members, thread entries, needs and statuses, and the
//   helper explore of r-7k2m as the run r-7k2m-h1, since a run id holds no dot. They go through
//   the run store's functions (createRun, appendMessage, appendBrief, appendFailedCommand,
//   markRead, updateMember, appendTranscript) and place.ts makePlace, so api.ts runOf and homeOf
//   read them as real runs. A running run's worker is this process, so it stays alive while the
//   test runs.
//
// E gives each time in minutes before now. Here "now" is FIXTURE_NOW: each thread line is written
// with the clock set to its minute, and each record's createdAt and endedAt count back from it.
// A story that fixes the page's clock at FIXTURE_NOW shows E's ages.
//
// E's release-notes and triage files say `place: here`, which no workflow takes. They say
// `place: folder`, its meaning.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mock } from "node:test";
import { resolveAgent } from "../../src/agents.js";
import { ensureHome, homePaths, type HomePaths } from "../../src/home.js";
import { createNotes, makePlace, notesPath } from "../../src/place.js";
import {
  appendBrief,
  appendFailedCommand,
  appendMessage,
  appendTranscript,
  createRun,
  markRead,
  readMessages,
  runPaths,
  updateMember,
  type Helper,
  type MemberState,
  type ResolvedAgent,
  type RunPaths,
  type RunRecord,
} from "../../src/store.js";
import { addSetup, DONE, parseWorkflow, PERSON, promptTeam, SETUP, teamOfNames, type Team } from "../../src/workflow.js";
import { setupPrompt } from "../../src/words.js";
import { git, world, type World } from "./world.js";

/** The time E's ages count from, in milliseconds since the epoch. */
export const FIXTURE_NOW = Date.parse("2026-12-05T15:00:00.000Z");

/** E's three projects, here first. */
const PROJECTS = ["billing-api", "web", "sous"] as const;
type ProjectName = (typeof PROJECTS)[number];

export interface Fixture {
  world: World;
  /** E's here project, billing-api, the folder to serve from. */
  here: string;
  /** Each of E's projects by name. */
  projects: Record<ProjectName, string>;
  /** The user's folder of the fixture: HOME, with CLAUDE_CONFIG_DIR and CODEX_HOME in it, for the runs and for each sous the world starts. */
  user: string;
}

const minutes = (before: number) => FIXTURE_NOW - before * 60_000;
const iso = (before: number) => new Date(minutes(before)).toISOString();

/** Runs `write` with the clock at `before` minutes before FIXTURE_NOW, so the store stamps E's time. */
function at<T>(before: number, write: () => T): T {
  mock.timers.enable({ apis: ["Date"], now: minutes(before) });
  try {
    return write();
  } finally {
    mock.timers.reset();
  }
}

/** HOME and the program folders at the fixture's user folder. */
const userEnv = (user: string) => ({ HOME: user, CLAUDE_CONFIG_DIR: join(user, ".claude"), CODEX_HOME: join(user, ".codex") });

/** Runs `read` with HOME and the program folders at the fixture's user folder. */
function asUser<T>(user: string, read: () => T): T {
  const names = ["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"] as const;
  const saved = names.map((name) => process.env[name]);
  Object.assign(process.env, userEnv(user));
  try {
    return read();
  } finally {
    names.forEach((name, index) => {
      const value = saved[index];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  }
}

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

// The files.

const IMPLEMENT_TICKET = `---
name: implement-ticket
description: Implement a ticket until its tests pass and a reviewer approves, verify it, and commit
inputs:
  ticket: { type: string, required: true, description: The ticket id or its text }
  test: { type: string, default: pnpm test, description: The command that runs the tests }
place: worktree
start: implementer
team:
  implementer:
    to:
      reviewer: { run: pnpm test }
  reviewer:
    fresh: true
    to: [implementer, verifier]
  verifier:
    to:
      implementer: {}
      done: { run: scripts/commit.sh }
---
Implement this ticket in the current folder.

Ticket: {{ticket}}

The implementer changes the code and the tests, and does not commit. The reviewer reads the change
and hands back what must change. The verifier tries each case the ticket names.
`;

const RELEASE_NOTES = `---
name: release-notes
description: Draft release notes, get them approved, post them
inputs:
  since: { type: string, required: true, description: The tag to start from }
place: folder
start: writer
team:
  writer:
    to:
      person: { approval: true }
      done: { run: scripts/post-release.sh }
---
Write the release notes for every change since {{since}}. Hand the draft to the person for
approval, then post it to #releases.
`;

const TRIAGE = `---
name: triage
description: Read new tickets, start implement-ticket on the clear ones, ask about the rest
inputs:
  team: { type: string, required: true, description: The Linear team key }
place: folder
start: triager
team:
  triager:
    to:
      person: {}
      done: {}
---
Read the new tickets of the Linear team {{team}}. Start implement-ticket on each clear one. Ask the
person about the rest, one question per ticket.
`;

/** A Claude Code agent file. */
function claudeAgent(fields: Record<string, string>, body: string): string {
  return `---\n${Object.entries(fields)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n")}\n---\n${body}\n`;
}

/** A SKILL.md with its name and description. */
const skill = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;

/**
 * The body of writing-tests: E's line under a heading, with one bold word, then a nested list, a
 * code block and a table, so the skill page shows a Markdown document. The code line and the table's paths are
 * wider than a phone, so each scrolls inside its own box at 375.
 */
export const WRITING_TESTS_BODY = [
  "# Writing tests",
  "",
  "Write each test the ticket lists **before** the code, and see it fail for the reason the ticket expects.",
  "",
  "## Steps",
  "",
  "1. Read the ticket and the docstrings it names.",
  "2. Write the tests, then run them:",
  "   - each fails for a missing behavior",
  "   - none fails for an import error",
  "",
  "```sh",
  "node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/browser/width.test.ts",
  "```",
  "",
  "| Check | Command | File |",
  "| --- | --- | --- |",
  "| Types | `pnpm typecheck` | `packages/view/tsconfig.json` |",
  "| Width | `tsx --test` | `packages/cli/test/browser/width.test.ts` |",
].join("\n");

/** E's user skills, by name: the description and the body. */
const USER_SKILLS: Record<string, [string, string]> = {
  implementing: ["How the implementer makes a ticket's tests pass and answers review blockers", "Make the ticket's tests pass, keep the rest green, and fix each blocker the reviewer names."],
  "writing-tests": ["How a ticket's tests are written, labeled and judged", WRITING_TESTS_BODY],
  reviewing: ["What counts as a blocker in a change, and how to report it", "A blocker is a bug, a missing test or a broken contract. Name the file and the line."],
  "qa-proof": ["How to prove a case on the running result with a script that reruns", "Run each case on the running result with a script, and write what it ran and what it printed."],
  "security-review": ["Review the pending changes for security problems", "Read the pending changes for injection, leaked secrets and missing checks on input."],
};

/** Writes E's agent, workflow, skill, MCP and project files, and makes each project a git folder with one commit. */
function writeFiles(w: World, projects: Record<ProjectName, string>, user: string): void {
  put(
    join(user, ".claude", "agents", "implementer.md"),
    claudeAgent(
      { name: "implementer", description: "Builds one ticket, tests first, and answers its reviewer until nothing blocks", model: "sonnet", effort: "medium", skills: "[implementing, writing-tests]", mcpServers: "[linear]", avatar: "{ shape: blob, color: sage }" },
      "You build one ticket.\n\n1. Read the ticket and the code it touches.\n2. Write the tests first, and see them fail.\n3. Make them pass. Keep the rest green.\n4. Hand to the reviewer with what you changed and how you checked it.\n\nWhen the reviewer hands back, fix each blocker it names, most important first.",
    ),
  );
  put(
    join(user, ".claude", "agents", "reviewer.md"),
    claudeAgent(
      { name: "reviewer", description: "Reviews one change with a fresh context and says what blocks it", model: "opus", effort: "high", tools: '"Read, Grep, Glob, Bash(git diff:*)"', skills: "[reviewing]", avatar: "{ shape: hex, color: lavender }" },
      "You review one change. Read the diff, then the code around each change.\n\nHand back only what blocks the change: a bug, a missing test, a broken contract. Name the file and the line. When nothing blocks, hand it on.",
    ),
  );
  put(
    join(user, ".claude", "agents", "verifier.md"),
    claudeAgent(
      { name: "verifier", description: "Tries each case the ticket names on the running result", model: "sonnet", effort: "low", skills: "[qa-proof]", avatar: "{ shape: square, color: teal }" },
      "You prove the ticket works. For each case it names, run it and write what you ran and what it printed.",
    ),
  );
  put(
    join(user, ".codex", "agents", "codex-fixer.toml"),
    [
      'name = "codex-fixer"',
      'description = "Fixes a failing test with Codex"',
      'model = "gpt-5.5-codex"',
      'model_reasoning_effort = "medium"',
      'developer_instructions = "Find why the test fails, fix the code, not the test."',
      'avatar = { shape = "circle", color = "olive" }',
      "",
    ].join("\n"),
  );

  for (const [name, [description, body]] of Object.entries(USER_SKILLS)) put(join(user, ".claude", "skills", name, "SKILL.md"), skill(name, description, body));
  put(
    join(user, ".claude", ".claude.json"),
    `${JSON.stringify({ mcpServers: { linear: { type: "http", url: "https://mcp.linear.app/mcp" }, github: { type: "http", url: "https://api.githubcopilot.com/mcp/" } } }, null, 2)}\n`,
  );

  const billing = projects["billing-api"];
  put(join(billing, ".sous", "workflows", "implement-ticket.md"), IMPLEMENT_TICKET);
  put(
    join(billing, ".claude", "agents", "setup.md"),
    claudeAgent({ name: "setup", description: "Readies a new worktree: installs the packages, copies .env and runs the tests once" }, "Get the new worktree ready, then hand to the start member with what you did."),
  );
  const web = projects.web;
  put(join(web, ".sous", "workflows", "release-notes.md"), RELEASE_NOTES);
  put(
    join(web, ".claude", "agents", "writer.md"),
    claudeAgent(
      { name: "writer", description: "Writes release notes and short announcements in the project's voice", model: "sonnet", effort: "low", tools: '"Read, Grep, Bash(git log:*)"', skills: "[release-notes]", mcpServers: "[slack]", avatar: "{ shape: drop, color: rose }" },
      "You write release notes from the git log. Group the changes under New and Fixed. One line per change, in the words a user would use.",
    ),
  );
  put(
    join(web, ".claude", "skills", "release-notes", "SKILL.md"),
    skill("release-notes", "The voice and format of the project's release notes", "Group the changes under New and Fixed, one line per change, in the words a user would use."),
  );
  put(join(web, ".mcp.json"), `${JSON.stringify({ mcpServers: { slack: { command: "npx", args: ["@slack/mcp-server"], env: { SLACK_TOKEN: "xoxb-fixture" } } } }, null, 2)}\n`);
  put(join(w.home, "workflows", "triage.md"), TRIAGE);

  for (const name of PROJECTS) {
    const dir = projects[name];
    put(join(dir, "README.md"), `# ${name}\n`);
    git(dir, "init", "--quiet", "--initial-branch=main");
    git(dir, "config", "user.name", "Test");
    git(dir, "config", "user.email", "test@example.com");
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "-m", "First commit");
  }
}

// The runs.

/** A message of E's thread. A route's command that passed is `check`, in seconds. */
interface Said {
  at: number;
  from: string;
  to: string;
  text: string;
  check?: { run: string; output: string; seconds: number };
  approval?: true;
}
/** A route's command that failed, so no message went. */
interface Failed {
  at: number;
  from: string;
  to: string;
  failed: { run: string; output: string; seconds: number };
}
/** The run's brief, from the person to the start member. */
interface Brief {
  at: number;
  brief: true;
}
type Step = Said | Failed | Brief;

/** A member's state: its ended turns, a turn that runs or was cut, and what its transcript says last. */
interface MemberSpec {
  turns: number;
  running?: true;
  /** The turn was cut by a stop. */
  cut?: true;
  /** Its last text, and the minute it said it. */
  last?: { at: number; text: string };
  /** The tool call of the turn that runs now. */
  now?: { tool: string; input: Record<string, string> };
}

interface RunSpec {
  id: string;
  project: ProjectName;
  status: RunRecord["status"];
  started: number;
  ended?: number;
  team: (projectDir: string) => { team: Team; workflow?: RunRecord["workflow"] };
  place: "worktree" | "folder";
  setup?: true;
  inputs: Record<string, string>;
  brief: string;
  result?: string;
  reason?: string;
  steps: Step[];
  members: Record<string, MemberSpec>;
  notes?: string;
  parent?: RunRecord["parent"];
  /** Only for a helper run: the folder of its starter. */
  folder?: string;
}

/** The source of each project workflow file. */
const WORKFLOWS: Record<string, string> = { "implement-ticket": IMPLEMENT_TICKET, "release-notes": RELEASE_NOTES };

/** The team of a workflow file in the project, and the record's workflow. */
function workflowTeam(name: string, setup: boolean) {
  return (projectDir: string) => {
    const file = join(projectDir, ".sous", "workflows", `${name}.md`);
    const parsed = parseWorkflow(WORKFLOWS[name]!, file);
    if (!parsed.workflow) throw new Error(`${file}: ${parsed.problems.join(" ")}`);
    const team = parsed.workflow.team;
    if (setup) addSetup(team);
    return { team, workflow: { name: parsed.workflow.name, file } };
  };
}

const chainTeam = (...names: string[]) => () => ({ team: teamOfNames(names).team! });

const SETUP_SAID = (tests: number) => `Installed the packages, copied .env from the project, and ran the tests once: ${tests} passed.`;

/** The opening of a ticket run with setup: the setup prompt, setup's handoff, and the brief. */
const setupSteps = (started: number, tests: number): Step[] => [
  { at: started, from: PERSON, to: SETUP, text: setupPrompt("implementer") },
  { at: started - 1, from: SETUP, to: "implementer", text: SETUP_SAID(tests) },
  { at: started - 1, brief: true },
];

const R7_QUESTION =
  'The ticket says "export all invoices". Do you mean the invoices in the current filter, or every invoice of the account? The filtered list is what the page shows, so I lean that way, but it changes what the tests check.';
const R7_EXPLORE = "Invoices are listed by InvoiceTable in src/pages/invoices.tsx. Filters live in useInvoiceFilters. No CSV code exists yet; papaparse is already a dependency.";
const R7_MOVED = "Moved the CSV writer to src/invoices/csv.ts and escaped quotes and commas in customer names. Added two tests for that.";
const R2_DRAFT =
  "Draft for v2.4.0:\n\n## New\n- Export invoices as CSV from the invoices page.\n- Dark mode follows the system setting.\n\n## Fixed\n- Dates near midnight UTC showed the wrong day.\n\nI will post it to #releases once you approve.";
const R9_RESULT = 'sous status now prints "3rd in queue" for a run that waits for a slot. Two tests cover it, and the reviewer approved after one round.';
const R4_RESULT = "Renamed plan to subscription in the routes, the types and the docs. The old routes answer 301. The verifier ran the four cases of the ticket and all passed; committed on sous/r-4a2c.";

/** E's helper of r-7k2m. */
const EXPLORE: Helper = { id: "r-7k2m-h1", name: "explore", member: "implementer", delivered: iso(29.5) };

const RUNS: RunSpec[] = [
  {
    id: "r-7k2m",
    project: "billing-api",
    status: "waiting",
    started: 34,
    team: workflowTeam("implement-ticket", true),
    place: "worktree",
    setup: true,
    inputs: { ticket: "TK-142", test: "pnpm test" },
    brief:
      "Implement this ticket in the current folder.\n\nTicket: TK-142 Add CSV export to the invoices page\n\nUsers want to export all invoices as a CSV from the invoices page, with the number, the customer, the date, the amount and the status. The button sits next to the filters.\n\nThe implementer changes the code and the tests, and does not commit. The reviewer reads the change and hands back what must change. The verifier tries each case the ticket names.",
    steps: [
      ...setupSteps(34, 212),
      { at: 29, from: "explore", to: "implementer", text: R7_EXPLORE },
      {
        at: 21,
        from: "implementer",
        to: "reviewer",
        failed: { run: "pnpm test", seconds: 40, output: 'FAIL src/invoices/export.test.ts\n  csv export > escapes commas in customer names\n    Expected: "\\"Acme, Inc.\\""\n    Received: "Acme, Inc."\n\nTests: 1 failed, 214 passed' },
      },
      {
        at: 18,
        from: "implementer",
        to: "reviewer",
        check: { run: "pnpm test", seconds: 41, output: "Tests: 215 passed, 215 total" },
        text: "Added an Export CSV button next to the filters. It calls exportInvoices(), which writes the rows of the current list with papaparse. Three tests cover the columns, an empty list and a customer name with a comma.",
      },
      {
        at: 12,
        from: "reviewer",
        to: "implementer",
        text: "Two changes, most important first:\n1. src/pages/invoices.tsx builds the CSV in the component. Move it to src/invoices/csv.ts so the API can reuse it.\n2. Quotes in customer names are not escaped. Add a test with a name that holds a quote.",
      },
      { at: 6, from: "implementer", to: "reviewer", check: { run: "pnpm test", seconds: 39, output: "Tests: 217 passed, 217 total" }, text: R7_MOVED },
      { at: 3, from: "reviewer", to: PERSON, text: R7_QUESTION },
    ],
    members: {
      setup: { turns: 1, last: { at: 33, text: SETUP_SAID(212) } },
      implementer: { turns: 2, last: { at: 6, text: R7_MOVED } },
      reviewer: { turns: 2, last: { at: 3, text: "Before I pass this on, one question for the person." } },
      verifier: { turns: 0 },
    },
    notes:
      "- implementer: export uses papaparse, already a dependency.\n- implementer: the CSV columns follow the table's order: number, customer, date, amount, status.\n- reviewer: assumed amounts stay in cents in the CSV, as the API returns them. Asked the person about the filter.",
  },
  {
    id: "r-3f9a",
    project: "billing-api",
    status: "running",
    started: 18,
    team: workflowTeam("implement-ticket", true),
    place: "worktree",
    setup: true,
    inputs: { ticket: "TK-139", test: "pnpm test" },
    brief:
      "Implement this ticket in the current folder.\n\nTicket: TK-139 Retry failed webhooks with backoff\n\nA webhook that fails is dropped today. Retry it up to 5 times, with a backoff of 1, 4, 16, 64 and 256 seconds, and mark it dead after that.",
    steps: setupSteps(18, 212),
    members: {
      setup: { turns: 1, last: { at: 17, text: SETUP_SAID(212) } },
      implementer: {
        turns: 0,
        running: true,
        last: { at: 2, text: "The retry queue is in src/webhooks/retry.ts. Now writing the test for the dead state." },
        now: { tool: "Bash", input: { command: "pnpm test -- webhooks" } },
      },
      reviewer: { turns: 0 },
      verifier: { turns: 0 },
    },
    notes: "- implementer: retries live in the jobs table, not in memory, so a restart keeps them.",
  },
  {
    id: "r-8c1d",
    project: "web",
    status: "running",
    started: 6,
    team: () => ({ team: promptTeam() }),
    place: "worktree",
    inputs: {},
    brief: "Fix the failing date test.",
    steps: [{ at: 6, brief: true }],
    members: {
      agent: {
        turns: 0,
        running: true,
        last: { at: 1, text: "The test fails only after 23:00 UTC. formatDay uses the local time zone." },
        now: { tool: "Read", input: { file_path: "src/lib/date.test.ts" } },
      },
    },
  },
  {
    id: "r-2b7e",
    project: "web",
    status: "waiting",
    started: 14,
    team: workflowTeam("release-notes", false),
    place: "folder",
    inputs: { since: "v2.3.0" },
    brief: "Write the release notes for every change since v2.3.0. Hand the draft to the person for\napproval, then post it to #releases.",
    steps: [
      { at: 14, brief: true },
      { at: 9, from: "writer", to: PERSON, approval: true, text: R2_DRAFT },
    ],
    members: { writer: { turns: 1, last: { at: 9, text: "Draft for v2.4.0: 2 new, 1 fixed. I will post it to #releases once you approve." } } },
  },
  {
    id: "r-9d4c",
    project: "sous",
    status: "done",
    started: 95,
    ended: 61,
    team: chainTeam("implementer", "reviewer"),
    place: "worktree",
    inputs: {},
    brief: "Show the queue position in sous status. A run that waits for a slot should say where it stands in the queue.",
    result: R9_RESULT,
    steps: [
      { at: 95, brief: true },
      {
        at: 82,
        from: "implementer",
        to: "reviewer",
        text: 'sous status prints the queue position of a queued run, such as "3rd in queue". The position comes from the scheduler\'s queue file. Two tests cover the first and the third place.',
      },
      { at: 75, from: "reviewer", to: "implementer", text: 'One change: the ordinal is built by hand and prints "11st" and "21th". Move it to a helper and test 11, 12, 13 and 21.' },
      { at: 68, from: "implementer", to: "reviewer", text: "Added ordinal() in src/cli/format.ts with tests for 1, 2, 3, 11, 12, 13 and 21. sous status uses it for the queue position." },
      { at: 61, from: "reviewer", to: DONE, text: R9_RESULT },
    ],
    members: {
      implementer: { turns: 2, last: { at: 68, text: "Added ordinal() in src/cli/format.ts with tests for 1, 2, 3, 11, 12, 13 and 21. sous status uses it for the queue position." } },
      reviewer: { turns: 2, last: { at: 61, text: R9_RESULT } },
    },
  },
  {
    id: "r-4a2c",
    project: "billing-api",
    status: "done",
    started: 220,
    ended: 162,
    team: workflowTeam("implement-ticket", true),
    place: "worktree",
    setup: true,
    inputs: { ticket: "TK-131", test: "pnpm test" },
    brief: "Implement this ticket in the current folder.\n\nTicket: TK-131 Rename plan to subscription in the API",
    result: R4_RESULT,
    steps: [
      ...setupSteps(220, 198),
      {
        at: 200,
        from: "implementer",
        to: "reviewer",
        check: { run: "pnpm test", seconds: 38, output: "Tests: 204 passed, 204 total" },
        text: "Renamed plan to subscription in the routes, the types and the docs. The old routes answer 301 to the new ones.",
      },
      { at: 184, from: "reviewer", to: "verifier", text: "Nothing blocks. The 301s keep old clients working." },
      { at: 162, from: "verifier", to: DONE, check: { run: "scripts/commit.sh", seconds: 2, output: "[sous/r-4a2c 4be19a0] TK-131 Rename plan to subscription in the API" }, text: R4_RESULT },
    ],
    members: { setup: { turns: 1 }, implementer: { turns: 3 }, reviewer: { turns: 2 }, verifier: { turns: 1, last: { at: 162, text: R4_RESULT } } },
  },
  {
    id: "r-6e0b",
    project: "web",
    status: "stopped",
    started: 300,
    ended: 280,
    team: () => ({ team: promptTeam() }),
    place: "worktree",
    inputs: {},
    brief: "Upgrade to Node 24.\n\nFix what breaks along the way.",
    reason: "Stopped by you.",
    steps: [{ at: 300, brief: true }],
    members: { agent: { turns: 0, cut: true, last: { at: 281, text: "Node 24 drops the punycode module. Two dependencies still import it." } } },
  },
  {
    id: "r-1c5f",
    project: "billing-api",
    status: "failed",
    started: 400,
    ended: 371,
    team: workflowTeam("implement-ticket", true),
    place: "worktree",
    setup: true,
    inputs: { ticket: "TK-128", test: "pnpm test" },
    brief: "Implement this ticket in the current folder.\n\nTicket: TK-128 Paginate the customers endpoint",
    reason: "The command scripts/commit.sh failed: nothing to commit, working tree clean.",
    steps: [
      ...setupSteps(400, 190),
      { at: 390, from: "implementer", to: "reviewer", check: { run: "pnpm test", seconds: 36, output: "Tests: 196 passed, 196 total" }, text: "GET /customers takes a cursor and a limit, and answers with next_cursor." },
      { at: 381, from: "reviewer", to: "verifier", text: "Nothing blocks." },
      { at: 371, from: "verifier", to: DONE, failed: { run: "scripts/commit.sh", seconds: 1, output: "On branch sous/r-1c5f\nnothing to commit, working tree clean\nexit 1" } },
    ],
    members: { setup: { turns: 1 }, implementer: { turns: 2 }, reviewer: { turns: 1 }, verifier: { turns: 1, last: { at: 371, text: "All four cases pass. Handing to done." } } },
  },
];

/** The helper explore of r-7k2m, a run of its own in r-7k2m's folder. */
const helperSpec = (folder: string): RunSpec => ({
  id: EXPLORE.id,
  project: "billing-api",
  status: "done",
  started: 31,
  ended: 29.5,
  team: () => ({ team: { start: "explore", members: { explore: { agent: "explore", fresh: false, to: { [DONE]: {} }, next: DONE } } } }),
  place: "folder",
  folder,
  inputs: {},
  brief: "Find where invoices are listed and filtered, and whether the project has any CSV code.",
  result: R7_EXPLORE,
  parent: { run: "r-7k2m", member: EXPLORE.member, name: EXPLORE.name },
  steps: [
    { at: 31, brief: true },
    { at: 29.5, from: "explore", to: DONE, text: R7_EXPLORE },
  ],
  members: { explore: { turns: 1, last: { at: 29.5, text: R7_EXPLORE } } },
});

/** Writes one run: its place, record, notes, thread, members and transcripts. Gives the record. */
function writeRun(home: HomePaths, spec: RunSpec, projectDir: string, user: string, helpers?: Helper[]): RunRecord {
  const { team, workflow } = spec.team(projectDir);
  const agents: Record<string, ResolvedAgent> = asUser(user, () => Object.fromEntries(Object.entries(team.members).map(([name, member]) => [name, resolveAgent(member.agent ?? name, projectDir)])));
  const place = spec.folder !== undefined ? { folder: spec.folder, place: "folder" as const } : makePlace(spec.id, projectDir, home.worktrees, spec.place);
  const run = runPaths(home, spec.id);
  const record: RunRecord = {
    id: spec.id,
    status: spec.status,
    createdAt: iso(spec.started),
    ...(spec.ended !== undefined ? { endedAt: iso(spec.ended) } : {}),
    ...(spec.status === "running" ? { pid: process.pid } : {}),
    projectDir,
    ...place,
    ...(workflow ? { workflow } : {}),
    inputs: spec.inputs,
    brief: spec.brief,
    team,
    agents,
    ...(spec.result !== undefined ? { result: spec.result } : {}),
    ...(spec.reason !== undefined ? { reason: spec.reason } : {}),
    ...(spec.setup ? { setup: true as const } : {}),
    ...(helpers ? { helpers } : {}),
    ...(spec.parent ? { parent: spec.parent } : {}),
  };
  createRun(run, record);
  if (spec.folder === undefined) {
    createNotes(place.folder);
    if (spec.notes) writeFileSync(notesPath(place.folder), `${spec.notes}\n`);
  }

  for (const step of spec.steps) {
    at(step.at, () => {
      if ("brief" in step) return markRead(run, [appendBriefSeq(run, record)]);
      if ("failed" in step) return appendFailedCommand(run, step.from, step.to, { run: step.failed.run, code: 1, output: step.failed.output, ms: step.failed.seconds * 1000 });
      const command = step.check && { run: step.check.run, code: 0, output: step.check.output, ms: step.check.seconds * 1000 };
      const message = appendMessage(run, step.from, step.to, step.text, { ...(command ? { command } : {}), ...(step.approval ? { approval: true } : {}) });
      // The receiver's program had each message, but a question to the person waits for an answer.
      if (step.to !== PERSON && step.to !== DONE) markRead(run, [message.seq]);
    });
  }

  for (const [name, member] of Object.entries(spec.members)) {
    const turn = member.turns + (member.running || member.cut ? 1 : 0);
    if (turn === 0) continue;
    const state: MemberState = { sessionId: `${spec.id}-${name}-session`, turns: member.turns, turn, briefed: true };
    if (member.running) state.running = true;
    if (member.cut) state.goOn = true;
    updateMember(run, name, (s) => Object.assign(s, state));
    if (member.last) appendTranscript(run, name, { role: "assistant", kind: "text", text: member.last.text, at: minutes(member.last.at), turn });
    if (member.now) appendTranscript(run, name, { role: "assistant", kind: "toolCall", toolName: member.now.tool, text: JSON.stringify(member.now.input), at: FIXTURE_NOW, turn });
  }
  return record;
}

/** Appends the brief and gives its seq. */
function appendBriefSeq(run: RunPaths, record: RunRecord): number {
  appendBrief(run, record);
  return readMessages(run).find((message) => message.brief)!.seq;
}

/** E's projects, user files and eight runs in a new world. The world closes when the test `t` ends. */
export function fixtureHome(t: { after(fn: () => void): void }): Fixture {
  const w = world(t);
  const user = join(w.dir, "user");
  const projects = Object.fromEntries(PROJECTS.map((name) => [name, join(user, "code", name)])) as Record<ProjectName, string>;
  writeFiles(w, projects, user);
  Object.assign(w.env, userEnv(user));
  const home = ensureHome(homePaths(w.home));
  for (const spec of RUNS) {
    const helpers = spec.id === "r-7k2m" ? [EXPLORE] : undefined;
    const record = writeRun(home, spec, projects[spec.project], user, helpers);
    if (helpers) writeRun(home, helperSpec(record.folder), projects[spec.project], user);
  }
  return { world: w, here: projects["billing-api"], projects, user };
}
