// Extra sample data for proposal a-rail. It only adds to window.SOUS: the shared file stays as is.
// Adds route counts, the threads the shared data leaves empty, and each workflow's source file.
(function () {
  var S = window.SOUS;
  var run = function (id) { return S.runs.find(function (r) { return r.id === id; }); };
  var ticketTeam = run("r-7k2m").team;

  // How many times each route was taken, keyed "from>to".
  run("r-7k2m").taken = { "setup>implementer": 1, "implementer>reviewer": 2, "reviewer>implementer": 1 };

  var r3 = run("r-3f9a");
  r3.team = ticketTeam;
  r3.taken = { "setup>implementer": 1 };
  r3.helpers = [];

  var r2 = run("r-2b7e");
  r2.taken = { "writer>person": 1 };

  var r8 = run("r-8c1d");
  r8.session = { runsOn: "Claude Code", model: "sonnet", effort: "medium" };

  var r9 = run("r-9d4c");
  r9.folder = "~/code/sous/.sous/worktrees/r-9d4c";
  r9.brief = "Show the queue position in sous status. A run that waits for a slot should say where it is in the queue.";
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
  r9.taken = { "implementer>reviewer": 2, "reviewer>implementer": 1, "reviewer>done": 1 };
  r9.members.implementer.last = "Added a test for 2nd, 3rd and 11th. All 486 tests pass.";
  r9.members.reviewer.last = r9.result;
  r9.notes = "- implementer: the position comes from the slot queue in packages/engine/src/slots.ts.";
  r9.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 95, text: "Show the queue position in sous status. A run that waits for a slot should say where it is in the queue." },
    { kind: "message", from: "implementer", to: "reviewer", at: 80, text: "sous status now prints the queue position for a run that waits for a slot, such as \"3rd in queue\". The position comes from the slot queue in packages/engine/src/slots.ts. One test covers it." },
    { kind: "message", from: "reviewer", to: "implementer", at: 72, text: "One change: the test covers only the first place. Add a test for a run further back, since the suffix changes (2nd, 3rd, 11th)." },
    { kind: "message", from: "implementer", to: "reviewer", at: 66, text: "Added a test for 2nd, 3rd and 11th. All 486 tests pass." },
    { kind: "result", from: "reviewer", to: "done", at: 61, text: r9.result },
  ];

  var r4 = run("r-4a2c");
  r4.team = ticketTeam;
  r4.folder = "~/code/billing-api/.sous/worktrees/r-4a2c";
  r4.inputs = { ticket: "TK-131" };
  r4.brief = "Implement this ticket in the current folder.\n\nTicket: TK-131 Rename plan to subscription in the API";
  r4.taken = { "setup>implementer": 1, "implementer>reviewer": 1, "reviewer>verifier": 1, "verifier>done": 1 };
  r4.members = { setup: { state: "done" }, implementer: { state: "done" }, reviewer: { state: "done" }, verifier: { state: "done" } };
  r4.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 220, text: "Implement this ticket in the current folder. (TK-131 Rename plan to subscription in the API)" },
    { kind: "message", from: "implementer", to: "reviewer", at: 190, command: { run: "pnpm test", passed: true, took: "44s", output: "Tests: 208 passed, 208 total" }, text: "Renamed plan to subscription in the routes, the types and the docs. The old routes answer 301." },
    { kind: "message", from: "reviewer", to: "verifier", at: 176, text: "Nothing blocks. The 301s keep old clients working." },
    { kind: "result", from: "verifier", to: "done", at: 162, command: { run: "scripts/commit.sh", passed: true, took: "2s", output: "[sous/r-4a2c 4e1a9c2] TK-131 Rename plan to subscription in the API" }, text: r4.result },
  ];

  var r1 = run("r-1c5f");
  r1.team = ticketTeam;
  r1.branch = "sous/r-1c5f";
  r1.folder = "~/code/billing-api/.sous/worktrees/r-1c5f";
  r1.inputs = { ticket: "TK-128" };
  r1.brief = "Implement this ticket in the current folder.\n\nTicket: TK-128 Paginate the customers endpoint";
  r1.taken = { "setup>implementer": 1, "implementer>reviewer": 1, "reviewer>verifier": 1 };
  r1.members = { setup: { state: "done" }, implementer: { state: "done" }, reviewer: { state: "done" }, verifier: { state: "failed", last: "All four cases pass. Handing to done." } };
  r1.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 400, text: "Implement this ticket in the current folder. (TK-128 Paginate the customers endpoint)" },
    { kind: "message", from: "implementer", to: "reviewer", at: 390, command: { run: "pnpm test", passed: true, took: "40s", output: "Tests: 210 passed, 210 total" }, text: "The customers endpoint takes cursor and limit, and answers with next. The change was already on main from TK-120, so only a test was added." },
    { kind: "message", from: "reviewer", to: "verifier", at: 380, text: "Nothing blocks." },
    { kind: "failed", from: "verifier", to: "done", at: 371, run: "scripts/commit.sh", output: "nothing to commit, working tree clean\nexit code 1" },
  ];

  var r6 = run("r-6e0b");
  r6.single = true;
  r6.branch = "sous/r-6e0b";
  r6.folder = "~/code/web/.sous/worktrees/r-6e0b";
  r6.brief = "Upgrade to Node 24.";
  r6.session = { runsOn: "Claude Code", model: "sonnet", effort: "medium" };
  r6.members = { agent: { state: "stopped", last: "Bumped engines.node to 24 and the CI image. Two packages fail to build." } };
  r6.thread = [
    { kind: "brief", from: "person", to: "agent", at: 300, text: "Upgrade to Node 24." },
    { kind: "stopped", at: 280, text: "You stopped the run." },
  ];

  // Workflow briefs and source files.
  var wf = function (n) { return S.workflows.find(function (w) { return w.name === n; }); };
  wf("implement-ticket").brief = "Implement this ticket in the current folder.\n\nTicket: {{ticket}}\n\nThe implementer changes the code and the tests, and does not commit. The reviewer reads the change and hands back what must change. The verifier tries each case the ticket names.";
  wf("implement-ticket").source = [
    "---",
    "name: implement-ticket",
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
    "Implement this ticket in the current folder.",
    "",
    "Ticket: {{ticket}}",
    "",
    "The implementer changes the code and the tests, and does not commit. The reviewer reads the",
    "change and hands back what must change. The verifier tries each case the ticket names.",
  ].join("\n");
  wf("release-notes").brief = "Write the release notes for every change since {{since}}. Hand the draft to the person for approval, then post it to #releases.";
  wf("release-notes").source = [
    "---",
    "name: release-notes",
    "description: Draft release notes, get them approved, post them",
    "inputs:",
    "  since: { type: string, required: true, description: The tag to start from }",
    "place: here",
    "start: writer",
    "team:",
    "  writer:",
    "    to:",
    "      person: { approval: true }",
    "      done: { run: scripts/post-release.sh }",
    "---",
    "Write the release notes for every change since {{since}}. Hand the draft to the person for",
    "approval, then post it to #releases.",
  ].join("\n");
  wf("triage").team = {
    start: "triager",
    members: { triager: { agent: "triager", model: "sonnet", effort: "low", nofile: true } },
    routes: [{ from: "triager", to: "person" }, { from: "triager", to: "done" }],
  };
  wf("triage").brief = "Read the new tickets of team {{team}} in Linear. Start implement-ticket on each clear one. Ask the person about the rest.";
  wf("triage").source = [
    "---",
    "name: triage",
    "description: Read new tickets, start implement-ticket on the clear ones, ask about the rest",
    "inputs:",
    "  team: { type: string, required: true, description: The Linear team key }",
    "place: here",
    "start: triager",
    "team:",
    "  triager:",
    "    to: [person, done]",
    "---",
    "Read the new tickets of team {{team}} in Linear. Start implement-ticket on each clear one.",
    "Ask the person about the rest.",
  ].join("\n");

  S.notesFile = ".sous/notes.md";

  // A Join menu in the member panel opens upward when the window has no room for it below.
  function placeMenus() {
    document.querySelectorAll(".panel-actions .menu.open:not(.up)").forEach(function (m) {
      if (getComputedStyle(m).position === "absolute" && m.getBoundingClientRect().bottom > window.innerHeight - 8) m.classList.add("up");
    });
  }
  new MutationObserver(placeMenus).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
})();
