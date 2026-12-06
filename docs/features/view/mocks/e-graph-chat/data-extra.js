// What this proposal needs beyond ../shared/data.js: teams and threads for the runs the shared
// file leaves short, the workflows' briefs and teams, a team for the triage workflow, and each
// agent's avatar. Copied from b-stage/data-extra.js, plus the avatars at the end.
(function () {
  const S = window.SOUS;
  const run = (id) => S.runs.find((r) => r.id === id);
  const ticketTeam = run("r-7k2m").team;

  run("r-3f9a").team = ticketTeam;
  Object.assign(run("r-3f9a").members.setup, { last: "Installed the packages, copied .env from the project, and ran the tests once: 212 passed." });

  const r9 = run("r-9d4c");
  r9.team = {
    start: "implementer",
    chain: true,
    members: {
      implementer: { agent: "implementer", model: "sonnet", effort: "medium" },
      reviewer: { agent: "reviewer", model: "opus", effort: "high" },
    },
    routes: [
      { from: "implementer", to: "reviewer" },
      { from: "reviewer", to: "implementer" },
      { from: "reviewer", to: "done" },
    ],
  };
  r9.members.implementer.last = "Added ordinal() in src/cli/format.ts with tests for 1, 2, 3, 11, 12, 13 and 21. sous status uses it for the queue position.";
  r9.members.reviewer.last = r9.result;
  r9.folder = "~/code/sous/.sous/worktrees/r-9d4c";
  r9.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 95, text: "Show the queue position in sous status. A run that waits for a slot should say where it stands in the queue." },
    { kind: "message", from: "implementer", to: "reviewer", at: 82, text: "sous status prints the queue position of a queued run, such as \"3rd in queue\". The position comes from the scheduler's queue file. Two tests cover the first and the third place." },
    { kind: "message", from: "reviewer", to: "implementer", at: 75, text: "One change: the ordinal is built by hand and prints \"11st\" and \"21th\". Move it to a helper and test 11, 12, 13 and 21." },
    { kind: "message", from: "implementer", to: "reviewer", at: 68, text: "Added ordinal() in src/cli/format.ts with tests for 1, 2, 3, 11, 12, 13 and 21. sous status uses it for the queue position." },
    { kind: "result", from: "reviewer", to: "done", at: 61, text: r9.result },
  ];

  const r4 = run("r-4a2c");
  r4.team = ticketTeam;
  r4.members = {
    setup: { state: "done", turns: 1 },
    implementer: { state: "done", turns: 3 },
    reviewer: { state: "done", turns: 2 },
    verifier: { state: "done", turns: 1, last: r4.result },
  };
  r4.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 220, text: "Implement this ticket in the current folder. (TK-131 Rename plan to subscription in the API)" },
    { kind: "note", at: 219, text: "setup readied the worktree: installed the packages, copied .env, 198 tests passed." },
    { kind: "message", from: "implementer", to: "reviewer", at: 200, command: { run: "pnpm test", passed: true, took: "38s", output: "Tests: 204 passed, 204 total" }, text: "Renamed plan to subscription in the routes, the types and the docs. The old routes answer 301 to the new ones." },
    { kind: "message", from: "reviewer", to: "verifier", at: 184, text: "Nothing blocks. The 301s keep old clients working." },
    { kind: "result", from: "verifier", to: "done", at: 162, command: { run: "scripts/commit.sh", passed: true, took: "2s", output: "[sous/r-4a2c 4be19a0] TK-131 Rename plan to subscription in the API" }, text: r4.result },
  ];

  const r1 = run("r-1c5f");
  r1.team = ticketTeam;
  r1.branch = "sous/r-1c5f";
  r1.members = {
    setup: { state: "done", turns: 1 },
    implementer: { state: "done", turns: 2 },
    reviewer: { state: "done", turns: 1 },
    verifier: { state: "failed", turns: 1, last: "All four cases pass. Handing to done." },
  };
  r1.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 400, text: "Implement this ticket in the current folder. (TK-128 Paginate the customers endpoint)" },
    { kind: "note", at: 399, text: "setup readied the worktree: installed the packages, copied .env, 190 tests passed." },
    { kind: "message", from: "implementer", to: "reviewer", at: 390, command: { run: "pnpm test", passed: true, took: "36s", output: "Tests: 196 passed, 196 total" }, text: "GET /customers takes a cursor and a limit, and answers with next_cursor." },
    { kind: "message", from: "reviewer", to: "verifier", at: 381, text: "Nothing blocks." },
    { kind: "failed", from: "verifier", to: "done", at: 371, run: "scripts/commit.sh", output: "On branch sous/r-1c5f\nnothing to commit, working tree clean\nexit 1" },
  ];

  const r6 = run("r-6e0b");
  r6.single = true;
  r6.branch = "sous/r-6e0b";
  r6.members = { agent: { state: "stopped", turns: 1, last: "Node 24 drops the punycode module. Two dependencies still import it." } };
  r6.thread = [{ kind: "brief", from: "person", to: "agent", at: 300, text: "Upgrade the project to Node 24 and fix what breaks." }];

  run("r-2b7e").members.writer.last = "Draft for v2.4.0: 2 new, 1 fixed. I will post it to #releases once you approve.";

  // Workflows: the team each one defines, and its brief as written in the file.
  const wf = (n) => S.workflows.find((w) => w.name === n);
  wf("implement-ticket").team = ticketTeam;
  wf("implement-ticket").brief = "Implement this ticket in the current folder.\n\nTicket: {{ticket}}\n\nThe implementer changes the code and the tests, and does not commit. The reviewer reads the change and hands back what must change. The verifier tries each case the ticket names.";
  wf("release-notes").team = run("r-2b7e").team;
  wf("release-notes").brief = run("r-2b7e").brief;
  wf("triage").team = {
    start: "triager",
    members: { triager: { agent: "triager", model: "sonnet", effort: "low" } },
    routes: [{ from: "triager", to: "person" }, { from: "triager", to: "done" }],
  };
  wf("triage").brief = "Read the new tickets of the Linear team {{team}}. Start implement-ticket on each clear one. Ask the person about the rest, one question per ticket.";

  // Avatars: the avatar line of each agent file, a shape and a color from a small muted palette.
  // An agent without the line gets one picked from its name.
  const avatars = {
    implementer: { shape: "blob", color: "sage" },
    reviewer: { shape: "hex", color: "lavender" },
    verifier: { shape: "square", color: "teal" },
    writer: { shape: "drop", color: "rose" },
    "codex-fixer": { shape: "circle", color: "olive" },
  };
  S.agents.forEach((a) => { if (avatars[a.name]) a.avatar = avatars[a.name]; });
})();
