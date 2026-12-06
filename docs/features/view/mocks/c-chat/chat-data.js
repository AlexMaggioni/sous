// Extra sample data for this proposal only. It extends window.SOUS and leaves data.js as it is:
// threads for the runs that ended, a team for the chain run, and the workflow's brief and source.
(function () {
  const S = window.SOUS;
  const byId = (id) => S.runs.find((r) => r.id === id);
  const ticketTeam = byId("r-7k2m").team;

  byId("r-3f9a").team = ticketTeam;

  const r9 = byId("r-9d4c");
  r9.chain = true;
  r9.team = {
    start: "implementer",
    members: {
      implementer: { agent: "implementer", model: "sonnet", effort: "medium" },
      reviewer: { agent: "reviewer", model: "opus", effort: "high" },
    },
    routes: [
      { from: "implementer", to: "reviewer" },
      { from: "reviewer", to: "done" },
    ],
  };
  r9.folder = "~/code/sous/.sous/worktrees/r-9d4c";
  r9.brief = "Show the queue position in sous status. A run that waits for a slot should say where it is in the queue.";
  r9.members = {
    implementer: { state: "done", turns: 2, last: "sous status reads the position from the worker's queue file and prints it as \"3rd in queue\"." },
    reviewer: { state: "done", turns: 2, last: S.runs.find((r) => r.id === "r-9d4c").result },
  };
  r9.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 95, text: r9.brief },
    { kind: "message", from: "implementer", to: "reviewer", at: 80, text: "sous status prints the queue position for a run that waits for a slot, as \"3rd in queue\". The position comes from the worker's queue file. Two tests in test/status.test.mjs cover the first and the third place." },
    { kind: "done", from: "reviewer", to: "done", at: 61, text: r9.result },
  ];

  const r4 = byId("r-4a2c");
  r4.team = ticketTeam;
  r4.brief = "Implement this ticket in the current folder.\n\nTicket: TK-131 Rename plan to subscription in the API";
  r4.members = { setup: { state: "done" }, implementer: { state: "done" }, reviewer: { state: "done" }, verifier: { state: "done" } };
  r4.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 220, text: r4.brief },
    { kind: "note", at: 218, text: "setup readied the worktree: installed the packages, 198 tests passed." },
    { kind: "message", from: "implementer", to: "reviewer", at: 190, command: { run: "pnpm test", passed: true, took: "37s", output: "Tests: 204 passed, 204 total" }, text: "Renamed plan to subscription in the routes, the types and the docs. The old routes answer 301 to the new ones." },
    { kind: "message", from: "reviewer", to: "verifier", at: 178, text: "Nothing blocks. Hand it on." },
    { kind: "done", from: "verifier", to: "done", at: 162, command: { run: "scripts/commit.sh", passed: true, took: "2s", output: "[sous/r-4a2c 41e9c0a] TK-131 Rename plan to subscription in the API" }, text: r4.result },
  ];

  const r6 = byId("r-6e0b");
  r6.single = true;
  r6.branch = "sous/r-6e0b";
  r6.brief = "Upgrade to Node 24.";
  r6.members = { agent: { state: "idle", last: "Bumped engines in package.json. Two packages still pin Node 22 in their CI files." } };
  r6.thread = [
    { kind: "brief", from: "person", to: "agent", at: 300, text: r6.brief },
    { kind: "sys", at: 280, text: "You stopped the run. The session is kept, so Resume goes on where it stopped." },
  ];

  const r1 = byId("r-1c5f");
  r1.team = ticketTeam;
  r1.branch = "sous/r-1c5f";
  r1.brief = "Implement this ticket in the current folder.\n\nTicket: TK-128 Paginate the customers endpoint";
  r1.members = { setup: { state: "done" }, implementer: { state: "done" }, reviewer: { state: "done" }, verifier: { state: "idle" } };
  r1.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 400, text: r1.brief },
    { kind: "message", from: "implementer", to: "reviewer", at: 390, command: { run: "pnpm test", passed: true, took: "40s", output: "Tests: 206 passed, 206 total" }, text: "The customers endpoint takes cursor and limit, and returns next_cursor." },
    { kind: "message", from: "reviewer", to: "verifier", at: 380, text: "Nothing blocks." },
    { kind: "failed", from: "verifier", to: "done", at: 371, run: "scripts/commit.sh", output: "nothing to commit, working tree clean\nexit 1" },
    { kind: "sys", at: 371, text: "The run failed: scripts/commit.sh failed and the verifier had no turn left." },
  ];

  byId("r-8c1d").agentInfo = { runsOn: "Claude Code", model: "sonnet", effort: "medium" };
  r6.agentInfo = { runsOn: "Claude Code", model: "sonnet", effort: "medium" };

  const wf = S.workflows.find((w) => w.name === "implement-ticket");
  wf.brief = "Implement this ticket in the current folder.\n\nTicket: {{ticket}}\n\nThe implementer changes the code and the tests, and does not commit. The reviewer reads the change and hands back what must change. The verifier tries each case the ticket names.";
  wf.source = [
    "---",
    "description: Implement a ticket until its tests pass and a reviewer approves, verify it, and commit",
    "inputs:",
    "  ticket: { type: string, required: true, description: The ticket id or its text }",
    "  test: { type: string, default: pnpm test, description: The command that runs the tests }",
    "place: worktree",
    "start: implementer",
    "team:",
    "  implementer:",
    "    to:",
    "      reviewer: { run: \"{{test}}\" }",
    "  reviewer:",
    "    fresh: true",
    "    to: [implementer, verifier]",
    "  verifier:",
    "    to:",
    "      implementer: {}",
    "      done: { run: scripts/commit.sh }",
    "---",
    "",
  ].join("\n") + wf.brief + "\n";

  const rn = S.workflows.find((w) => w.name === "release-notes");
  rn.brief = byId("r-2b7e").brief;
})();
