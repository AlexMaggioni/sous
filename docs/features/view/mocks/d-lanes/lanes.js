// D. Lanes. One view for the thread and the team: a lane per member, each handoff an arrow from
// the sender's lane to the receiver's, in time order going down. Plain script, no modules.
(function () {
  "use strict";
  const S = window.SOUS;
  const byId = (id) => S.runs.find((r) => r.id === id);

  // ---------------------------------------------------------------- sample data this mock adds
  const r7 = byId("r-7k2m");
  // A message from the person, so the thread shows one.
  r7.thread.splice(6, 0, { kind: "message", from: "person", to: "implementer", at: 15, text: "Keep the button label as \"Export CSV\". The design uses that." });

  const r3 = byId("r-3f9a");
  r3.team = r7.team;

  byId("r-8c1d").agentModel = "sonnet";

  const r2 = byId("r-2b7e");
  r2.members.writer.last = "Draft for v2.4.0: 2 new, 1 fixed. I will post it to #releases once you approve.";

  const r9 = byId("r-9d4c");
  r9.chain = true;
  r9.team = {
    start: "implementer",
    members: { implementer: { agent: "implementer", model: "sonnet", effort: "medium" }, reviewer: { agent: "reviewer", model: "opus", effort: "high" } },
    routes: [{ from: "implementer", to: "reviewer" }, { from: "reviewer", to: "implementer" }, { from: "reviewer", to: "done" }],
  };
  r9.brief = "Show the queue position in sous status. A run that waits for a slot should say where it is in the queue.";
  r9.members.implementer.last = "Fixed the ordinal for 11 to 13 and added the test case.";
  r9.members.reviewer.last = r9.result;
  r9.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 95, text: r9.brief },
    { kind: "message", from: "implementer", to: "reviewer", at: 80, text: "sous status prints the position of a queued run, as \"3rd in queue\". The position comes from the order of the queue file. Two tests: one queued run, and three queued runs." },
    { kind: "message", from: "reviewer", to: "implementer", at: 72, text: "One blocker: the ordinal is wrong for 11, 12 and 13 (\"11st\"). Fix it and add a case for 11." },
    { kind: "message", from: "implementer", to: "reviewer", at: 66, text: "Fixed the ordinal for 11 to 13 and added the test case." },
    { kind: "result", from: "reviewer", to: "done", at: 61, text: r9.result },
  ];

  const r4 = byId("r-4a2c");
  r4.team = r7.team;
  r4.brief = "Implement this ticket in the current folder. (TK-131 Rename plan to subscription in the API)";
  r4.members = { setup: { state: "done" }, implementer: { state: "done" }, reviewer: { state: "done" }, verifier: { state: "done" } };
  r4.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 220, text: r4.brief },
    { kind: "note", at: 219, text: "setup readied the worktree: installed the packages, copied .env, 198 tests passed." },
    { kind: "message", from: "implementer", to: "reviewer", at: 190, command: { run: "pnpm test", passed: true, took: "52s", output: "Tests: 201 passed, 201 total" }, text: "Renamed plan to subscription in the routes, the types and the docs. The old routes answer 301 with the new path." },
    { kind: "message", from: "reviewer", to: "verifier", at: 178, text: "Nothing blocks. Check the 301 on the old routes with a real request." },
    { kind: "result", from: "verifier", to: "done", at: 162, command: { run: "scripts/commit.sh", passed: true, took: "3s", output: "[sous/r-4a2c 4e1a9c2] TK-131 Rename plan to subscription in the API" }, text: r4.result },
  ];

  const r1 = byId("r-1c5f");
  r1.team = r7.team;
  r1.brief = "Implement this ticket in the current folder. (TK-128 Paginate the customers endpoint)";
  r1.members = { setup: { state: "done" }, implementer: { state: "done" }, reviewer: { state: "done" }, verifier: { state: "failed" } };
  r1.thread = [
    { kind: "brief", from: "person", to: "implementer", at: 400, text: r1.brief },
    { kind: "note", at: 399, text: "setup readied the worktree: installed the packages, copied .env, 190 tests passed." },
    { kind: "message", from: "implementer", to: "reviewer", at: 385, command: { run: "pnpm test", passed: true, took: "44s", output: "Tests: 196 passed, 196 total" }, text: "The customers endpoint takes cursor and limit, and returns next_cursor. Six tests cover the edges." },
    { kind: "message", from: "reviewer", to: "verifier", at: 378, text: "Nothing blocks." },
    { kind: "failed", from: "verifier", to: "done", at: 371, run: "scripts/commit.sh", output: "nothing to commit, working tree clean\nexit 1" },
  ];

  const r6 = byId("r-6e0b");
  r6.single = true;
  r6.agentModel = "sonnet";
  r6.brief = "Upgrade to Node 24.";
  r6.members = { agent: { state: "stopped", last: "Updated .nvmrc and the engines field. Two packages need a newer version." } };
  r6.thread = [{ kind: "brief", from: "person", to: "agent", at: 300, text: "Upgrade to Node 24." }];

  S.workflows[0].body = "Implement this ticket in the current folder.\n\nTicket: {{ticket}}\n\nThe implementer changes the code and the tests, and does not commit. The reviewer reads the change and hands back what must change. The verifier tries each case the ticket names.";
  S.workflows[1].body = "Write the release notes for every change since {{since}}. Hand the draft to the person for approval, then post it to #releases.";
  S.workflows[2].body = "Read the new tickets of team {{team}} in Linear. Start implement-ticket on each clear one, and ask the person about the rest.";
  S.workflows[2].team = {
    start: "triager",
    members: { triager: { agent: "triager", model: "sonnet", effort: "low" } },
    routes: [{ from: "triager", to: "person" }, { from: "triager", to: "done" }],
  };

  const app = { lastApp: "paradev", joined: {}, rendered: null, size: "prompt", chain: ["implementer", "reviewer"] };

  // ---------------------------------------------------------------- small helpers
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  function ago(m) {
    if (m == null) return "";
    if (m < 1) return "now";
    if (m < 60) return m + "m ago";
    const h = Math.floor(m / 60);
    return h < 24 ? h + "h ago" : Math.floor(h / 24) + "d ago";
  }
  function short(m) {
    if (m == null || m < 1) return "now";
    if (m < 60) return m + "m";
    const h = Math.floor(m / 60), mm = m % 60;
    return mm ? h + "h " + mm + "m" : h + "h";
  }
  const teamOf = (r) => (r.single ? { start: "agent", members: { agent: { agent: null, model: r.agentModel || "sonnet" } }, routes: [{ from: "agent", to: "done" }] } : r.team);
  const wfByName = (n) => S.workflows.find((w) => w.name === n);
  const agentByName = (n) => S.agents.find((a) => a.name === n);
  const ended = (r) => ["done", "failed", "stopped"].includes(r.status);

  // ---------------------------------------------------------------- icons
  const P = {
    run: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-run"><circle cx="7" cy="7" r="5.25" fill="none" stroke="currentColor" stroke-opacity=".28" stroke-width="1.5"/><path class="arc" d="M7 1.75a5.25 5.25 0 0 1 5.25 5.25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    done: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-gray"><path d="M2.75 7.4l2.8 2.8 5.7-6.1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    failed: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-fail"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    stopped: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-gray"><rect x="3.75" y="3.75" width="6.5" height="6.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
    needs: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-needs"><circle cx="7" cy="7" r="4.25" fill="currentColor"/></svg>`,
    idle: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-gray"><circle cx="7" cy="7" r="3.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
    pending: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-gray"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 2.2"/></svg>`,
    end: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-gray"><circle cx="7" cy="7" r="5.25" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="7" cy="7" r="2.25" fill="currentColor"/></svg>`,
    person: (a) => `<svg ${a} viewBox="0 0 14 14" class="si si-gray"><circle cx="7" cy="4.75" r="2.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.75 12c.5-2.4 2.2-3.75 4.25-3.75S10.75 9.6 11.25 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  };
  const icon = (name, attrs) => (P[name] || P.idle)(attrs || "");
  const memberIcon = (state, attrs) => icon({ working: "run", asking: "needs", idle: "idle", done: "done", "not started": "pending", stopped: "stopped", failed: "failed" }[state] || "idle", attrs);
  const runIcon = (st, attrs) => icon({ running: "run", waiting: "needs", done: "done", failed: "failed", stopped: "stopped", interrupted: "stopped" }[st] || "idle", attrs);
  const runWord = (r) => {
    const j = app.joined[r.id];
    if (j) return `Waits for you to leave ${j}'s session`;
    return { running: "Running", waiting: r.needs && r.needs.kind === "approval" ? "Needs your approval" : "Needs your answer", done: "Done", failed: "Failed", stopped: "Stopped", interrupted: "Interrupted" }[r.status];
  };
  const svg = {
    chevron: `<svg viewBox="0 0 16 16"><path d="M4.5 6.25L8 9.75l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    plus: `<svg viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    x: `<svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    copy: `<svg viewBox="0 0 16 16"><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4.5A1.5 1.5 0 0 0 3 3v4.5A1.5 1.5 0 0 0 4.5 9h.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`,
    home: `<svg class="ic" viewBox="0 0 16 16"><path d="M2.75 7.25L8 2.75l5.25 4.5V13a.5.5 0 0 1-.5.5h-3.25V10h-3v3.5H3.25a.5.5 0 0 1-.5-.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`,
    runMode: `<svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="6.75" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M7.5 6.3v5.4L11.8 9z" fill="currentColor"/></svg>`,
    buildMode: `<svg viewBox="0 0 18 18"><rect x="2.75" y="2.75" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="10.25" y="2.75" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="2.75" y="10.25" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M12.75 10.25v5M10.25 12.75h5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
    routes: `<svg viewBox="0 0 16 16"><rect x="5" y="1.75" width="6" height="3.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="1.75" y="10.75" width="5" height="3.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="9.25" y="10.75" width="5" height="3.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 5.25V8M4.25 10.75V8h7.5v2.75" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`,
    stop: `<svg viewBox="0 0 16 16"><rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`,
    more: `<svg viewBox="0 0 16 16"><circle cx="4" cy="8" r="1.1" fill="currentColor"/><circle cx="8" cy="8" r="1.1" fill="currentColor"/><circle cx="12" cy="8" r="1.1" fill="currentColor"/></svg>`,
    menu: `<svg viewBox="0 0 20 20"><path d="M3.5 6h13M3.5 10h13M3.5 14h13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    to: `<svg viewBox="0 0 12 12"><path d="M2 6h7.5M7 3.5L9.5 6 7 8.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    head: `<svg class="hd" viewBox="0 0 10 10"><path d="M1 1.5L9 5 1 8.5z" fill="currentColor"/></svg>`,
    check: `<svg viewBox="0 0 14 14"><path d="M2.75 7.4l2.8 2.8 5.7-6.1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    workflow: `<svg class="ic" viewBox="0 0 16 16"><rect x="1.75" y="2.75" width="4.5" height="3.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="9.75" y="9.75" width="4.5" height="3.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6.25 4.5H9a1.5 1.5 0 0 1 1.5 1.5v3.75" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`,
  };

  // ---------------------------------------------------------------- rail and sidebar
  function modeOf(route) {
    return ["home", "start", "run"].includes(route.name) ? "run" : "build";
  }
  const needsRuns = () => S.runs.filter((r) => r.status === "waiting");
  const runningRuns = () => S.runs.filter((r) => r.status === "running");
  const finishedRuns = () => S.runs.filter((r) => ended(r));

  function renderRail(route) {
    const m = modeOf(route);
    const n = needsRuns().length;
    $("#rail").innerHTML = `
      <a class="logo" href="#home" title="sous">s</a>
      <a class="mode ${m === "run" ? "on" : ""}" href="#home" title="Run: home, runs, start">${svg.runMode}<span>Run</span>${n ? `<span class="badge">${n}</span>` : ""}</a>
      <a class="mode ${m === "build" ? "on" : ""}" href="#workflows" title="Build: workflows, agents, skills, MCP servers">${svg.buildMode}<span>Build</span></a>
      <span class="spacer"></span>
      <button class="menu-btn" id="menuBtn" aria-label="Show the list">${svg.menu}</button>`;
  }

  function runRow(r, route) {
    const sel = route.name === "run" && route.id === r.id;
    const sub = r.workflow || (r.single ? "one session" : "team");
    const age = r.status === "waiting" ? r.needs.at : ended(r) ? r.ended : r.started;
    return `<a class="srow ${sel ? "on" : ""}" href="#run/${r.id}" title="${esc(r.title)}">${runIcon(r.status)}<span class="nm">${esc(r.title)}<span class="sub">${esc(sub)}</span></span><span class="age">${short(age)}</span></a>`;
  }
  function renderSide(route) {
    const m = modeOf(route);
    let h = "";
    if (m === "run") {
      h += `<div class="side-top">
        <a class="btn-side ${route.name === "start" ? "on" : ""}" href="#start">${svg.plus}Start a run</a>
        <a class="srow ${route.name === "home" ? "on" : ""}" href="#home">${svg.home}<span class="nm">Home</span></a>
      </div>`;
      const g = (title, list, cls) => (list.length ? `<div class="sgroup"><div class="sh ${cls || ""}">${title}<span class="n">${list.length}</span></div>${list.map((r) => runRow(r, route)).join("")}</div>` : "");
      h += g("Needs you", needsRuns(), "needs") + g("Running", runningRuns()) + g("Finished", finishedRuns());
    } else {
      const on = (n, id) => (route.name === n && route.id === id ? "on" : "");
      h += `<div class="side-top"><button class="btn-side" disabled title="Creating from the page comes later">${svg.plus}New agent</button></div>`;
      h += `<div class="sgroup"><a class="sh" href="#workflows">Workflows<span class="n">${S.workflows.length}</span></a>${S.workflows
        .map((w) => `<a class="srow ${on("workflow", w.name)}" href="#workflow/${w.name}"><span class="nm">${esc(w.name)}</span>${w.check !== "ok" ? `<span class="age" style="color:var(--needs-text)">check</span>` : ""}</a>`)
        .join("")}</div>`;
      h += `<div class="sgroup"><a class="sh" href="#agents">Agents<span class="n">${S.agents.length}</span></a>${S.agents
        .map((a) => `<a class="srow ${on("agent", a.name)}" href="#agent/${a.name}"><span class="nm">${esc(a.name)}</span>${a.runsOn === "Codex" ? `<span class="age">Codex</span>` : ""}</a>`)
        .join("")}</div>`;
      h += `<div class="sgroup"><a class="sh" href="#skills">Skills<span class="n">${S.skills.length}</span></a>${S.skills
        .map((s) => `<a class="srow ${on("skill", s.name)}" href="#skill/${s.name}"><span class="nm">${esc(s.name)}</span></a>`)
        .join("")}</div>`;
      h += `<div class="sgroup"><a class="sh" href="#mcp">MCP servers<span class="n">${S.mcp.length}</span></a>${S.mcp
        .map((s) => `<a class="srow ${on("mcp", s.name)}" href="#mcp/${s.name}"><span class="nm">${esc(s.name)}</span></a>`)
        .join("")}</div>`;
    }
    $("#side").innerHTML = h;
  }

  // ---------------------------------------------------------------- lanes
  // A lane is { id, kind: person | member | helper | done }.
  function lanesFor(team, r) {
    const L = [{ id: "person", kind: "person" }];
    for (const name of Object.keys(team.members)) {
      L.push({ id: name, kind: "member" });
      for (const h of (r && r.helpers) || []) if (h.startedBy === name) L.push({ id: h.name, kind: "helper", helper: h });
    }
    L.push({ id: "done", kind: "done" });
    return L;
  }
  const center = (i, n) => ((i + 0.5) / n) * 100;
  const pct = (v) => +v.toFixed(3) + "%";

  // A card sits beside the arrow's start, on the side of the receiver when there is room.
  let laneW = 150;
  function cardStyle(si, ri, n, minW, maxW) {
    const cs = center(si, n);
    const span = Math.abs(center(ri, n) - cs);
    let side = ri >= si ? "r" : "l";
    const roomR = n - si - 0.5, roomL = si + 0.5, need = minW / laneW;
    if (side === "r" && roomR < need && roomL > roomR) side = "l";
    if (side === "l" && roomL < need && roomR > roomL) side = "r";
    const w = `clamp(${minW}px, calc(${pct(span)} - 20px), ${maxW}px)`;
    if (side === "r") return `margin-left:calc(${pct(cs)} + 10px);width:min(${w}, calc(${pct(100 - cs)} - 10px))`;
    return `margin-left:auto;margin-right:calc(${pct(100 - cs)} + 10px);width:min(${w}, calc(${pct(cs)} - 10px))`;
  }
  const atLane = (i, n, extra) => `margin-left:calc(${pct(center(i, n))} + ${extra || 14}px)`;

  function arrowHTML(si, ri, n, cls, route) {
    const a = center(Math.min(si, ri), n), b = center(Math.max(si, ri), n);
    const dir = ri > si ? "r" : "l";
    const fail = cls.includes("fail");
    const lines = fail
      ? dir === "r"
        ? `<span class="ln" style="right:50%"></span><span class="ln rest" style="left:50%"></span>`
        : `<span class="ln" style="left:50%"></span><span class="ln rest" style="right:50%"></span>`
      : `<span class="ln"></span>${svg.head}`;
    return `<div class="arrow ${dir} ${cls}" style="left:${pct(a)};width:${pct(b - a)}" data-route="${esc(route)}" title="Show the route">${lines}<span class="st"></span></div>`;
  }
  function gateHTML(si, ri, n, cmd, idx) {
    const mid = (center(si, n) + center(ri, n)) / 2;
    if (cmd.approval) return `<button class="gate appr" style="left:${pct(mid)}" data-gate="${idx}">approval</button>`;
    const st = cmd.passed === false ? icon("failed") : cmd.passed ? icon("done") : "";
    return `<button class="gate ${cmd.passed === false ? "fail" : ""}" style="left:${pct(mid)}" data-gate="${idx}" title="Show the output">${st}${esc(cmd.run)}${cmd.took ? `<span class="t">${esc(cmd.took)}</span>` : ""}</button>`;
  }
  function mhead(from, to, at, extra) {
    const nm = (x) => (x === "person" ? "You" : x);
    const b = (x) => (x === "person" || x === "done" ? `<span style="color:var(--text);font-weight:500;font-size:13px">${nm(x)}</span>` : `<button data-member="${esc(x)}">${esc(x)}</button>`);
    return `<div class="mhead">${b(from)}${to ? svg.to + b(to) : ""}${extra ? `<span>${extra}</span>` : ""}<span class="tm">${at == null ? "" : ago(at)}</span></div>`;
  }

  // Lane lines of one row. Helpers only between their first and last message; done is dotted.
  function linesHTML(lanes, ctx, ri, last) {
    const n = lanes.length;
    return `<div class="lines">${lanes
      .map((l, i) => {
        let cls = "";
        if (l.kind === "helper") {
          const sp = ctx.helperSpan[l.id];
          if (!sp || ri < sp[0] || ri > sp[1]) return "";
          cls = "dash" + (ri === sp[0] ? " hstart" : "") + (ri === sp[1] ? " hend" : "");
        } else if (l.kind === "done") {
          if (ctx.doneAt != null && ri > ctx.doneAt) return "";
          cls = "dot" + (ctx.doneAt === ri ? " stop" : "");
        } else if (l.kind === "member" && ctx.state(l.id) === "not started") cls = "dash faint";
        if (last && !(l.kind === "helper")) cls += ctx.lastKind === "pulse" || ctx.lastKind === "end" ? " half" : " stop";
        return `<i class="${cls}" style="left:${pct(center(i, n))}"></i>`;
      })
      .join("")}</div>`;
  }

  // One row per thread item. Returns HTML.
  function rowHTML(t, idx, lanes, ctx) {
    const n = lanes.length;
    const li = (id) => lanes.findIndex((l) => l.id === id);
    const r = ctx.run;
    const last = idx === ctx.count - 1 && ctx.closeLines;
    const lines = linesHTML(lanes, ctx, idx, last);
    const time = `<span class="time">${t.at == null ? "" : short(t.at)}</span>`;
    const wrap = (k, inner) => `<div class="row k-${k}" data-i="${idx}"><div class="rl">${lines}${inner}</div></div>`;

    if (t.kind === "note") {
      const si = Math.max(0, li(ctx.setup || lanes[1].id));
      const d = `<span class="dot" style="left:${pct(center(si, n))};top:50%;margin-top:-4.5px"></span>`;
      return wrap("note", `${mhead(lanes[si].id, null, t.at)}${time}${d}<div class="evt" style="${atLane(si, n)}"><span class="tx">${esc(t.text.replace(/^setup /, ""))}</span></div>`);
    }
    if (t.kind === "pulse") {
      const si = li(t.from);
      return wrap(
        "pulse",
        `${mhead(t.from, null, null, "now")}<span class="time">now</span><span class="pulse" style="left:${pct(center(si, n))};top:50%;margin-top:-5px"></span><div class="evt" style="${atLane(si, n, 16)}"><span class="tx nowline">${esc(t.text)}</span></div>`
      );
    }
    if (t.kind === "end") {
      const si = li(t.from);
      return wrap(
        "end",
        `${mhead(t.from, null, t.at)}${time}<div class="evt end" style="margin-left:calc(${pct(center(si, n))} - 7px)">${icon(t.icon)}<span class="tx">${esc(t.text)}</span></div>`
      );
    }

    const from = t.from, to = t.to;
    const si = li(from), ri = li(to);
    const needs = (t.kind === "question" || t.kind === "approval") && r && r.status === "waiting" && !t.answered;
    let kind = "", cardCls = "", text = t.text, clamp = true, minW = 220, maxW = 400, extra = "";
    if (t.kind === "brief") { kind = "Brief"; text = ((r && r.brief) || t.text).replace(/\{\{(\w+)\}\}/g, (m, k) => (r.inputs && r.inputs[k]) || m); }
    else if (t.kind === "helper") kind = "Started a helper";
    else if (t.kind === "failed") { kind = "Handoff did not go through"; text = `${t.run} failed, so the work stayed with ${from}.`; cardCls = "quiet"; }
    else if (t.kind === "result") { kind = `${icon("done")}Result`; cardCls = "result"; clamp = false; minW = 260; maxW = 440; }
    else if (t.kind === "answer") { kind = "Your answer"; cardCls = "mine"; }
    else if (t.kind === "question") {
      kind = needs ? `${icon("needs")}Question for you` : "Question, answered";
      if (needs) { cardCls = "needs"; clamp = false; minW = 320; maxW = 560; }
    } else if (t.kind === "approval") {
      kind = needs ? `${icon("needs")}Approval for you` : "Approval, answered";
      if (needs) {
        cardCls = "needs"; clamp = false; minW = 320; maxW = 560;
        text = "";
        extra = `<div class="draft" style="margin-top:4px">${esc(r.needs.text)}</div>`;
      }
    } else if (t.kind === "route") { kind = ""; }
    if (from === "person" && t.kind === "message") { kind = "You"; cardCls = "mine"; }

    let card = "";
    if (t.kind !== "route") {
      card = `<div class="card ${cardCls}" style="${cardStyle(si, ri, n, minW, maxW)}" data-card>${kind ? `<div class="kind">${kind}</div>` : ""}${text ? `<div class="tx ${clamp ? "clamp" : ""}">${esc(text)}</div>` : ""}${extra}${clamp ? `<div class="more">Show all</div>` : ""}</div>`;
    } else if (t.label) {
      card = `<div class="card quiet" style="${cardStyle(si, ri, n, 200, 320)};cursor:default"><div class="tx clamp">${esc(t.label)}</div></div>`;
    }

    let acls = t.kind === "route" ? "route" : needs ? "needs" : t.kind === "failed" ? "fail" : "";
    let zone = time + arrowHTML(si, ri, n, acls, `${from}>${to}`);
    const cmd = t.kind === "failed" ? { run: t.run, passed: false, output: t.output } : t.command || (t.kind === "route" && (t.run ? { run: t.run } : t.approval ? { approval: true } : null));
    if (cmd) zone += gateHTML(si, ri, n, cmd, idx);
    if (to === "done" && t.kind === "result") zone += `<span class="endpt" style="left:${pct(center(ri, n))}"></span>`;

    let after = "";
    if (needs && t.kind === "question") {
      after = `<div class="answer" style="${atLane(0, n, 10)};width:min(520px, calc(100% - ${pct(center(0, n))} - 10px))" data-answer="${r.id}">
        <textarea placeholder="Answer ${esc(from)}" rows="2"></textarea>
        <div class="bar"><span class="grow small muted">${esc(from)} waits for this answer.</span><button class="btn sm primary" data-act="answer" data-run="${r.id}">Send answer</button></div></div>`;
    } else if (needs && t.kind === "approval") {
      after = `<div class="answer" style="${atLane(0, n, 10)};width:min(520px, calc(100% - ${pct(center(0, n))} - 10px))" data-answer="${r.id}">
        <div class="bar" style="margin-top:0"><button class="btn sm primary" data-act="approve" data-run="${r.id}">Approve</button><button class="btn sm" data-act="sendback-open">Send back</button><span class="grow"></span><span class="small muted">The route to done runs scripts/post-release.sh</span></div>
        <div class="sendback" hidden style="margin-top:10px"><textarea placeholder="What should ${esc(from)} change?" rows="2"></textarea><div class="bar"><span class="grow"></span><button class="btn sm primary" data-act="sendback" data-run="${r.id}">Send back</button></div></div></div>`;
    } else if (t.answered) {
      after = "";
    }
    const mh = mhead(from, to, t.at, t.kind === "route" && cmd ? (cmd.run ? `<code>${esc(cmd.run)}</code>` : "approval") : "");
    return wrap(t.kind, mh + card + `<div class="zone">${zone}</div>` + after);
  }

  function laneHeadHTML(l, ctx) {
    const r = ctx.run;
    const sel = ctx.selected === l.id ? "sel" : "";
    if (l.kind === "person") {
      const w = r && r.status === "waiting" && r.needs;
      const sub = w ? `<span class="sub needs">${w.kind === "approval" ? "approval waits" : "a question waits"}</span>` : `<span class="sub">the person</span>`;
      return `<div class="lh"><span class="nm" style="cursor:default">${w ? icon("needs") : icon("person")}<span>You</span></span>${sub}<span class="slot"></span></div>`;
    }
    if (l.kind === "done") {
      const reached = r && r.status === "done";
      return `<div class="lh"><span class="nm" style="cursor:default">${icon("end")}<span>done</span></span><span class="sub">${ctx.build ? "the result" : reached ? "the result" : "not yet"}</span><span class="slot"></span></div>`;
    }
    if (l.kind === "helper") {
      return `<div class="lh helper ${sel}"><button class="nm" data-member="${esc(l.id)}">${icon(l.helper.status === "done" ? "done" : "run")}<span>${esc(l.id)}</span></button><span class="sub">helper of ${esc(l.helper.startedBy)}</span><span class="slot"></span></div>`;
    }
    const m = ctx.team.members[l.id] || {};
    if (ctx.build) {
      const a = agentByName(m.agent || l.id);
      return `<div class="lh"><a class="nm" href="${m.builtin ? "#workflows" : "#agent/" + esc(m.agent || l.id)}" style="text-decoration:none">${esc(l.id)}</a><span class="sub">${m.builtin ? "built in" : esc([m.model || (a && a.model), m.effort || (a && a.effort)].filter(Boolean).join(", "))}</span><span class="slot">${m.fresh ? `<span class="small muted">fresh each time</span>` : ctx.team.start === l.id ? `<span class="small muted">starts</span>` : ""}</span></div>`;
    }
    const st = ctx.state(l.id);
    const joined = app.joined[r.id] === l.id;
    const sub = joined ? `<span class="sub in">you are in this session</span>` : `<span class="sub">${esc(m.builtin ? "built in" : m.model || "")}</span>`;
    const canJoin = st !== "not started" && !m.builtin;
    return `<div class="lh ${sel} ${st === "not started" ? "dim" : ""}"><button class="nm" data-member="${esc(l.id)}" title="Open ${esc(l.id)}">${memberIcon(st)}<span>${esc(l.id)}</span></button>${sub}<span class="slot">${
      canJoin ? joinSplit(r.id, l.id, "xs") : `<span class="small muted">${m.builtin ? "" : "not started"}</span>`
    }</span></div>`;
  }

  function joinSplit(runId, member, size) {
    const joined = app.joined[runId] === member;
    const cls = size === "xs" ? "split xs" : "split";
    const p = size === "xs" ? "" : "primary";
    return `<span class="${cls}"><button class="btn ${p}" data-act="join" data-run="${runId}" data-member="${esc(member)}" title="Open the session in ${app.lastApp}">${joined ? "Joined" : "Join"}</button><button class="btn ${p}" data-act="joinmenu" data-run="${runId}" data-member="${esc(member)}" aria-label="Open with" title="Open with">${svg.chevron}</button></span>`;
  }

  // Build the lanes view of a run, or of a declared team (build: true, rows are routes).
  function lanesView(opts) {
    const { team, run, build } = opts;
    const lanes = lanesFor(team, run);
    let items;
    if (build) {
      items = [{ kind: "route", from: "person", to: team.start, label: opts.briefLabel || "The brief" }].concat(
        team.routes.map((rt) => ({ kind: "route", from: rt.from, to: rt.to, run: rt.run, approval: rt.approval }))
      );
      if (team.members.setup) items.unshift({ kind: "route", from: "setup", to: team.start, label: "Readies the worktree, then hands on" });
      items = items.filter((x, i) => !(x.from === "setup" && i > 0 && x.to === team.start));
    } else {
      items = run.thread.slice();
      const holder = Object.keys(run.members).find((k) => run.members[k].state === "working");
      if (holder && !app.joined[run.id]) items.push({ kind: "pulse", from: holder, text: run.members[holder].now });
      if (run.status === "failed") items.push({ kind: "end", from: "done", icon: "failed", at: run.ended, text: "The run failed. " + run.reason.replace(/^The command /, "The command ") });
      if (run.status === "stopped") items.push({ kind: "end", from: Object.keys(team.members)[0], icon: "stopped", at: run.ended, text: run.reason });
    }
    const helperSpan = {};
    items.forEach((t, i) => {
      for (const l of lanes) if (l.kind === "helper" && (t.from === l.id || t.to === l.id)) helperSpan[l.id] = helperSpan[l.id] ? [helperSpan[l.id][0], i] : [i, i];
    });
    const doneAt = items.findIndex((t) => t.to === "done" && t.kind === "result");
    const ctx = {
      run, team, build, lanes, helperSpan,
      doneAt: doneAt >= 0 ? doneAt : null,
      setup: team.members.setup ? "setup" : null,
      count: items.length,
      lastKind: items.length ? items[items.length - 1].kind : null,
      closeLines: build || (run && (ended(run) || items[items.length - 1].kind === "pulse")),
      selected: opts.selected,
      state: (id) => (run && run.members[id] ? run.members[id].state : build ? "idle" : "not started"),
    };
    const n = lanes.length;
    const maxW = n <= 4 ? 280 : build ? 190 : 210;
    const avail = Math.max(320, innerWidth - (innerWidth < 700 ? 0 : innerWidth < 1100 ? 320 : 388) - 56 - (opts.inset || 0));
    laneW = Math.min(maxW, avail / n);
    return `<div class="lanes" style="--n:${n};max-width:calc(var(--gut) + ${n} * ${maxW}px)">
      <div class="lheads">${opts.bar ? `<div class="rbar">${opts.bar}</div>` : ""}<div class="gut"></div><div class="cols">${lanes.map((l) => laneHeadHTML(l, ctx)).join("")}</div></div>
      <div class="rows">${items.map((t, i) => rowHTML(t, i, lanes, ctx)).join("")}</div>
    </div>`;
  }

  // ---------------------------------------------------------------- the team graph (Routes popover)
  function graphSVG(team, run) {
    const members = Object.keys(team.members);
    const hasPerson = team.routes.some((r) => r.to === "person" || r.from === "person");
    const nodes = (hasPerson ? ["person"] : []).concat(members, ["done"]);
    const helpers = (run && run.helpers) || [];
    const bw = 178, bh = 34, step = 78, bx = helpers.length ? 150 : 110, cx = bx + bw / 2, top = 8;
    const y = (i) => top + i * step;
    const idx = (id) => nodes.indexOf(id);
    const count = (f, t) =>
      run ? run.thread.filter((m) => m.from === f && m.to === t && ["message", "result", "question", "approval"].includes(m.kind)).length + (f === "setup" && run.thread.some((m) => m.kind === "note") ? 1 : 0) : 0;
    const holder = run && Object.keys(run.members).find((k) => ["working", "asking"].includes(run.members[k].state));
    let out = "", back = 0, fwdSkip = 0, maxX = bx + bw;
    const lbl = (x, yy, text, anchor, mono) => {
      const w = text.length * (mono ? 7.3 : 6.6) + 10;
      const rx = anchor === "end" ? x - w + 5 : x - 5;
      return `<rect class="lbg" x="${rx}" y="${yy - 10}" width="${w}" height="18" rx="3"/><text class="${mono ? "m" : "mut"}" x="${x}" y="${yy + 3}" text-anchor="${anchor}">${esc(text)}</text>`;
    };
    const cnt = (x, yy, c) => (c ? `<g class="cnt"><circle cx="${x}" cy="${yy}" r="9"/><text x="${x}" y="${yy + 4}">${c}</text></g>` : "");
    for (const rt of team.routes) {
      const i = idx(rt.from), j = idx(rt.to);
      const label = rt.run || (rt.approval ? "approval" : "");
      const c = count(rt.from, rt.to);
      if (j === i + 1) {
        const y1 = y(i) + bh, y2 = y(j) - 2, my = (y1 + y2) / 2;
        out += `<path class="edge" d="M${cx} ${y1}V${y2}" marker-end="url(#ah)"/>`;
        if (c) out += cnt(cx, my, c);
        if (label) out += lbl(cx - (c ? 16 : 10), my, label, "end", !!rt.run);
      } else if (j < i) {
        const d = 34 + back * 30;
        back++;
        const x1 = bx + bw, y1 = y(i) + bh / 2 + 5, y2 = y(j) + bh / 2 + (back % 2 ? -5 : 5);
        out += `<path class="edge" d="M${x1} ${y1}C${x1 + d * 1.33} ${y1},${x1 + d * 1.33} ${y2},${x1 + 3} ${y2}" marker-end="url(#ah)"/>`;
        const ax = x1 + d, ay = (y1 + y2) / 2;
        if (c) out += cnt(ax, ay, c);
        if (label) out += lbl(ax + (c ? 15 : 8), ay, label, "start", !!rt.run);
        maxX = Math.max(maxX, ax + 20 + label.length * 7.3);
      } else {
        const d = 34 + fwdSkip * 30;
        fwdSkip++;
        const x1 = bx, y1 = y(i) + bh / 2, y2 = y(j) + bh / 2;
        out += `<path class="edge" d="M${x1} ${y1}C${x1 - d * 1.33} ${y1},${x1 - d * 1.33} ${y2},${x1 - 3} ${y2}" marker-end="url(#ah)"/>`;
        const ax = x1 - d, ay = (y1 + y2) / 2;
        if (c) out += cnt(ax, ay, c);
        if (label) out += lbl(ax - (c ? 15 : 8), ay, label, "end", !!rt.run);
      }
    }
    nodes.forEach((id, i) => {
      const yy = y(i);
      let cls = "node", ic = "";
      if (id === "done") { cls += " end"; ic = icon("end", 'x="12" y="10" width="14" height="14"'); }
      else if (id === "person") { cls += " person"; ic = icon(run && run.status === "waiting" ? "needs" : "person", 'x="12" y="10" width="14" height="14"'); }
      else {
        const st = run ? run.members[id] && run.members[id].state : null;
        if (id === holder) cls += st === "asking" ? " lit-needs" : " lit-run";
        ic = run ? memberIcon(st || "not started", 'x="12" y="10" width="14" height="14"') : "";
      }
      const name = id === "person" ? "You" : id;
      const tx = ic ? 32 : 12;
      const m = team.members[id];
      out += `<g class="${cls}" ${id !== "done" && id !== "person" ? `data-member="${esc(id)}"` : ""} transform="translate(${bx},${yy})"><rect width="${bw}" height="${bh}" rx="6"/>${ic}<text x="${tx}" y="21.5">${esc(name)}</text>${
        m && m.model ? `<text class="mut" x="${bw - 10}" y="21.5" text-anchor="end">${esc(m.model)}</text>` : ""
      }</g>`;
      for (const h of helpers.filter((h) => h.startedBy === id)) {
        out += `<path class="edge dash" d="M${bx} ${yy + bh / 2}H${bx - 24}"/><g class="node helper" data-member="${esc(h.name)}" transform="translate(${bx - 24 - 112},${yy + 4})"><rect width="112" height="26" rx="6"/>${icon(
          h.status === "done" ? "done" : "run",
          'x="9" y="6" width="14" height="14"'
        )}<text x="28" y="17.5">${esc(h.name)}</text></g>`;
      }
    });
    const H = y(nodes.length - 1) + bh + 8;
    const W = Math.ceil(maxX + 16);
    return `<svg class="graph" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 1L10 5L0 9z"/></marker></defs>${out}</svg>`;
  }

  // ---------------------------------------------------------------- pages
  function pairs(list) {
    return `<div class="pairs">${list.filter(Boolean).map(([k, v]) => `<div class="pair"><span class="k">${k}</span><span class="v">${v}</span></div>`).join("")}</div>`;
  }
  const copyBtn = (text) => `<button class="copy" data-copy="${esc(text)}" title="Copy">${svg.copy}</button>`;

  function pageRun(r, route) {
    const team = teamOf(r);
    const wf = r.workflow ? `<a href="#workflow/${r.workflow}">${esc(r.workflow)}</a>` : r.single ? "one session" : `team of ${Object.keys(team.members).join(", ")}`;
    const status = `${runIcon(app.joined[r.id] ? "waiting" : r.status)}${esc(runWord(r))}`;
    const acts = [];
    if (!r.single) acts.push(`<button class="btn sm" data-act="routes" data-run="${r.id}">${svg.routes}Routes</button>`);
    if (!ended(r)) acts.push(`<button class="btn sm quiet" data-act="noop">${svg.stop}Stop</button>`);
    else if (r.status !== "done") acts.push(`<button class="btn sm quiet" data-act="noop">Resume</button>`);
    acts.push(`<button class="btn icon sm" style="width:28px;height:28px" data-act="noop" title="More: discard">${svg.more}</button>`);
    const meta = pairs([
      ["Run", `<span class="mono">${r.id}</span>${copyBtn(r.id)}`],
      ["Status", status],
      ["Started by", wf],
      ["Project", esc(r.project)],
      ["Branch", r.branch ? `<span class="mono">${esc(r.branch)}</span>${copyBtn(r.branch)}` : `<span class="muted">none, works in ${esc(r.folder)}</span>`],
      ["Started", ago(r.started)],
      ended(r) ? ["Ended", ago(r.ended)] : null,
    ]);
    const canTell = !ended(r);
    const members = Object.keys(team.members).filter((m) => !(team.members[m].builtin));
    const toDefault = (r.needs && r.needs.from) || Object.keys(r.members).find((k) => r.members[k].state === "working") || team.start;
    const composer = canTell
      ? `<div class="composer"><div class="box">${members.length > 1 ? `<label class="to">To<select id="toSel">${members.map((m) => `<option ${m === toDefault ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></label>` : `<span class="to">To<b>${esc(members[0] || toDefault)}</b></span>`}<textarea id="tell" rows="1" placeholder="Write to a member. It reads it at its next turn."></textarea><button class="btn sm primary" data-act="tell" data-run="${r.id}">Send</button></div></div>`
      : "";
    return `<div class="page wide run${canTell ? "" : " ended"}">
      <div class="crumb"><a href="#home">Runs</a> / ${esc(r.project)}</div>
      <div class="head"><div class="grow"><h1 class="title">${esc(r.title)}</h1>${meta}</div><div class="acts">${acts.join("")}</div></div>
      ${r.chain ? `<p class="note-line">A team from names: each member hands to the next, and may also hand to any other member or to you.</p>` : ""}
      <div class="lanes-wrap">${lanesView({ team, run: r, selected: route.member, bar: `${runIcon(app.joined[r.id] ? "waiting" : r.status)}<span class="t">${esc(r.title)}</span><span class="mono muted">${r.id}</span><span class="muted">${esc(runWord(r))}</span>` })}</div>
      ${composer}
    </div>`;
  }

  function needsItem(r) {
    const n = r.needs;
    const head = `<div class="nh">${icon("needs")}<a href="#run/${r.id}">${esc(r.title)}</a><span class="muted">${esc(n.from)} ${n.kind === "approval" ? "asks for your approval" : "asks"}, ${ago(n.at)}</span></div>`;
    if (n.kind === "question")
      return `<div class="needs-item" data-answer="${r.id}">${head}<div class="q">${esc(n.text)}</div><textarea class="inp" rows="2" placeholder="Answer ${esc(n.from)}"></textarea><div class="bar"><button class="btn sm primary" data-act="answer" data-run="${r.id}">Send answer</button><a class="btn sm quiet" href="#run/${r.id}">Open the run</a></div></div>`;
    return `<div class="needs-item" data-answer="${r.id}">${head}<div class="draft">${esc(n.text)}</div><div class="bar"><button class="btn sm primary" data-act="approve" data-run="${r.id}">Approve</button><button class="btn sm" data-act="sendback-open">Send back</button><a class="btn sm quiet" href="#run/${r.id}">Open the run</a></div><div class="sendback" hidden style="margin-top:10px"><textarea class="inp" rows="2" placeholder="What should ${esc(n.from)} change?"></textarea><div class="bar"><button class="btn sm primary" data-act="sendback" data-run="${r.id}">Send back</button></div></div></div>`;
  }
  function pageHome() {
    const nr = needsRuns(), rr = runningRuns(), fr = finishedRuns();
    const runLine = (r) => {
      const team = teamOf(r);
      const holder = Object.keys(r.members || {}).find((k) => r.members[k].state === "working");
      const sub = holder ? `${r.single ? "" : holder + ": "}${r.members[holder].now}` : "";
      return `<a class="lrow" href="#run/${r.id}">${runIcon(r.status)}<span class="tl"><span class="a">${esc(r.title)}</span><span class="b">${esc(sub)}</span></span><span class="rt">${esc(r.workflow || (r.single ? "one session" : "team"))}</span><span class="rt">${ago(r.started)}</span></a>`;
    };
    const doneLine = (r) =>
      `<a class="lrow" href="#run/${r.id}">${runIcon(r.status)}<span class="tl"><span class="a">${esc(r.title)}</span><span class="b">${esc(r.result || r.reason || "")}</span></span><span class="rt">${ago(r.ended)}</span></a>`;
    return `<div class="page">
      <h1 class="title">Home</h1>
      <div class="sec"><h2 class="needs">Needs you<span class="n">${nr.length}</span></h2>${nr.length ? nr.map(needsItem).join("") : `<p class="empty">Nothing waits for you.</p>`}</div>
      <div class="sec"><h2>Running<span class="n">${rr.length}</span></h2><div class="list" style="max-width:760px">${rr.map(runLine).join("")}</div></div>
      <div class="sec"><h2>Finished<span class="n">${fr.length}</span></h2><div class="list" style="max-width:760px">${fr.map(doneLine).join("")}</div></div>
    </div>`;
  }

  function pageStart() {
    const sz = app.size;
    const proj = `<div class="field"><label for="proj">Project</label><select class="inp" id="proj">${S.projects.map((p) => `<option>${p}</option>`).join("")}</select><span class="help">The run works on a new branch, sous/&lt;run&gt;, in a worktree of this project.</span></div>`;
    let body = "";
    if (sz === "prompt") {
      body = `<div class="field"><label for="prompt">Prompt</label><textarea class="inp" id="prompt" rows="5" placeholder="Fix the failing date test"></textarea><span class="help">One agent session. The run ends when it hands off to done.</span></div>
        <div class="field"><label for="ag">Agent</label><select class="inp" id="ag"><option>No agent file, a plain session</option>${S.agents.map((a) => `<option>${a.name}</option>`).join("")}</select></div>`;
    } else if (sz === "team") {
      const team = { start: app.chain[0], members: {}, routes: [] };
      app.chain.forEach((a, i) => {
        const ag = agentByName(a);
        team.members[a] = { agent: a, model: ag && ag.model, effort: ag && ag.effort };
        team.routes.push({ from: a, to: app.chain[i + 1] || "done" });
      });
      const left = S.agents.filter((a) => !app.chain.includes(a.name));
      body = `<div class="field"><label>Agents, in order</label><div class="chips">${app.chain
        .map((a) => `<span class="chip">${esc(a)}<button data-act="chip-x" data-name="${esc(a)}" aria-label="Remove ${esc(a)}">${svg.x}</button></span>`)
        .join("")}${left.length ? `<select id="chipAdd"><option value="">Add an agent</option>${left.map((a) => `<option>${a.name}</option>`).join("")}</select>` : ""}</div><span class="help">Each member hands to the next, and the last hands to done. Any member may also hand to any other, or to you.</span></div>
        <div class="field"><label for="prompt">Prompt</label><textarea class="inp" id="prompt" rows="4" placeholder="Fix the date bug"></textarea></div>
        ${app.chain.length ? `<div class="field"><label>The team</label><div class="lanes-wrap" style="margin-top:0">${lanesView({ team, build: true, briefLabel: "Your prompt" })}</div></div>` : ""}`;
    } else {
      const w = wfByName(app.wf || "implement-ticket");
      body = `<div class="field"><label for="wfSel">Workflow</label><select class="inp" id="wfSel">${S.workflows.map((x) => `<option ${x.name === w.name ? "selected" : ""}>${x.name}</option>`).join("")}</select><span class="help">${esc(w.description)}</span></div>
        ${w.inputs.map((i) => `<div class="field"><label for="in-${i.name}">${esc(i.name)}${i.required ? "" : ` <span class="muted" style="font-weight:400">optional</span>`}</label><input class="inp" id="in-${i.name}" ${i.default ? `value="${esc(i.default)}"` : ""} placeholder="${esc(i.description)}"><span class="help">${esc(i.description)}</span></div>`).join("")}
        <p class="small muted" style="margin-bottom:14px"><a href="#workflow/${w.name}">See its team and brief</a></p>`;
    }
    return `<div class="page">
      <div class="crumb"><a href="#home">Runs</a></div>
      <h1 class="title" style="margin-bottom:16px">Start a run</h1>
      <div class="switch" role="tablist">${[["prompt", "One prompt"], ["team", "A team of agents"], ["workflow", "A workflow"]]
        .map(([k, v]) => `<button class="${sz === k ? "on" : ""}" data-act="size" data-size="${k}">${v}</button>`)
        .join("")}</div>
      <div style="max-width:${sz === "team" ? "860px" : "560px"}">${body}${proj}
        <label class="small" style="display:flex;gap:8px;align-items:center;margin:4px 0 20px"><input type="checkbox"> Hands off: nobody answers questions; members decide and write what they assumed</label>
        <a class="btn primary" href="#run/r-3f9a">Start</a></div>
    </div>`;
  }

  function wfSource(w) {
    if (w.source) return w.source.replace(/\n$/, "");
    const t =w.team || (w.teamOf && teamOf(byId(w.teamOf)));
    let s = `---\nname: ${w.name}\ndescription: ${w.description}\ninputs:\n`;
    for (const i of w.inputs) s += `  ${i.name}: { type: ${i.type}${i.required ? ", required: true" : ""}${i.default ? `, default: "${i.default}"` : ""} }\n`;
    s += `place: ${w.place}\nstart: ${t.start}\nteam:\n`;
    for (const [name, m] of Object.entries(t.members)) {
      if (m.builtin) continue;
      s += `  ${name}:\n`;
      if (m.model) s += `    model: ${m.model}\n`;
      if (m.effort) s += `    effort: ${m.effort}\n`;
      if (m.fresh) s += `    fresh: true\n`;
      const rs = t.routes.filter((r) => r.from === name);
      if (rs.some((r) => r.run || r.approval)) {
        s += `    to:\n`;
        for (const r of rs) s += `      ${r.to}: ${r.run ? `{ run: ${r.run} }` : r.approval ? "{ approval: true }" : "{}"}\n`;
      } else s += `    to: [${rs.map((r) => r.to).join(", ")}]\n`;
    }
    return s + `---\n${w.body}\n`;
  }
  function pageWorkflow(w) {
    const team = w.team || teamOf(byId(w.teamOf));
    const check = w.check === "ok" ? `<span class="check-ok">${icon("done")}sous check passed</span>` : `<span class="check-ok">${icon("needs")}<span>${esc(w.check)}</span></span>`;
    const runs = w.lastRuns.map(byId).filter(Boolean);
    return `<div class="page wide">
      <div class="crumb"><a href="#workflows">Workflows</a>${w.project ? " / " + esc(w.project) : ""}</div>
      <div class="head"><div class="grow"><h1 class="title">${esc(w.name)}</h1><p class="lede">${esc(w.description)}</p>
        ${pairs([["Project", w.project ? esc(w.project) : "every project"], ["Works in", w.place === "worktree" ? "a new worktree" : "the project folder"], ["File", `<span class="mono">${esc(w.file)}</span>${copyBtn(w.file)}`], ["Check", check]])}</div>
        <div class="acts"><button class="btn sm" data-act="routes" data-wf="${w.name}">${svg.routes}Routes</button><button class="btn sm" disabled title="Editing from the page comes later">Edit</button></div></div>
      <div class="sec" style="margin-top:24px"><h2>Team<span class="n">who may hand to whom</span></h2><div class="lanes-wrap" style="max-width:1100px">${lanesView({ team, build: true, briefLabel: "The brief, with the inputs filled in" })}</div></div>
      <div class="two sec" style="max-width:1100px">
        <div>
          <h2 style="font-size:13px;font-weight:500;margin-bottom:8px">Brief</h2><div class="box"><div class="md">${esc(w.body).replace(/\{\{(\w+)\}\}/g, '<code>{{$1}}</code>')}</div></div>
          <h2 style="font-size:13px;font-weight:500;margin:32px 0 8px">Source</h2><div class="box"><pre class="code">${esc(wfSource(w))}</pre></div>
        </div>
        <div>
          <h2 style="font-size:13px;font-weight:500;margin-bottom:8px">Start</h2>
          ${w.inputs.map((i) => `<div class="field"><label for="w-${i.name}">${esc(i.name)}${i.required ? "" : ` <span class="muted" style="font-weight:400">optional</span>`}</label><input class="inp" id="w-${i.name}" ${i.default ? `value="${esc(i.default)}"` : ""}><span class="help">${esc(i.description)}</span></div>`).join("")}
          <a class="btn primary" href="#run/r-3f9a">Start</a>
          <h2 style="font-size:13px;font-weight:500;margin:32px 0 4px">Last runs</h2>
          <div class="list">${runs.length ? runs.map((r) => `<a class="lrow" href="#run/${r.id}">${runIcon(r.status)}<span class="tl"><span class="a">${esc(r.title)}</span></span><span class="rt mono">${r.id}</span></a>`).join("") : `<p class="empty">No runs yet.</p>`}</div>
        </div>
      </div>
    </div>`;
  }
  function pageWorkflows() {
    return `<div class="page"><h1 class="title" style="margin-bottom:16px">Workflows</h1><div class="list" style="max-width:860px">${S.workflows
      .map((w) => `<a class="lrow" href="#workflow/${w.name}"><span class="nm">${esc(w.name)}</span><span class="ds">${esc(w.description)}</span>${w.check !== "ok" ? `<span class="rt" style="color:var(--needs-text)">check warning</span>` : ""}<span class="rt">${esc(w.project || "every project")}</span></a>`)
      .join("")}</div></div>`;
  }
  function pageAgents() {
    return `<div class="page"><div class="head"><div class="grow"><h1 class="title">Agents</h1></div><div class="acts"><button class="btn sm" disabled>${svg.plus}New agent</button></div></div><div class="list" style="max-width:860px">${S.agents
      .map((a) => `<a class="lrow" href="#agent/${a.name}"><span class="nm">${esc(a.name)}</span><span class="ds">${esc(a.description)}</span><span class="rt">${esc(a.runsOn)}</span></a>`)
      .join("")}</div></div>`;
  }
  function pageAgent(a) {
    const skills = Array.isArray(a.skills) ? a.skills.map((s) => `<a class="tag" href="#skill/${s}">${esc(s)}</a>`).join("") : `<span class="muted">${esc(a.skills)}</span>`;
    const mcp = a.mcp.length ? a.mcp.map((s) => `<a class="tag" href="#mcp/${s}">${esc(s)}</a>`).join("") : `<span class="muted">none</span>`;
    const used = a.usedBy.length ? a.usedBy.map((w) => `<a class="lrow" href="#workflow/${w}">${svg.workflow}<span class="nm">${esc(w)}</span><span class="ds">${esc((wfByName(w) || {}).description || "")}</span></a>`).join("") : `<p class="empty">No workflow uses it yet. A team from names can.</p>`;
    return `<div class="page">
      <div class="crumb"><a href="#agents">Agents</a></div>
      <div class="head"><div class="grow"><h1 class="title">${esc(a.name)}</h1><p class="lede">${esc(a.description)}</p></div><div class="acts"><button class="btn sm" disabled title="Editing from the page comes later">Edit</button></div></div>
      ${pairs([["Runs on", esc(a.runsOn)], ["Model", esc(a.model)], ["Effort", esc(a.effort)], ["Tools", a.tools === "all" ? "all" : `<span class="mono">${esc(a.tools)}</span>`], ["File", `<span class="mono">${esc(a.file)}</span>${copyBtn(a.file)}`]])}
      <div class="sec" style="display:flex;gap:48px;flex-wrap:wrap"><div><h2 style="font-size:13px;font-weight:500;margin-bottom:8px">Skills</h2><div class="tags">${skills}</div></div><div><h2 style="font-size:13px;font-weight:500;margin-bottom:8px">MCP servers</h2><div class="tags">${mcp}</div></div></div>
      <div class="sec"><h2>Instructions</h2><div class="box" style="max-width:760px"><div class="md">${esc(a.body)}</div></div></div>
      <div class="sec"><h2>Used by</h2><div class="list" style="max-width:760px">${used}</div></div>
    </div>`;
  }
  function pageSkills() {
    return `<div class="page"><h1 class="title" style="margin-bottom:16px">Skills</h1><div class="list" style="max-width:860px">${S.skills
      .map((s) => `<a class="lrow" href="#skill/${s.name}"><span class="nm">${esc(s.name)}</span><span class="ds">${esc(s.description)}</span><span class="rt">${s.usedBy.length ? "used by " + esc(s.usedBy.join(", ")) : "unused"}</span></a>`)
      .join("")}</div></div>`;
  }
  function pageSkill(s) {
    return `<div class="page"><div class="crumb"><a href="#skills">Skills</a></div><h1 class="title">${esc(s.name)}</h1><p class="lede">${esc(s.description)}</p>
      ${pairs([["File", `<span class="mono">${esc(s.file)}</span>${copyBtn(s.file)}`]])}
      <div class="sec"><h2>Used by</h2><div class="list" style="max-width:760px">${s.usedBy.length ? s.usedBy.map((a) => `<a class="lrow" href="#agent/${a}"><span class="nm">${esc(a)}</span><span class="ds">${esc((agentByName(a) || {}).description || "")}</span></a>`).join("") : `<p class="empty">No agent lists it. Agents that list no skills get all of them.</p>`}</div></div></div>`;
  }
  function pageMcps() {
    return `<div class="page"><h1 class="title" style="margin-bottom:16px">MCP servers</h1><div class="list" style="max-width:860px">${S.mcp
      .map((s) => `<a class="lrow" href="#mcp/${s.name}"><span class="nm">${esc(s.name)}</span><span class="ds mono">${esc(s.where)}</span><span class="rt">${s.tools} tools</span><span class="rt">${esc(s.scope)}</span></a>`)
      .join("")}</div></div>`;
  }
  function pageMcp(s) {
    const env = s.env ? Object.entries(s.env).map(([k, v]) => `<span class="mono">${esc(k)}=${esc(v)}</span>`).join("<br>") : `<span class="muted">none</span>`;
    return `<div class="page"><div class="crumb"><a href="#mcp">MCP servers</a></div><h1 class="title">${esc(s.name)}</h1>
      ${pairs([["Kind", esc(s.kind)], ["Address", `<span class="mono">${esc(s.where)}</span>${copyBtn(s.where)}`], ["Scope", esc(s.scope)], ["Tools", String(s.tools)], ["Secrets", env]])}
      <div class="sec"><h2>Used by</h2><div class="list" style="max-width:760px">${s.usedBy.length ? s.usedBy.map((a) => `<a class="lrow" href="#agent/${a}"><span class="nm">${esc(a)}</span><span class="ds">${esc((agentByName(a) || {}).description || "")}</span></a>`).join("") : `<p class="empty">No agent lists it.</p>`}</div></div></div>`;
  }

  // ---------------------------------------------------------------- the member drawer
  function drawerHTML(r, member) {
    const team = teamOf(r);
    const helper = (r.helpers || []).find((h) => h.name === member);
    if (helper) {
      return `<div class="dw"><div class="top"><h2>${icon(helper.status === "done" ? "done" : "run")}${esc(helper.name)}</h2><button class="btn icon" data-act="close" aria-label="Close">${svg.x}</button></div>
        <p class="state">A helper ${esc(helper.startedBy)} started, ${helper.status}</p>
        <div class="blk"><h3>What it handed back</h3><div class="quote">${esc(helper.result)}</div></div>
        <div class="acts"><button class="btn" data-act="open-member" data-member="${esc(helper.startedBy)}">Open ${esc(helper.startedBy)}</button>${joinSplit(r.id, helper.name)}</div></div>`;
    }
    const m = r.members[member] || {};
    const def = team.members[member] || {};
    const ag = agentByName(def.agent || member);
    const st = m.state || "not started";
    const joined = app.joined[r.id] === member;
    const nowText = joined ? "you are in this session" : m.now || { idle: "waits for a handoff", done: "finished its turns", "not started": "not started yet", stopped: "stopped", failed: "its last handoff failed", working: "working" }[st];
    const stateWord = { working: "working", asking: "waits for you", idle: "idle", done: "done", "not started": "not started", stopped: "stopped", failed: "failed" }[st];
    const helpers = (r.helpers || []).filter((h) => h.startedBy === member);
    return `<div class="dw">
      <div class="top"><h2>${memberIcon(st)}${esc(member)}</h2><button class="btn icon" data-act="close" aria-label="Close" title="Close (Escape)">${svg.x}</button></div>
      <p class="state">${esc(stateWord)}${m.turns ? `, ${m.turns} ${m.turns === 1 ? "turn" : "turns"}` : ""}</p>
      <div class="blk"><h3>Now</h3><div class="now">${st === "working" && !joined ? icon("run") : st === "asking" ? icon("needs") : ""}<span>${esc(nowText)}</span></div></div>
      ${joined ? `<div class="joined"><span class="grow">You are in this session. Its turn waits, and the run goes on when you leave.</span><button class="btn sm" data-act="leave" data-run="${r.id}">Leave</button></div>` : ""}
      <div class="blk"><h3>The last text it wrote</h3>${m.last ? `<div class="quote">${esc(m.last)}</div>` : `<p class="muted">Nothing yet.</p>`}</div>
      <div class="blk"><h3>Session</h3><div class="kv">
        <span class="k">Agent</span><span>${def.builtin ? "built in" : ag ? `<a href="#agent/${ag.name}">${esc(ag.name)}</a>` : r.single ? "no agent file" : esc(def.agent || member)}</span>
        <span class="k">Runs on</span><span>${esc(ag ? ag.runsOn : "Claude Code")}</span>
        <span class="k">Model</span><span>${esc(def.model || (ag && ag.model) || "default")}</span>
        <span class="k">Effort</span><span>${esc(def.effort || (ag && ag.effort) || "default")}</span>
        ${def.fresh ? `<span class="k">Session</span><span>a fresh one for each handoff</span>` : ""}
      </div></div>
      ${helpers.length ? `<div class="blk"><h3>Helpers it started</h3>${helpers.map((h) => `<div class="hrow">${icon(h.status === "done" ? "done" : "run")}<a href="#run/${r.id}/${h.name}" data-act="open-member" data-member="${esc(h.name)}">${esc(h.name)}</a><span class="muted small">${esc(h.status)}</span></div>`).join("")}</div>` : ""}
      <div class="acts">${ended(r) ? "" : `<button class="btn" data-act="message" data-member="${esc(member)}">Message</button>`}${st === "not started" || def.builtin ? "" : joinSplit(r.id, member)}</div>
    </div>`;
  }
  function setDrawer(r, member) {
    const d = $("#drawer");
    $$(".lh").forEach((h) => h.classList.toggle("sel", !!member && !!$(`[data-member="${member}"]`, h)));
    if (!member) {
      d.classList.remove("show");
      $("#scrim").classList.remove("show");
      return;
    }
    d.innerHTML = drawerHTML(r, member);
    d.classList.add("show");
    $("#scrim").classList.add("show");
  }

  // ---------------------------------------------------------------- popovers and menus
  let popAnchor = null;
  function openPop(anchor, html, opts) {
    const pop = $("#pop");
    pop.innerHTML = html;
    pop.className = "pop show";
    popAnchor = anchor;
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let left = opts && opts.alignRight ? r.right - pw : r.left;
    let top = r.bottom + 6;
    left = Math.max(8, Math.min(left, innerWidth - pw - 8));
    if (top + ph > innerHeight - 8) top = Math.max(8, r.top - ph - 6);
    pop.style.left = left + "px";
    pop.style.top = top + "px";
  }
  function closePop() {
    $("#pop").className = "pop";
    popAnchor = null;
  }
  function joinMenu(btn) {
    const run = btn.dataset.run, member = btn.dataset.member;
    const apps = S.openWith.map((a) => `<button class="mi" data-act="join-with" data-app="${a.name}" data-run="${run}" data-member="${esc(member)}">${a.name === app.lastApp ? `<span style="width:14px;display:inline-flex">${svg.check}</span>` : `<span style="width:14px"></span>`}${a.name}${a.name === app.lastApp ? `<span class="r">used last</span>` : ""}</button>`).join("");
    openPop(btn, `<div class="menu"><div class="mh">Open with</div>${apps}<div class="sep"></div><button class="mi cmd" data-act="copy-join" data-cmd="${esc(S.joinCommand(run, member))}"><span>Copy command</span><code class="mono">${esc(S.joinCommand(run, member))}</code></button></div>`, { alignRight: true });
  }
  function routePop(anchor, r, from, to, item) {
    const team = r ? teamOf(r) : null;
    const rt = team && team.routes.find((x) => x.from === from && x.to === to);
    const own = item && (item.command || item.kind === "failed") ? item : null;
    const last = own || (r ? r.thread.slice().reverse().find((m) => m.from === from && m.to === to && (m.command || m.kind === "failed")) : item);
    const nm = (x) => (x === "person" ? "you" : x);
    let body = `<h3>${esc(nm(from))} to ${esc(nm(to))}</h3><div class="kv">`;
    if (from === "person") body += `<span class="k">Route</span><span>${item && item.kind === "brief" ? "the brief starts the run" : "you may write to any member"}</span>`;
    else if (to === "person") body += `<span class="k">Route</span><span>${rt && rt.approval ? "approval: you approve or send back" : "any member may ask you"}</span>`;
    else if (!rt) body += `<span class="k">Route</span><span>a helper hands back to the member that started it</span>`;
    const cmdRun = (rt && rt.run) || (last && (last.run || (last.command && last.command.run)));
    body += `<span class="k">Command</span><span>${cmdRun ? `<code class="mono">${esc(cmdRun)}</code>` : rt && rt.approval ? "none, you approve" : "none"}</span>`;
    if (r && rt) body += `<span class="k">Taken</span><span>${r.thread.filter((m) => m.from === from && m.to === to && m.kind !== "failed").length} times</span>`;
    body += `</div>`;
    if (last) {
      const c = last.command || { run: last.run, passed: false, output: last.output };
      body += `<div style="margin-top:12px" class="small muted">${own ? "Output of this try" : "Last output"}, ${c.passed ? "passed" : "failed"}${c.took ? ` in ${esc(c.took)}` : ""}, ${ago(last.at)}</div><pre>${esc(c.output)}</pre>`;
    }
    openPop(anchor, `<div class="popbody" style="width:380px">${body}</div>`);
  }
  function routesPop(btn, team, run, wf) {
    const holder = run && Object.keys(run.members).find((k) => ["working", "asking"].includes(run.members[k].state));
    const foot = run
      ? `${holder ? `${esc(holder)} holds the work. ` : ""}A number is how many times a route was taken in this run.`
      : `The person may write to any member, and any member may ask the person.`;
    openPop(btn, `<div class="graphpop"><div class="gh"><h3>Routes${wf ? "" : ` of ${esc(run.workflow || "this team")}`}</h3><span class="small muted">who may hand to whom</span></div>${graphSVG(team, run)}<p class="foot">${foot}</p></div>`, { alignRight: true });
  }

  // ---------------------------------------------------------------- actions
  function answer(runId, text, kind) {
    const r = byId(runId);
    if (!r || !r.needs) return;
    const q = r.thread.slice().reverse().find((t) => t.kind === "question" || t.kind === "approval");
    if (q) q.answered = true;
    const from = r.needs.from;
    r.thread.push({ kind: "answer", from: "person", to: from, at: 0, text });
    r.members[from].state = "working";
    r.members[from].now = kind === "approve" ? "running scripts/post-release.sh" : "reading your answer";
    r.status = "running";
    r.needs = null;
    render(true);
  }
  function tell(runId, to, text) {
    const r = byId(runId);
    r.thread.push({ kind: "message", from: "person", to, at: 0, text });
    render(true);
  }
  function measureClamps() {
    $$(".card .tx.clamp").forEach((el) => el.parentElement.classList.toggle("overflow", el.scrollHeight > el.clientHeight + 2));
  }

  document.addEventListener("click", (e) => {
    const t = e.target;
    // Close the popover on an outside click.
    if (popAnchor && !t.closest("#pop") && !(popAnchor.contains && popAnchor.contains(t))) closePop();

    const copy = t.closest("[data-copy]");
    if (copy) { navigator.clipboard && navigator.clipboard.writeText(copy.dataset.copy).catch(() => {}); return; }

    const memberEl = t.closest("[data-member]");
    const actEl = t.closest("[data-act]");
    const act = actEl && actEl.dataset.act;
    const route = parse();

    if (act === "join") {
      const r = byId(actEl.dataset.run);
      app.joined[r.id] = actEl.dataset.member;
      renderRunInPlace(r, route.member);
      return;
    }
    if (act === "joinmenu") { e.stopPropagation(); if (popAnchor === actEl) closePop(); else joinMenu(actEl); return; }
    if (act === "join-with") {
      app.lastApp = actEl.dataset.app;
      app.joined[actEl.dataset.run] = actEl.dataset.member;
      closePop();
      renderRunInPlace(byId(actEl.dataset.run), route.member);
      return;
    }
    if (act === "copy-join") { navigator.clipboard && navigator.clipboard.writeText(actEl.dataset.cmd).catch(() => {}); actEl.querySelector("span").textContent = "Copied"; return; }
    if (act === "leave") { delete app.joined[actEl.dataset.run]; renderRunInPlace(byId(actEl.dataset.run), route.member); return; }
    if (act === "close") { closeDrawer(); return; }
    if (act === "message") {
      closeDrawer();
      const sel = $("#toSel");
      if (sel) sel.value = actEl.dataset.member;
      if ($("#tell")) $("#tell").focus();
      return;
    }
    if (act === "routes") {
      if (popAnchor === actEl) { closePop(); return; }
      if (actEl.dataset.wf) { const w = wfByName(actEl.dataset.wf); routesPop(actEl, w.team || teamOf(byId(w.teamOf)), null, w); }
      else { const r = byId(actEl.dataset.run); routesPop(actEl, teamOf(r), r); }
      return;
    }
    if (act === "answer") {
      const box = actEl.closest("[data-answer]");
      const text = $("textarea", box).value.trim() || "The filtered list. Export what the page shows.";
      answer(actEl.dataset.run, text);
      return;
    }
    if (act === "approve") { answer(actEl.dataset.run, "Approved.", "approve"); return; }
    if (act === "sendback-open") { const sb = $(".sendback", actEl.closest("[data-answer]")); sb.hidden = false; $("textarea", sb).focus(); return; }
    if (act === "sendback") {
      const box = actEl.closest("[data-answer]");
      answer(actEl.dataset.run, "Sent back: " + ($(".sendback textarea", box).value.trim() || "Add the webhook retry fix under Fixed."));
      return;
    }
    if (act === "tell") {
      const txt = $("#tell").value.trim();
      if (!txt) { $("#tell").focus(); return; }
      tell(actEl.dataset.run, $("#toSel") ? $("#toSel").value : $(".composer .to b").textContent, txt);
      return;
    }
    if (act === "size") { app.size = actEl.dataset.size; render(); return; }
    if (act === "chip-x") { app.chain = app.chain.filter((x) => x !== actEl.dataset.name); render(); return; }
    if (act === "open-member") { e.preventDefault(); openMember(actEl.dataset.member); return; }
    if (act === "noop") return;

    if (t.closest(".gate")) {
      const g = t.closest(".gate");
      const row = g.closest(".row");
      const r = route.name === "run" ? byId(route.id) : null;
      const ar = $(".arrow", row);
      const [f, to] = ar.dataset.route.split(">");
      const item = r ? (parseInt(row.dataset.i, 10) < r.thread.length ? r.thread[+row.dataset.i] : null) : null;
      if (popAnchor === g) { closePop(); return; }
      if (r) routePop(g, r, f, to, item);
      else { const w = wfByName(route.id); const team = w ? w.team || teamOf(byId(w.teamOf)) : null; const rt = team && team.routes.find((x) => x.from === f && x.to === to); openPop(g, `<div class="popbody" style="width:320px"><h3>${esc(f)} to ${esc(to)}</h3><div class="kv"><span class="k">Command</span><span>${rt && rt.run ? `<code class="mono">${esc(rt.run)}</code>` : "none, you approve"}</span></div><p class="small muted" style="margin-top:8px">${rt && rt.run ? "It must pass for the handoff to go through. It gets the message on stdin." : "A person must approve, also in a hands-off run."}</p></div>`); }
      return;
    }
    if (t.closest(".arrow")) {
      const ar = t.closest(".arrow");
      const row = ar.closest(".row");
      const [f, to] = ar.dataset.route.split(">");
      const r = route.name === "run" ? byId(route.id) : null;
      if (r) routePop({ left: e.clientX - 20, right: e.clientX + 20, top: e.clientY - 8, bottom: e.clientY + 8 }, r, f, to, r.thread[+row.dataset.i]);
      return;
    }
    if (memberEl && route.name === "run" && !t.closest("a[href]:not([data-act])")) {
      openMember(memberEl.dataset.member);
      return;
    }
    const card = t.closest("[data-card]");
    if (card && !card.classList.contains("needs")) {
      const tx = $(".tx", card);
      if (tx.classList.contains("clamp")) { tx.classList.remove("clamp"); card.classList.add("open"); }
      else if (card.classList.contains("open")) { tx.classList.add("clamp"); card.classList.remove("open"); }
      return;
    }
    if (t.closest("#menuBtn")) { $("#side").classList.toggle("open"); return; }
    if (t.closest("#side a")) $("#side").classList.remove("open");
    if (t.closest("#scrim")) closeDrawer();
    const th = t.closest("#themes button");
    if (th) setTheme(th.dataset.t);
  });
  document.addEventListener("change", (e) => {
    if (e.target.id === "chipAdd" && e.target.value) { app.chain.push(e.target.value); render(); }
    if (e.target.id === "wfSel") { app.wf = e.target.value; render(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if ($("#pop").classList.contains("show")) closePop();
      else if ($("#drawer").classList.contains("show")) closeDrawer();
      else if ($("#side").classList.contains("open")) $("#side").classList.remove("open");
    }
    if (e.key === "Enter" && !e.shiftKey && e.target.id === "tell") { e.preventDefault(); $('[data-act="tell"]').click(); }
  });

  let quietHash = false;
  function openMember(member) {
    const route = parse();
    quietHash = true;
    location.hash = `#run/${route.id}/${member}`;
  }
  function closeDrawer() {
    const route = parse();
    closePop();
    if (route.name === "run" && route.member) { quietHash = true; location.hash = `#run/${route.id}`; }
    else setDrawer(null, null);
  }

  // Re-render a run page without losing the scroll, for Join and Leave.
  function renderRunInPlace(r, member) {
    const main = $("#main"), y = main.scrollTop, wy = scrollY;
    main.innerHTML = pageRun(r, { member });
    measureClamps();
    main.scrollTop = y;
    scrollTo(0, wy);
    stick();
    if (member) setDrawer(r, member);
  }

  // ---------------------------------------------------------------- router
  function parse() {
    const h = decodeURIComponent(location.hash.replace(/^#/, "")) || "home";
    const [name, id, member] = h.split("/");
    return { name, id, member };
  }
  function render(keepBottom) {
    const route = parse();
    closePop();
    renderRail(route);
    renderSide(route);
    const main = $("#main");
    let html = "";
    const nf = `<div class="page"><h1 class="title">Not found</h1><p class="lede">Nothing at ${esc(location.hash)}.</p></div>`;
    if (route.name === "home") html = pageHome();
    else if (route.name === "start") html = pageStart();
    else if (route.name === "run") html = byId(route.id) ? pageRun(byId(route.id), route) : nf;
    else if (route.name === "workflows") html = pageWorkflows();
    else if (route.name === "workflow") html = wfByName(route.id) ? pageWorkflow(wfByName(route.id)) : nf;
    else if (route.name === "agents") html = pageAgents();
    else if (route.name === "agent") html = agentByName(route.id) ? pageAgent(agentByName(route.id)) : nf;
    else if (route.name === "skills") html = pageSkills();
    else if (route.name === "skill") html = S.skills.find((s) => s.name === route.id) ? pageSkill(S.skills.find((s) => s.name === route.id)) : nf;
    else if (route.name === "mcp") html = route.id ? (S.mcp.find((s) => s.name === route.id) ? pageMcp(S.mcp.find((s) => s.name === route.id)) : nf) : pageMcps();
    else html = nf;
    main.innerHTML = html;
    measureClamps();
    app.rendered = route.name === "run" ? route.id : null;
    const r = route.name === "run" && byId(route.id);
    // A run reads like a chat: it opens at its newest arrow.
    if (r) {
      main.scrollTop = main.scrollHeight;
      if (innerWidth < 700) scrollTo(0, document.body.scrollHeight);
    } else {
      main.scrollTop = 0;
      scrollTo(0, 0);
    }
    setDrawer(r, r ? route.member : null);
    stick();
    return route;
  }
  function onHash(initial) {
    const route = parse();
    if (!initial && route.name === "run" && app.rendered === route.id) {
      // Same run: only the drawer changes, so the lanes never move.
      closePop();
      setDrawer(byId(route.id), route.member);
      renderSide(route);
    } else render();
    // A member opened from the address (not a click) shows its Join menu open, for review.
    if (!quietHash && route.name === "run" && route.member) {
      const b = $('#drawer [data-act="joinmenu"]');
      if (b) setTimeout(() => joinMenu(b), 180);
    }
    quietHash = false;
  }
  window.addEventListener("hashchange", () => onHash(false));
  window.addEventListener("resize", measureClamps);
  // Once the run's header scrolls away, a slim bar with its title shows above the lane heads.
  function stick() {
    const lanes = $("#main .page.run .lanes"), head = $("#main .page.run .head");
    if (!lanes || !head || innerWidth < 700) return;
    lanes.classList.toggle("stuck", head.getBoundingClientRect().bottom < $("#main").getBoundingClientRect().top + 4);
  }
  $("#main").addEventListener("scroll", stick, { passive: true });

  // ---------------------------------------------------------------- theme
  function setTheme(t) {
    if (t === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("d-lanes-theme", t); } catch (e) {}
    $$("#themes button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
  }
  let saved = "system";
  try { saved = localStorage.getItem("d-lanes-theme") || "system"; } catch (e) {}
  setTheme(saved);

  onHash(true);
})();
