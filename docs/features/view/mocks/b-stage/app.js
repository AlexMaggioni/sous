// Proposal b-stage: "Graph stage". Plain script, no modules, so it opens from file://.
(function () {
  "use strict";
  const S = window.SOUS;
  const runById = (id) => S.runs.find((r) => r.id === id);
  const agentBy = (n) => S.agents.find((a) => a.name === n);
  const wfBy = (n) => S.workflows.find((w) => w.name === n);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ago = (m) => (m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`);
  const shortAge = (m) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`);

  // ---------- icons ----------
  const svg = (inner, cls = "ico", vb = 14) => `<svg class="${cls}" viewBox="0 0 ${vb} ${vb}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  const I = {
    running: () => `<svg class="ico" viewBox="0 0 14 14" fill="none" aria-hidden="true" style="color:var(--run)"><circle cx="7" cy="7" r="5.25" stroke="currentColor" stroke-opacity=".28" stroke-width="1.5"/><path class="spin" d="M7 1.75a5.25 5.25 0 0 1 5.25 5.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    waiting: () => `<svg class="ico" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="var(--needs)"/></svg>`,
    done: () => `<svg class="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.75 7.4l2.9 2.85 5.6-6.1"/></svg>`,
    failed: () => `<svg class="ico" viewBox="0 0 14 14" fill="none" stroke="var(--fail)" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7"/></svg>`,
    stopped: () => `<svg class="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" stroke-width="1.5" aria-hidden="true"><rect x="3.75" y="3.75" width="6.5" height="6.5" rx="1"/></svg>`,
    interrupted: () => `<svg class="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M5 3.5v7M9 3.5v7"/></svg>`,
    idle: () => `<svg class="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4"/></svg>`,
    notstarted: () => `<svg class="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" stroke-width="1.3" stroke-dasharray="2 2.2" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/></svg>`,
    joined: () => svg(`<rect x="1.75" y="2.75" width="10.5" height="8.5" rx="1.5"/><path d="M4.25 6l1.75 1.5-1.75 1.5M7.5 9h2.25"/>`),
    home: () => svg(`<path d="M2.5 6.5L7 2.75l4.5 3.75V11.5a.75.75 0 0 1-.75.75H3.25a.75.75 0 0 1-.75-.75z"/><path d="M5.75 12.25V9h2.5v3.25"/>`),
    plus: () => svg(`<path d="M7 2.75v8.5M2.75 7h8.5"/>`),
    chev: () => svg(`<path d="M3.75 5.5L7 8.75l3.25-3.25"/>`),
    chevR: () => svg(`<path d="M5.5 3.75L8.75 7 5.5 10.25"/>`),
    arrow: () => svg(`<path d="M2.5 7h9M8.5 4l3 3-3 3"/>`, "ico", 14),
    copy: () => svg(`<rect x="4.75" y="4.75" width="7" height="7" rx="1.25"/><path d="M9.25 4.75V3a.75.75 0 0 0-.75-.75H3a.75.75 0 0 0-.75.75v5.5c0 .41.34.75.75.75h1.75"/>`),
    x: () => svg(`<path d="M3.75 3.75l6.5 6.5M10.25 3.75l-6.5 6.5"/>`),
    check: () => svg(`<path d="M2.75 7.4l2.9 2.85 5.6-6.1"/>`),
    person: () => svg(`<circle cx="7" cy="4.75" r="2.25"/><path d="M2.75 12c.4-2.3 2.15-3.75 4.25-3.75S10.85 9.7 11.25 12"/>`),
    flow: () => svg(`<rect x="1.75" y="2" width="4" height="3.5" rx=".75"/><rect x="8.25" y="8.5" width="4" height="3.5" rx=".75"/><path d="M3.75 5.5v2.25c0 1 .75 1.75 1.75 1.75h2.75"/>`),
    agent: () => svg(`<rect x="2.25" y="4" width="9.5" height="7.5" rx="1.75"/><path d="M7 4V2.25"/><circle cx="5.25" cy="7.6" r=".5" fill="currentColor"/><circle cx="8.75" cy="7.6" r=".5" fill="currentColor"/>`),
    skill: () => svg(`<path d="M2.75 2.75h3.5c.7 0 .75.5.75 1.25v7.25c0-.6-.4-1-1-1H2.75z"/><path d="M11.25 2.75h-3.5c-.7 0-.75.5-.75 1.25v7.25c0-.6.4-1 1-1h3.25z"/>`),
    plug: () => svg(`<path d="M5 2v2.5M9 2v2.5M3.75 4.5h6.5v2.25a3.25 3.25 0 0 1-6.5 0zM7 10v2.25"/>`),
    menu: () => svg(`<path d="M2.5 4h9M2.5 7h9M2.5 10h9"/>`, "ico16"),
    gate: () => svg(`<path d="M3 3.5l3 3.5-3 3.5M7.5 10.5h3.5"/>`),
    helper: () => svg(`<circle cx="7" cy="7" r="1.75"/><path d="M7 2v2.5M7 9.5V12M2 7h2.5M9.5 7H12"/>`),
    setup: () => svg(`<path d="M8.5 2.5a3 3 0 0 0-3.7 3.9L2.5 8.7v2.8h2.8l2.3-2.3a3 3 0 0 0 3.9-3.7L9.6 7.4 7.6 7.1 7.3 5.1z"/>`),
    ext: () => svg(`<path d="M8 2.75h3.25V6M11.25 2.75L6.5 7.5M9.75 8.5v2.25a.5.5 0 0 1-.5.5h-6a.5.5 0 0 1-.5-.5v-6c0-.28.22-.5.5-.5H5.5"/>`),
  };
  const runIcon = (st) => (I[{ running: "running", waiting: "waiting", done: "done", failed: "failed", stopped: "stopped", interrupted: "interrupted" }[st]] || I.idle)();
  const memberIconKey = (st) => ({ working: "running", asking: "waiting", done: "done", idle: "idle", "not started": "notstarted", failed: "failed", stopped: "stopped", joined: "joined" }[st] || "idle");
  const statusWord = { running: "Running", waiting: "Needs you", done: "Done", failed: "Failed", stopped: "Stopped", interrupted: "Interrupted" };

  // ---------- state ----------
  const state = {
    mode: "run",
    lastRun: "#home",
    lastBuild: "#workflows",
    key: null,
    route: null,
    pop: null, // { kind, id, anchor }
    to: {}, // run id -> member the box writes to
    joined: {}, // run id -> member the person is joined to
    openWith: "paradev",
    startSize: "workflow",
    startWf: "implement-ticket",
    mockOpen: false,
  };

  // ---------- team helpers ----------
  const isEnd = (n) => n === "done" || n === "person";
  function teamOf(run) {
    return run && typeof run.team === "object" ? run.team : null;
  }
  function memberOf(run, name) {
    return (run.members && run.members[name]) || { state: "not started" };
  }
  function memberState(run, name) {
    if (state.joined[run.id] === name) return "joined";
    return memberOf(run, name).state;
  }
  function memberLine(run, name) {
    const m = memberOf(run, name);
    const st = memberState(run, name);
    if (st === "joined") return "you are in this session";
    if (st === "working") return m.now || "working";
    if (st === "asking") return run.needs && run.needs.kind === "approval" ? "waits for your approval" : "asks you a question";
    if (st === "failed") return "its handoff failed";
    return st;
  }
  function holderOf(run) {
    if (!run.members) return null;
    const names = Object.keys(run.members);
    return names.find((n) => state.joined[run.id] === n) || names.find((n) => ["working", "asking"].includes(run.members[n].state)) || null;
  }
  const routeKey = (a, b) => `${a}>${b}`;
  function routeStats(run, team) {
    const counts = {}, fails = {}, lastOn = {};
    let last = null;
    const has = (n) => team.members[n] || isEnd(n);
    (run.thread || []).forEach((t, i) => {
      if (t.kind === "note" && team.members.setup) { const k = routeKey("setup", team.start); counts[k] = (counts[k] || 0) + 1; last = k; lastOn[k] = t; return; }
      if (!t.from || t.from === "person" || !team.members[t.from] || !has(t.to)) return;
      const k = routeKey(t.from, t.to);
      if (t.kind === "failed") { fails[k] = (fails[k] || 0) + 1; lastOn[k] = t; return; }
      if (["message", "question", "approval", "result"].includes(t.kind)) { counts[k] = (counts[k] || 0) + 1; last = k; lastOn[k] = t; }
    });
    return { counts, fails, last, lastOn };
  }

  // ---------- the graph band ----------
  function labelWidth(e, count) {
    let w = 0;
    if (e.run) w += e.run.length * 7.3 + 12;
    else if (e.approval) w += 60;
    if (count) w += 24;
    return w;
  }
  function graph(team, run) {
    const names = Object.keys(team.members);
    const order = names.includes("setup") ? ["setup", ...names.filter((n) => n !== "setup")] : names;
    const cols = [...order, "done"];
    const stats = run ? routeStats(run, team) : { counts: {}, fails: {}, last: null, lastOn: {} };
    const edges = team.routes.map((r) => ({ ...r, key: routeKey(r.from, r.to) }));
    if (run) (run.thread || []).forEach((t) => {
      if ((t.kind === "question" || t.kind === "approval") && t.to === "person" && !edges.find((e) => e.key === routeKey(t.from, "person"))) edges.push({ from: t.from, to: "person", ask: true, key: routeKey(t.from, "person") });
    });
    const idx = (n) => cols.indexOf(n);
    const W = (n) => (n === "setup" ? 104 : n === "done" ? 64 : 156);
    const H = 72, Y = 46, Y2 = Y + H + 40, H2 = 32;
    const nodes = {};
    let x = 0;
    cols.forEach((n, i) => {
      nodes[n] = { x, y: n === "done" ? Y + (H - 34) / 2 : Y, w: W(n), h: n === "done" ? 34 : H };
      x += W(n);
      if (i < cols.length - 1) {
        let g = 64;
        edges.filter((e) => (idx(e.from) === i && idx(e.to) === i + 1) || (idx(e.from) === i + 1 && idx(e.to) === i))
          .forEach((e) => { g = Math.max(g, labelWidth(e, stats.counts[e.key]) + 26); });
        x += g;
      }
    });
    const width = x;
    // Lower row: helpers under the member that started them, the person under the member that asks it.
    const helpers = run && run.helpers ? run.helpers : [];
    const toPerson = edges.find((e) => e.to === "person");
    const personUnder = toPerson ? toPerson.from : team.start;
    const center = (n) => nodes[n].x + nodes[n].w / 2;
    helpers.forEach((h, i) => {
      let cx = center(h.startedBy) + i * 120;
      if (h.startedBy === personUnder) cx -= 64;
      nodes["helper:" + h.id] = { x: cx - 60, y: Y2, w: 120, h: H2, helper: h };
    });
    let pcx = center(personUnder);
    if (helpers.some((h) => h.startedBy === personUnder)) pcx += 64;
    nodes.person = { x: pcx - 52, y: Y2, w: 104, h: H2 + 2 };
    const height = Y2 + H2 + 4;

    const holder = run ? holderOf(run) : null;
    const pend = run && run.needs ? routeKey(run.needs.from, "person") : null;

    // Edges
    let paths = "", labels = "";
    const midY = Y + H / 2;
    edges.forEach((e) => {
      const a = nodes[e.from], b = nodes[e.to];
      if (!a || !b) return;
      const count = stats.counts[e.key] || 0;
      const cls = ["e"];
      if (pend === e.key) cls.push("ask");
      else if (e.to === "person" && !count) cls.push("idle-person");
      else if (stats.last === e.key) cls.push("last");
      else if (count) cls.push("taken");
      const marker = cls.includes("ask") ? "ah-ask" : cls.includes("last") ? "ah-last" : cls.includes("taken") ? "ah-taken" : "ah";
      let d, lx, ly, side = "above";
      const ia = idx(e.from), ib = idx(e.to);
      if (e.to === "person") {
        const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2, y2 = b.y - 1;
        d = Math.abs(x1 - x2) < 2 ? `M${x1} ${y1} L${x2} ${y2}` : `M${x1} ${y1} C${x1} ${y1 + 26} ${x2} ${y2 - 26} ${x2} ${y2}`;
        lx = (x1 + x2) / 2 + labelWidth(e, count) / 2 + 10; ly = (y1 + y2) / 2; side = "right";
      } else if (Math.abs(ia - ib) === 1) {
        const fwd = ib > ia;
        const pair = edges.some((o) => o.from === e.to && o.to === e.from);
        const y = midY + (pair ? (fwd ? -9 : 9) : 0);
        const x1 = fwd ? a.x + a.w : a.x, x2 = fwd ? b.x - 2 : b.x + b.w + 2;
        d = `M${x1} ${y} L${x2} ${y}`;
        lx = (x1 + x2) / 2; ly = fwd || !pair ? y - 14 : y + 14;
      } else {
        const back = ib < ia;
        const x1 = a.x + a.w * (back ? 0.3 : 0.7), x2 = b.x + b.w * (back ? 0.7 : 0.3);
        if (back) { d = `M${x1} ${a.y} C${x1} ${a.y - 44} ${x2} ${b.y - 44} ${x2} ${b.y - 2}`; ly = a.y - 33; }
        else { const yb = a.y + a.h; d = `M${x1} ${yb} C${x1} ${yb + 44} ${x2} ${yb + 44} ${x2} ${yb + 2}`; ly = yb + 33; }
        lx = (x1 + x2) / 2;
      }
      paths += `<path class="${cls.join(" ")}" data-key="${esc(e.key)}" d="${d}" marker-end="url(#${marker})"/><path class="hit" data-route="${esc(e.key)}" d="${d}"/>`;
      const failedLast = stats.lastOn[e.key] && stats.lastOn[e.key].kind === "failed";
      const inner = (e.run ? `<span class="cmd">${esc(e.run)}</span>` : e.approval ? `<span class="appr">approval</span>` : "")
        + (failedLast ? `<span class="fail" title="The last attempt failed">${I.failed()}</span>` : "")
        + (count ? `<span class="cnt" title="Taken ${count} ${count === 1 ? "time" : "times"}">${count}</span>` : "");
      if (inner) labels += `<button class="elabel${e.run || e.approval ? "" : " bare"}" data-route="${esc(e.key)}" style="left:${lx}px;top:${ly}px" aria-label="Route ${esc(e.from)} to ${esc(e.to)}">${inner}</button>`;
    });
    if (!toPerson) {
      const a = nodes[team.start], b = nodes.person;
      paths += `<path class="e idle-person" d="M${b.x + b.w / 2} ${b.y} L${b.x + b.w / 2} ${a.y + a.h}"/>`;
    }
    helpers.forEach((h) => {
      const a = nodes[h.startedBy], b = nodes["helper:" + h.id];
      paths += `<path class="e helper" d="M${b.x + b.w / 2} ${a.y + a.h} L${b.x + b.w / 2} ${b.y}"/>`;
    });

    // Nodes
    let html = "";
    order.forEach((n) => {
      const p = nodes[n];
      const def = team.members[n];
      let cls = "node", icon = "", sub = "", subMono = false;
      if (run) {
        const st = memberState(run, n);
        icon = I[memberIconKey(st)]();
        sub = memberLine(run, n);
        if (st === "not started") cls += " notstarted";
        if (st === "working") { cls += " working"; subMono = false; }
        if (st === "asking") cls += " asking";
        if (st === "joined") cls += " joined";
        if (n === holder) cls += " lit";
      } else {
        icon = n === "setup" ? I.setup() : I.agent();
        sub = def.builtin ? "built in, readies the worktree" : [def.model, def.effort && `${def.effort} effort`].filter(Boolean).join(", ") || "the agent's own model";
      }
      html += `<button class="${cls}" data-member="${esc(n)}" style="left:${p.x}px;top:${p.y}px;width:${p.w}px;height:${p.h}px"><span class="nt">${icon}${esc(n)}</span><span class="ns${subMono ? " mono" : ""}">${esc(sub).replace(/-/g, "\u2011")}</span></button>`;
    });
    const dn = nodes.done;
    const doneLit = run && run.status === "done";
    html += `<button class="node end${doneLit ? " done-lit" : ""}" data-end="done" style="left:${dn.x}px;top:${dn.y}px;width:${dn.w}px;height:${dn.h}px"><span class="nt">${doneLit ? I.done() : ""}done</span></button>`;
    const pn = nodes.person;
    html += `<button class="node end person${pend ? " asking" : ""}" data-end="person" style="left:${pn.x}px;top:${pn.y}px;width:${pn.w}px;height:${pn.h}px"><span class="nt">${pend ? I.waiting() : I.person()}person</span></button>`;
    helpers.forEach((h) => {
      const p = nodes["helper:" + h.id];
      html += `<button class="node helper" data-helper="${esc(h.id)}" style="left:${p.x}px;top:${p.y}px;width:${p.w}px;height:${p.h}px">${runIcon(h.status)}<span class="nt">${esc(h.name)}</span><span class="k">helper</span></button>`;
    });

    const marker = (id, color) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1.5L9 5 1 8.5z" style="fill:${color}"/></marker>`;
    return `<div class="band" id="band"><div class="band-pad"><div class="band-inner" style="width:${width}px;height:${height}px">
      <svg class="edges" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs>${marker("ah", "var(--edge)")}${marker("ah-taken", "var(--icon-muted)")}${marker("ah-last", "var(--text)")}${marker("ah-ask", "var(--needs)")}</defs>${paths}</svg>
      ${html}${labels}</div></div></div>`;
  }

  // ---------- sidebar ----------
  function sideRuns() {
    const needs = S.runs.filter((r) => r.status === "waiting");
    const running = S.runs.filter((r) => r.status === "running");
    const finished = S.runs.filter((r) => !["waiting", "running"].includes(r.status)).sort((a, b) => (a.ended || 0) - (b.ended || 0));
    const cur = state.route && state.route.page === "run" ? state.route.id : null;
    const item = (r, age) => `<a class="nav-item${cur === r.id ? " on" : ""}" href="#run/${r.id}" title="${esc(r.title)}">${runIcon(r.status)}<span class="t">${esc(r.title)}</span><span class="age">${shortAge(age)}</span></a>`;
    const grp = (label, list, cls, ageOf) => list.length ? `<div class="group"><div class="group-h ${cls}">${label} <span class="n">${list.length}</span></div>${list.map((r) => item(r, ageOf(r))).join("")}</div>` : "";
    const p = state.route ? state.route.page : "home";
    return `<a class="nav-item${p === "home" ? " on" : ""}" href="#home">${I.home()}<span>Home</span>${needs.length ? `<span class="count" style="color:var(--needs-text)">${needs.length}</span>` : ""}</a>
      <a class="nav-item${p === "start" ? " on" : ""}" href="#start">${I.plus()}<span>Start a run</span></a>
      ${grp("Needs you", needs, "needs", (r) => r.needs.at)}
      ${grp("Running", running, "", (r) => r.started)}
      ${grp("Finished", finished, "", (r) => r.ended || r.started)}`;
  }
  function sideBuild() {
    const r = state.route || {};
    const on = (page, id) => (r.page === page && r.id === id ? " on" : "");
    const head = (href, label, n, page) => `<a class="group-h" href="${href}">${label} <span class="n">${n}</span></a>`;
    return `<div class="group" style="margin-top:4px">${head("#workflows", "Workflows", S.workflows.length)}
        ${S.workflows.map((w) => `<a class="nav-item${on("workflow", w.name)}" href="#workflow/${w.name}">${I.flow()}<span class="t">${esc(w.name)}</span>${w.check !== "ok" ? `<span class="age" title="sous check has a warning">1 warning</span>` : ""}</a>`).join("")}</div>
      <div class="group">${head("#agents", "Agents", S.agents.length)}
        ${S.agents.map((a) => `<a class="nav-item${on("agent", a.name)}" href="#agent/${a.name}">${I.agent()}<span class="t">${esc(a.name)}</span><span class="age">${esc(a.model.replace("-codex", ""))}</span></a>`).join("")}
        <span class="nav-item disabled" title="Creating agents from the page comes later">${I.plus()}<span>New agent</span><span class="age">later</span></span></div>
      <div class="group">${head("#skills", "Skills", S.skills.length)}
        ${S.skills.map((s) => `<a class="nav-item${on("skill", s.name)}" href="#skill/${s.name}">${I.skill()}<span class="t">${esc(s.name)}</span></a>`).join("")}</div>
      <div class="group">${head("#mcp", "MCP servers", S.mcp.length)}
        ${S.mcp.map((m) => `<a class="nav-item${on("mcp", m.name)}" href="#mcp/${m.name}">${I.plug()}<span class="t">${esc(m.name)}</span></a>`).join("")}</div>`;
  }
  function renderSide() {
    const el = document.getElementById("side");
    el.innerHTML = `<div class="side-top"><a class="brand" href="#home"><span class="logo">s</span>sous</a><button class="proj" title="Filter by project">All projects ${I.chev()}</button></div>
      <div class="seg" role="tablist"><button data-mode="run" class="${state.mode === "run" ? "on" : ""}" role="tab">Run</button><button data-mode="build" class="${state.mode === "build" ? "on" : ""}" role="tab">Build</button></div>
      <div class="side-scroll">${state.mode === "run" ? sideRuns() : sideBuild()}</div>`;
    const needs = S.runs.filter((r) => r.status === "waiting").length;
    document.getElementById("topbar").innerHTML = `<button class="icon-btn" data-act="drawer" aria-label="Open the sidebar">${I.menu()}</button><span class="where">${esc(whereLabel())}</span>${needs ? `<a class="needs-n" href="#home" title="${needs} runs need you">${I.waiting()}${needs}</a>` : ""}`;
  }
  function whereLabel() {
    const r = state.route || {};
    if (r.page === "run") { const run = runById(r.id); return run ? run.title : "Run"; }
    return { home: "Home", start: "Start a run", workflows: "Workflows", agents: "Agents", skills: "Skills", mcp: "MCP servers" }[r.page] || r.id || "sous";
  }

  // ---------- thread ----------
  function who(n, run) {
    if (n === "person") return `<span class="who you">you</span>`;
    if (n === "done") return `<span class="who">done</span>`;
    if (run && run.helpers && run.helpers.find((h) => h.name === n)) return `<button class="who" data-helper="${esc(run.helpers.find((h) => h.name === n).id)}">${esc(n)}</button>`;
    return `<button class="who" data-member="${esc(n)}">${esc(n)}</button>`;
  }
  let outId = 0;
  function gateLine(cmd) {
    const id = "out" + ++outId;
    const ok = cmd.passed;
    return `<div><button class="gate" aria-expanded="false" data-out="${id}"><span class="${ok ? "ok" : "bad"}">${ok ? I.check() : I.failed()}</span><span class="cmd">${esc(cmd.run)}</span><span>${ok ? `passed in ${esc(cmd.took)}` : "failed"}</span><span class="chev">${I.chevR()}</span></button><pre class="out" id="${id}" hidden>${esc(cmd.output)}</pre></div>`;
  }
  function head(t, run, tag) {
    return `<div class="ihead">${who(t.from, run)}<span class="arr">${I.arrow()}</span>${who(t.to, run)}${tag ? `<span class="tag">${tag}</span>` : ""}<span class="when" title="${t.at} minutes ago">${ago(t.at)}</span></div>`;
  }
  function threadItem(t, run) {
    const isHelperMsg = run.helpers && run.helpers.some((h) => h.name === t.from);
    switch (t.kind) {
      case "brief":
        if (run.brief && run.brief.length > t.text.length + 20) {
          const id = "out" + ++outId;
          return `<div class="item">${head(t, run, "brief")}<div class="ibody">${esc(t.text)}</div><div><button class="gate" aria-expanded="false" data-out="${id}"><span>The full brief</span><span class="chev">${I.chevR()}</span></button><div class="out" id="${id}" hidden style="font:13px/1.55 var(--sans)">${esc(run.brief)}</div></div></div>`;
        }
        return `<div class="item">${head(t, run, "brief")}<div class="ibody">${esc(t.text)}</div></div>`;
      case "note":
        return `<div class="line-item">${I.setup()}<div class="ibody">${who("setup", run)} ${esc(t.text.replace(/^setup /, ""))}</div><span class="when muted" style="margin-left:auto;font-size:12px;white-space:nowrap">${ago(t.at)}</span></div>`;
      case "helper": {
        const h = run.helpers.find((x) => x.name === t.to);
        return `<div class="line-item">${I.helper()}<div class="ibody">${who(t.from, run)} started a helper, ${who(t.to, run)}, to find where invoices are listed and filtered.</div><span class="when muted" style="margin-left:auto;font-size:12px;white-space:nowrap">${ago(t.at)}</span></div>`;
      }
      case "failed":
        return `<div class="item failed">${head(t, run, "did not go through")}${gateLine({ run: t.run, passed: false, output: t.output })}<div class="ibody">The command failed, so the work stayed with ${esc(t.from)}.</div></div>`;
      case "question": {
        const pending = run.needs && run.needs.kind === "question" && run.needs.from === t.from;
        return `<div class="item question">${head(t, run, pending ? `<span class="dot">${I.waiting()}</span> waits for your answer` : "question")}<div class="ibody">${esc(t.text)}</div>${pending ? `<button class="jump" data-act="to-needs">Answer it above the thread</button>` : ""}</div>`;
      }
      case "approval": {
        const pending = run.needs && run.needs.kind === "approval";
        return `<div class="item question">${head(t, run, pending ? `<span class="dot">${I.waiting()}</span> waits for your approval` : "approval")}<div class="ibody">${esc(t.text)}</div>${pending ? `<button class="jump" data-act="to-needs">Approve or send back above the thread</button>` : ""}</div>`;
      }
      case "answer":
        return `<div class="item">${head(t, run, "answer")}<div class="ibody">${esc(t.text)}</div></div>`;
      case "approved":
        return `<div class="line-item">${I.check()}<div class="ibody">You approved the draft of ${who(t.to, run)}.${t.text ? " " + esc(t.text) : ""}</div><span class="when muted" style="margin-left:auto;font-size:12px">${ago(t.at)}</span></div>`;
      case "result":
        return `<div class="item result">${head(t, run, "result")}${t.command ? gateLine(t.command) : ""}<div class="rbox">${esc(t.text)}</div></div>`;
      default:
        return `<div class="item${isHelperMsg ? " helper-msg" : ""}">${head(t, run, isHelperMsg ? "helper result" : t.from === "person" ? "message" : "")}<div class="ibody">${esc(t.text)}</div>${t.command ? gateLine(t.command) : ""}</div>`;
    }
  }
  function needsCard(run, inHome) {
    const n = run.needs;
    const title = inHome ? `<h3><a href="#run/${run.id}">${esc(run.title)}</a></h3>` : "";
    if (n.kind === "question") {
      return `<div class="needs-card" id="needs" data-run="${run.id}">${title}<div class="ihead" style="${inHome ? "margin-top:4px" : ""}">${I.waiting()}${who(n.from, run)}<span>asks you</span><span class="when">${ago(n.at)}</span></div>
        <div class="q">${esc(n.text)}</div>
        <textarea placeholder="Your answer goes to ${esc(n.from)}" aria-label="Your answer"></textarea>
        <div class="row"><button class="btn ink" data-act="answer" data-run="${run.id}">Send answer</button><span class="or">The run goes on as soon as you answer.</span></div></div>`;
    }
    return `<div class="needs-card" id="needs" data-run="${run.id}">${title}<div class="ihead" style="${inHome ? "margin-top:4px" : ""}">${I.waiting()}${who(n.from, run)}<span>asks for your approval</span><span class="when">${ago(n.at)}</span></div>
      <div class="draft">${esc(n.text)}</div>
      <textarea placeholder="What should change? Needed to send it back." aria-label="Note for ${esc(n.from)}"></textarea>
      <div class="row"><button class="btn ink" data-act="approve" data-run="${run.id}">Approve</button><button class="btn" data-act="sendback" data-run="${run.id}">Send back</button><span class="or">Approve runs <span class="mono">scripts/post-release.sh</span> next.</span></div></div>`;
  }
  function stateCard(run) {
    if (state.joined[run.id]) {
      const m = state.joined[run.id];
      return `<div class="state-card joined"><div class="ihead">${I.joined()}<span class="status-word">You are in the session of ${who(m, run)}</span></div><div class="q">The run waits for you to leave. When you close the session in ${esc(state.openWith)}, ${esc(m)} goes on from where you left it.</div><div class="row" style="margin-top:10px"><button class="btn sm" data-act="leave" data-run="${run.id}">I left the session</button></div></div>`;
    }
    if (run.needs) return needsCard(run, false);
    if (run.status === "done") return `<div class="state-card"><div class="ihead">${I.done()}<span class="status-word">Result</span><span class="when">${ago(run.ended)}</span></div><div class="q">${esc(run.result)}</div><div class="ihead" style="margin-top:10px">Branch <span class="mono" style="color:var(--text)">${esc(run.branch)}</span> holds the work.</div></div>`;
    if (run.status === "failed") return `<div class="state-card fail"><div class="ihead">${I.failed()}<span class="status-word">Failed</span><span class="when">${ago(run.ended)}</span></div><div class="q">${esc(run.reason)}</div></div>`;
    if (run.status === "stopped") return `<div class="state-card"><div class="ihead">${I.stopped()}<span class="status-word">Stopped</span><span class="when">${ago(run.ended)}</span></div><div class="q">${esc(run.reason)} Resume starts it again from where it stopped.</div></div>`;
    return "";
  }
  function liveLine(run) {
    const h = holderOf(run);
    if (!h || memberState(run, h) !== "working") return "";
    return `<div class="live">${I.running()}<span>${who(h, run)} is ${esc(memberOf(run, h).now || "working")}</span></div>`;
  }
  function composer(run) {
    if (["done", "failed", "stopped"].includes(run.status)) return `<div class="composer-done">${run.status === "done" ? "The run is done. Messages go to a run that is still going." : "Resume the run to message its members."}</div>`;
    const names = run.single ? ["agent"] : Object.keys(teamOf(run).members);
    const to = state.to[run.id] || (run.needs && run.needs.from) || holderOf(run) || names.find((n) => n !== "setup");
    state.to[run.id] = to;
    const toCtl = run.single
      ? `<span class="to-btn" style="background:none;padding:0">${esc(to)}</span>`
      : `<div class="to"><button class="to-btn" data-act="to-menu" aria-haspopup="menu">${I[memberIconKey(memberState(run, to))]()}${esc(to)}${I.chev()}</button>
        <div class="menu" id="to-menu" hidden role="menu"><div class="mh">Send to</div>${names.map((n) => `<button data-to="${esc(n)}" role="menuitem">${I[memberIconKey(memberState(run, n))]()}<span>${esc(n)}</span><span class="r">${esc(memberLine(run, n))}</span></button>`).join("")}</div></div>`;
    return `<div class="composer"><div class="composer-box"><textarea id="msg" rows="2" placeholder="Write to ${esc(to)}" aria-label="Message"></textarea>
      <div class="composer-row"><span class="to-l">To</span>${toCtl}<button class="btn ink sm" data-act="send" data-run="${run.id}">Send</button></div></div></div>`;
  }

  // ---------- pages ----------
  function runHead(run) {
    const wf = run.workflow ? `<span>Workflow <a href="#workflow/${run.workflow}"><b>${esc(run.workflow)}</b></a></span>` : run.single ? `<span><b>One session</b></span>` : `<span>Team <b>${esc(Object.keys(teamOf(run).members).join(", "))}</b></span>`;
    const actions = ["running", "waiting"].includes(run.status)
      ? `<button class="btn" data-act="stop">${I.stopped()}Stop</button>`
      : run.status === "done" ? `<button class="btn">Discard</button>` : `<button class="btn ink">Resume</button><button class="btn">Discard</button>`;
    const joinedNote = state.joined[run.id] ? `<span>${I.joined()}<b>Waits for you to leave the session</b></span>` : "";
    return `<div class="run-top"><div class="head"><h1>${esc(run.title)}</h1><div class="actions">${actions}</div></div>
      <div class="meta"><span>${runIcon(run.status)}<b>${statusWord[run.status]}</b></span>${joinedNote}<span class="mono">${run.id}</span>
      ${run.branch ? `<span>Branch <b class="mono">${esc(run.branch)}</b><button class="icon-btn" style="width:22px;height:22px" title="Copy the branch name" data-copy="${esc(run.branch)}">${I.copy()}</button></span>` : `<span>Works in <b class="mono">${esc(run.folder)}</b></span>`}
      ${wf}<span>Project <b>${esc(run.project)}</b></span><span>Started <b>${ago(run.started)}</b></span></div></div>`;
  }
  function pageRun(run) {
    if (!run) return `<div class="page"><h1>No such run</h1></div>`;
    let stage;
    if (run.single) {
      const m = run.members.agent;
      const st = memberState(run, "agent");
      stage = `<div class="band"><div class="band-pad"><div class="session-card col" style="padding:0;max-width:var(--col)">
        <div><div class="now">${I[memberIconKey(st)]()}<button class="who" data-member="agent">agent</button><span class="muted">${esc(memberLine(run, "agent"))}</span></div>
        <div class="last" style="margin-top:6px">${esc(m.last || "")}</div></div>
        <div class="pop-actions" style="margin-top:0">${joinActions(run, "agent")}</div></div></div></div>`;
    } else {
      stage = graph(teamOf(run), run);
    }
    const thread = (run.thread || []).map((t) => threadItem(t, run)).join("");
    return `${runHead(run)}${stage}<div class="col">${stateCard(run)}<div class="thread" id="thread">${thread}${liveLine(run)}</div>${composer(run)}</div>`;
  }

  function pageHome() {
    const needs = S.runs.filter((r) => r.status === "waiting");
    const running = S.runs.filter((r) => r.status === "running");
    const fin = S.runs.filter((r) => !["waiting", "running"].includes(r.status)).sort((a, b) => a.ended - b.ended);
    const runRow = (r) => {
      const h = holderOf(r);
      const s = r.single ? memberOf(r, "agent").now : h ? `${h} is ${memberOf(r, h).now || memberLine(r, h)}` : "";
      return `<a class="row" href="#run/${r.id}">${runIcon(r.status)}<span class="t">${esc(r.title)}</span><span class="r">${esc(r.project)}, started ${ago(r.started)}</span><span class="s">${esc(s)}</span></a>`;
    };
    const finRow = (r) => `<a class="row" href="#run/${r.id}">${runIcon(r.status)}<span class="t">${esc(r.title)}</span><span class="r">${esc(statusWord[r.status].toLowerCase())} ${ago(r.ended)}</span><span class="s">${esc(r.result || r.reason || "")}</span></a>`;
    return `<div class="page narrow"><div class="head"><h1>Home</h1><div class="actions"><a class="btn" href="#start">${I.plus()}Start a run</a></div></div>
      <div class="sec"><h2 class="needs">Needs you <span class="n">${needs.length}</span></h2><div class="home-needs">${needs.map((r) => needsCard(r, true)).join("") || `<p class="muted">Nothing needs you.</p>`}</div></div>
      <div class="sec"><h2>Running <span class="n">${running.length}</span></h2><div class="rows">${running.map(runRow).join("")}</div></div>
      <div class="sec"><h2>Finished <span class="n">${fin.length}</span></h2><div class="rows">${fin.map(finRow).join("")}</div></div></div>`;
  }

  function pageStart() {
    const sz = state.startSize;
    const wf = wfBy(state.startWf);
    const proj = `<div class="field"><label for="proj">Project</label><select id="proj">${S.projects.map((p) => `<option${p === "billing-api" ? " selected" : ""}>${p}</option>`).join("")}</select><span class="hint">A run gets its own worktree on a branch <span class="mono">sous/&lt;run&gt;</span>, unless its workflow says it works here.</span></div>`;
    let body = "";
    if (sz === "prompt") {
      body = `<div class="field"><label for="p">Prompt</label><textarea id="p" placeholder="Fix the failing date test."></textarea></div>
        <div class="field"><label for="ag">Agent</label><select id="ag"><option>None, a plain Claude Code session</option>${S.agents.map((a) => `<option>${a.name}</option>`).join("")}</select></div>`;
    } else if (sz === "team") {
      body = `<div class="field"><label>Agents, in order</label><div><div class="chips"><span class="chip">${I.agent()}implementer<button class="x" aria-label="Remove">${I.x()}</button></span><span class="chip">${I.agent()}reviewer<button class="x" aria-label="Remove">${I.x()}</button></span><button class="chip" style="color:var(--text-muted)">${I.plus()}Add an agent</button></div></div><span class="hint">Each one hands to the next, and the next may hand back. The last one hands to done.</span></div>
        <div class="field"><label for="p">Brief</label><textarea id="p" placeholder="What the team should do. The first agent gets it."></textarea></div>`;
    } else {
      body = `<div class="field"><label for="wf">Workflow</label><select id="wf" data-act="pick-wf">${S.workflows.map((w) => `<option${w.name === wf.name ? " selected" : ""}>${w.name}</option>`).join("")}</select><span class="hint">${esc(wf.description)}. <a href="#workflow/${wf.name}" style="text-decoration:underline">See its team</a></span></div>
        ${wf.inputs.map((i) => `<div class="field"><label for="in-${i.name}">${esc(i.name)} ${i.required ? `<span class="req">required</span>` : ""}</label><input id="in-${i.name}" value="${esc(i.default || "")}" placeholder="${esc(i.description)}"><span class="hint">${esc(i.description)}</span></div>`).join("")}`;
    }
    return `<div class="page narrow"><div class="head"><h1>Start a run</h1></div>
      <div class="sec" style="margin-top:20px"><div class="qbar" role="tablist">
        <button data-size="prompt" class="${sz === "prompt" ? "on" : ""}">One session</button><button data-size="team" class="${sz === "team" ? "on" : ""}">A team of agents</button><button data-size="workflow" class="${sz === "workflow" ? "on" : ""}">A workflow</button></div>
        <p class="size-desc">${{ prompt: "One agent session from a prompt. Its page shows the session and its thread, no graph.", team: "An ad hoc team from agent names, a chain. Its page shows the team graph.", workflow: "A saved workflow file: a team with routes, gate commands and inputs." }[sz]}</p></div>
      <div class="sec" style="margin-top:16px">${proj}${body}<div class="form-foot"><a class="btn ink" href="#run/r-3f9a">Start</a><span class="muted">Runs in the background. Its page opens.</span></div></div></div>`;
  }

  function wfSource(wf) {
    if (wf.source) return wf.source.replace(/\n$/, "").split("\n").map((l, i) => `<span class="ln">${i + 1}</span>${esc(l)}`).join("\n");
    const t = wf.team;
    const lines = ["---", `description: ${wf.description}`, "inputs:"];
    wf.inputs.forEach((i) => { lines.push(`  ${i.name}:`); lines.push(`    description: ${i.description}`); if (i.required) lines.push("    required: true"); if (i.default) lines.push(`    default: ${i.default}`); });
    lines.push(`place: ${wf.place}`, "team:", `  start: ${t.start}`, "  members:");
    Object.entries(t.members).forEach(([n, m]) => { if (m.builtin) return lines.push(`    ${n}: { builtin: true }`); lines.push(`    ${n}: { agent: ${m.agent}${m.model ? `, model: ${m.model}` : ""}${m.effort ? `, effort: ${m.effort}` : ""}${m.fresh ? ", fresh: true" : ""} }`); });
    lines.push("  routes:");
    t.routes.forEach((r) => lines.push(`    - { from: ${r.from}, to: ${r.to}${r.run ? `, run: "${r.run}"` : ""}${r.approval ? ", approval: true" : ""} }`));
    lines.push("---", "", ...wf.brief.split("\n"));
    return lines.map((l, i) => `<span class="ln">${i + 1}</span>${esc(l)}`).join("\n");
  }
  function pageWorkflow(wf) {
    if (!wf) return `<div class="page"><h1>No such workflow</h1></div>`;
    const ok = wf.check === "ok";
    const runs = wf.lastRuns.map(runById).filter(Boolean);
    return `<div class="run-top"><div class="head"><h1>${esc(wf.name)}</h1><div class="actions"><button class="btn" disabled title="Editing from the page comes later">Edit</button><button class="btn" data-act="to-start">Start</button></div></div>
      <p class="sub">${esc(wf.description)}</p>
      <div class="meta"><span class="mono" style="color:var(--text)">${esc(wf.file)}</span><span>Project <b>${esc(wf.project || "any")}</b></span><span>Works <b>${wf.place === "worktree" ? "in a new worktree" : "in the project folder"}</b></span><span>${ok ? I.check() : I.failed()}<b>${ok ? "sous check passed" : "sous check has 1 warning"}</b></span></div></div>
      ${graph(wf.team, null)}
      <div class="col">
        <div class="sec" id="wf-start"><h2>Start</h2>
          ${wf.inputs.map((i) => `<div class="field"><label for="w-${i.name}">${esc(i.name)} ${i.required ? `<span class="req">required</span>` : ""}</label><input id="w-${i.name}" value="${esc(i.default || "")}" placeholder="${esc(i.description)}"></div>`).join("")}
          <div class="form-foot"><a class="btn ink" href="#run/r-3f9a">Start</a><span class="muted">in ${esc(wf.project || "the project you pick")}</span></div></div>
        <div class="sec"><h2>Brief</h2><div class="box pre">${esc(wf.brief).replace(/\{\{(\w+)\}\}/g, '<span class="ph">{{$1}}</span>')}</div></div>
        <div class="sec"><h2>sous check</h2><div class="check-line">${ok ? I.check() + "<span>No problems found.</span>" : I.failed() + `<span>${esc(wf.check.replace(/^warning: /, ""))}</span>`}</div></div>
        <div class="sec"><h2>Last runs <span class="n">${runs.length}</span></h2><div class="rows">${runs.map((r) => `<a class="row" href="#run/${r.id}">${runIcon(r.status)}<span class="t">${esc(r.title)}</span><span class="r">${ago(r.ended || r.started)}</span></a>`).join("") || `<p class="muted">No runs yet.</p>`}</div></div>
        <div class="sec"><h2>Source file</h2><div class="box"><pre class="code">${wfSource(wf)}</pre></div></div>
      </div><div style="height:64px"></div>`;
  }
  function pageAgent(a) {
    if (!a) return `<div class="page"><h1>No such agent</h1></div>`;
    const skills = Array.isArray(a.skills) ? `<div class="chips">${a.skills.map((s) => `<a class="chip" href="#skill/${s}">${I.skill()}${esc(s)}</a>`).join("")}</div>` : esc(a.skills);
    const mcp = a.mcp.length ? `<div class="chips">${a.mcp.map((m) => `<a class="chip" href="#mcp/${m}">${I.plug()}${esc(m)}</a>`).join("")}</div>` : `<span class="muted">none</span>`;
    return `<div class="page narrow"><div class="head"><h1>${esc(a.name)}</h1><div class="actions"><button class="btn" disabled title="Editing from the page comes later">Edit</button></div></div>
      <p class="sub">${esc(a.description)}</p>
      <div class="sec"><dl class="kv wide"><dt>Runs on</dt><dd>${esc(a.runsOn)}</dd><dt>Model</dt><dd>${esc(a.model)}</dd><dt>Effort</dt><dd>${esc(a.effort)}</dd><dt>Tools</dt><dd>${a.tools === "all" ? "all" : `<span class="mono">${esc(a.tools)}</span>`}</dd><dt>Skills</dt><dd>${skills}</dd><dt>MCP servers</dt><dd>${mcp}</dd><dt>File</dt><dd class="mono">${esc(a.file)}</dd></dl></div>
      <div class="sec"><h2>Instructions</h2><div class="box pre">${esc(a.body)}</div></div>
      <div class="sec"><h2>Used by <span class="n">${a.usedBy.length}</span></h2><div class="rows">${a.usedBy.map((w) => `<a class="row plain" href="#workflow/${w}"><span class="t">${esc(w)}</span><span class="r">${esc(wfBy(w).description)}</span></a>`).join("") || `<p class="muted">No workflow uses it yet. A team of agent names can still start it.</p>`}</div></div></div>`;
  }
  function pageList(kind) {
    const conf = {
      workflows: { t: "Workflows", items: S.workflows, row: (w) => `<a class="row plain" href="#workflow/${w.name}"><span class="t">${esc(w.name)}</span><span class="r">${esc(w.project || "every project")}</span><span class="s">${esc(w.description)}</span></a>` },
      agents: { t: "Agents", items: S.agents, row: (a) => `<a class="row plain" href="#agent/${a.name}"><span class="t">${esc(a.name)}</span><span class="r">${esc(a.runsOn)}, ${esc(a.model)}</span><span class="s">${esc(a.description)}</span></a>`, action: `<button class="btn" disabled title="Creating agents from the page comes later">${I.plus()}New agent</button>` },
      skills: { t: "Skills", items: S.skills, row: (s) => `<a class="row plain" href="#skill/${s.name}"><span class="t">${esc(s.name)}</span><span class="r">${s.usedBy.length ? "used by " + esc(s.usedBy.join(", ")) : "no agent lists it"}</span><span class="s">${esc(s.description)}</span></a>` },
      mcp: { t: "MCP servers", items: S.mcp, row: (m) => `<a class="row plain" href="#mcp/${m.name}"><span class="t">${esc(m.name)}</span><span class="r">${m.tools} tools</span><span class="s"><span class="mono">${esc(m.where)}</span></span></a>` },
    }[kind];
    return `<div class="page narrow"><div class="head"><h1>${conf.t}</h1><div class="actions">${conf.action || ""}</div></div><div class="sec" style="margin-top:20px"><div class="rows">${conf.items.map(conf.row).join("")}</div></div></div>`;
  }
  function pageSkill(s) {
    if (!s) return `<div class="page"><h1>No such skill</h1></div>`;
    return `<div class="page narrow"><div class="head"><h1>${esc(s.name)}</h1></div><p class="sub">${esc(s.description)}</p>
      <div class="sec"><dl class="kv wide"><dt>File</dt><dd class="mono">${esc(s.file)}</dd><dt>Used by</dt><dd>${s.usedBy.length ? `<div class="chips">${s.usedBy.map((a) => `<a class="chip" href="#agent/${a}">${I.agent()}${esc(a)}</a>`).join("")}</div>` : `<span class="muted">No agent lists it. Agents with every skill, such as Codex ones, still load it.</span>`}</dd></dl></div></div>`;
  }
  function pageMcp(m) {
    if (!m) return `<div class="page"><h1>No such server</h1></div>`;
    const env = m.env ? Object.entries(m.env).map(([k, v]) => `<div class="mono">${esc(k)}=${esc(v)}</div>`).join("") : `<span class="muted">none</span>`;
    return `<div class="page narrow"><div class="head"><h1>${esc(m.name)}</h1></div>
      <div class="sec"><dl class="kv wide"><dt>Kind</dt><dd>${esc(m.kind)}</dd><dt>Address</dt><dd class="mono">${esc(m.where)}</dd><dt>Scope</dt><dd>${esc(m.scope)}</dd><dt>Tools</dt><dd>${m.tools}</dd><dt>Secrets</dt><dd>${env}</dd><dt>Used by</dt><dd>${m.usedBy.length ? `<div class="chips">${m.usedBy.map((a) => `<a class="chip" href="#agent/${a}">${I.agent()}${esc(a)}</a>`).join("")}</div>` : `<span class="muted">No agent lists it.</span>`}</dd></dl></div></div>`;
  }

  // ---------- popovers ----------
  function joinActions(run, name) {
    const st = memberState(run, name);
    const can = st !== "not started";
    const cmd = S.joinCommand(run.id, name);
    if (st === "joined") return `<button class="btn" data-act="message" data-member="${esc(name)}">Message</button><button class="btn ink" data-act="leave" data-run="${run.id}">I left the session</button>`;
    return `<button class="btn" data-act="message" data-member="${esc(name)}">Message</button>
      <div class="split"><button class="btn ink main-b" data-act="join" data-member="${esc(name)}" ${can ? "" : "disabled"}>${I.joined()}Join in ${esc(state.openWith)}</button><button class="btn ink arrow-b" data-act="join-menu" aria-haspopup="menu" aria-label="Open with" ${can ? "" : "disabled"}>${I.chev()}</button>
      <div class="menu" id="join-menu" hidden role="menu"><div class="mh">Open with</div>
        ${S.openWith.map((o) => `<button role="menuitem" data-open="${esc(o.name)}" data-member="${esc(name)}">${I.joined()}<span>${esc(o.name)}</span>${o.name === state.openWith ? `<span class="r">last used ${I.check()}</span>` : ""}</button>`).join("")}
        <hr><button role="menuitem" data-copy="${esc(cmd)}"><span style="display:inline-flex;color:var(--icon-muted)">${I.copy()}</span><span class="two"><span>Copy command</span><span class="mono muted">${esc(cmd)}</span></span></button></div></div>`;
  }
  function popMember(run, name, workflow) {
    if (workflow) {
      const def = workflow.team.members[name];
      const a = agentBy(def.agent);
      return `<div class="pop-head"><h3>${def.builtin ? I.setup() : I.agent()}${esc(name)}</h3><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
        <div class="pop-sec">${esc(def.builtin ? "Built in. It readies the run's worktree: installs the packages and runs the tests once." : a ? a.description : "No agent file. It runs as a plain session.")}</div>
        <dl class="kv"><dt>Agent</dt><dd>${a ? `<a href="#agent/${a.name}">${esc(a.name)}</a>` : esc(def.builtin ? "built in" : def.agent)}</dd>${def.model ? `<dt>Model</dt><dd>${esc(def.model)}</dd>` : ""}${def.effort ? `<dt>Effort</dt><dd>${esc(def.effort)}</dd>` : ""}${def.fresh ? `<dt>Session</dt><dd>a fresh one each turn</dd>` : ""}<dt>Hands to</dt><dd>${workflow.team.routes.filter((r) => r.from === name).map((r) => esc(r.to)).join(", ")}</dd></dl>`;
    }
    const m = memberOf(run, name);
    const team = teamOf(run);
    const def = team ? team.members[name] : null;
    const a = def ? agentBy(def.agent) : null;
    const st = memberState(run, name);
    const helpers = (run.helpers || []).filter((h) => h.startedBy === name);
    const now = st === "joined" ? "You are in this session. The run waits for you to leave." : st === "working" || st === "asking" ? m.now || memberLine(run, name) : st === "not started" ? "Not started. It starts when a member hands to it." : st === "done" ? "Done, nothing to do now." : "Idle. It handed the work on and waits for its next turn.";
    return `<div class="pop-head"><h3>${I[memberIconKey(st)]()}${esc(name)}</h3><span class="st">${esc(memberLine(run, name))}</span><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
      <div class="pop-sec"><div class="lbl">Now</div><div class="now">${esc(now)}</div></div>
      <div class="pop-sec"><div class="lbl">Last text</div><div class="quote">${m.last ? esc(m.last) : `<span class="muted">Nothing yet.</span>`}</div></div>
      <dl class="kv">${def && def.builtin ? `<dt>Agent</dt><dd>built in</dd>` : `<dt>Agent</dt><dd>${a ? `<a href="#agent/${a.name}">${esc(a.name)}</a>` : esc(def ? def.agent : "none, a plain Claude Code session")}</dd><dt>Model</dt><dd>${esc((def && def.model) || (run.single ? "sonnet" : "the agent's own"))}</dd><dt>Effort</dt><dd>${esc((def && def.effort) || "medium")}</dd>`}${def && def.fresh ? `<dt>Session</dt><dd>a fresh one each turn</dd>` : ""}${helpers.length ? `<dt>Helpers</dt><dd>${helpers.map((h) => `<button class="who" data-helper="${esc(h.id)}" style="font-weight:400;text-decoration:underline;text-decoration-color:var(--border-strong)">${esc(h.name)}</button>`).join(", ")}</dd>` : ""}</dl>
      ${["done", "failed", "stopped"].includes(run.status) ? "" : `<div class="pop-actions">${joinActions(run, name)}</div>`}`;
  }
  function popRoute(key, run, team) {
    const [from, to] = key.split(">");
    const r = team.routes.find((x) => x.from === from && x.to === to) || { from, to, ask: true };
    const stats = run ? routeStats(run, team) : null;
    const count = stats ? stats.counts[key] || 0 : null;
    const fails = stats ? stats.fails[key] || 0 : 0;
    const lastOn = stats ? stats.lastOn[key] : null;
    let out = "";
    if (lastOn && (lastOn.command || lastOn.kind === "failed")) {
      const c = lastOn.command || { run: lastOn.run, passed: false, output: lastOn.output };
      out = `<div class="pop-sec"><div class="lbl">Last output, ${c.passed ? `passed in ${esc(c.took)}` : "failed"} ${ago(lastOn.at)}</div><pre class="out" style="margin:0">${esc(c.output)}</pre></div>`;
    } else if (run && r.run) out = `<div class="pop-sec"><div class="lbl">Last output</div><div class="muted">The command has not run yet.</div></div>`;
    const cmd = r.run ? `<span class="mono">${esc(r.run)}</span><div class="muted" style="margin-top:2px">It must pass before a handoff on this route goes through.</div>` : r.approval ? `Your approval. You approve or send back each handoff on this route.` : r.ask ? `None. Any member can ask you a question.` : `None. A handoff on this route goes through at once.`;
    return `<div class="pop-head"><h3>${esc(from)}<span class="arr" style="color:var(--icon-muted);display:inline-flex">${I.arrow()}</span>${esc(to)}</h3><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
      <div class="pop-sec"><div class="lbl">Command</div><div>${cmd}</div></div>
      ${run ? `<div class="pop-sec"><div class="lbl">Taken</div><div>${count === 0 ? "Not yet" : count === 1 ? "Once" : `${count} times`}${fails ? `, and ${fails} ${fails === 1 ? "attempt" : "attempts"} failed the command` : ""}</div></div>` : ""}${out}`;
  }
  function popEnd(kind, run) {
    if (kind === "done") return `<div class="pop-head"><h3>${run && run.status === "done" ? I.done() : ""}done</h3><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div><div class="pop-sec">${run && run.result ? esc(run.result) : "A handoff to done ends the run. Its message is the result."}</div>`;
    const pend = run && run.needs;
    return `<div class="pop-head"><h3>${pend ? I.waiting() : I.person()}person</h3><span class="st">you</span><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
      <div class="pop-sec">${pend ? `${esc(pend.from)} ${pend.kind === "approval" ? "waits for your approval" : "asks you a question"}. The card at the top of the thread takes your ${pend.kind === "approval" ? "decision" : "answer"}.` : "Any member can hand you a question, and you can message any member with the box under the thread."}</div>
      ${pend ? `<div class="pop-actions"><button class="btn ink" data-act="to-needs">${pend.kind === "approval" ? "Approve or send back" : "Answer"}</button></div>` : ""}`;
  }
  function popHelper(run, id) {
    const h = run.helpers.find((x) => x.id === id);
    return `<div class="pop-head"><h3>${runIcon(h.status)}${esc(h.name)}</h3><span class="st">helper of ${esc(h.startedBy)}</span><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
      <div class="pop-sec"><div class="lbl">Now</div><div>Done. It sent its result to ${esc(h.startedBy)}.</div></div>
      <div class="pop-sec"><div class="lbl">Last text</div><div class="quote">${esc(h.result)}</div></div>
      <dl class="kv"><dt>Session</dt><dd class="mono">${esc(h.id)}</dd></dl>
      <div class="pop-actions"><div class="split"><button class="btn ink main-b" data-act="join" data-member="${esc(h.id)}">${I.joined()}Join in ${esc(state.openWith)}</button></div></div>`;
  }

  const popEl = () => document.getElementById("pop");
  function openPop(kind, id, anchor, opts = {}) {
    const r = state.route;
    const run = r.page === "run" ? runById(r.id) : null;
    const wf = r.page === "workflow" ? wfBy(r.id) : null;
    const team = run ? teamOf(run) : wf ? wf.team : null;
    let html = "", small = false;
    if (kind === "member") html = popMember(run, id, wf);
    else if (kind === "route") { html = popRoute(id, run, team); small = true; }
    else if (kind === "end") { html = popEnd(id, run); small = true; }
    else if (kind === "helper") html = popHelper(run, id);
    state.pop = { kind, id, anchor };
    const el = popEl();
    el.className = "pop" + (small ? " small" : "");
    el.innerHTML = html;
    el.hidden = false;
    document.getElementById("sheet-scrim").hidden = !isNarrow();
    markSelected();
    place();
    if (opts.joinMenu) toggleMenu("join-menu", true);
    if (kind === "member" && run) history.replaceState(null, "", `#run/${run.id}/${id}`);
  }
  function closePop() {
    if (!state.pop) return;
    const r = state.route;
    state.pop = null;
    popEl().hidden = true;
    document.getElementById("sheet-scrim").hidden = true;
    markSelected();
    if (r && r.page === "run") history.replaceState(null, "", `#run/${r.id}`);
  }
  function markSelected() {
    document.querySelectorAll(".node.sel, .elabel.on").forEach((n) => n.classList.remove("sel", "on"));
    document.querySelectorAll(".e.on").forEach((n) => n.classList.remove("on"));
    if (!state.pop) return;
    const { kind, id } = state.pop;
    const sel = kind === "member" ? `.node[data-member="${id}"]` : kind === "end" ? `.node[data-end="${id}"]` : kind === "helper" ? `.node[data-helper="${id}"]` : `.elabel[data-route="${id}"]`;
    document.querySelectorAll(sel).forEach((n) => n.classList.add(kind === "route" ? "on" : "sel"));
    if (kind === "route") document.querySelectorAll(`.e[data-key="${id}"]`).forEach((n) => n.classList.add("on"));
  }
  const isNarrow = () => window.innerWidth <= 760;
  function place() {
    if (!state.pop) return;
    const el = popEl();
    if (isNarrow()) { el.style.left = ""; el.style.top = ""; return; }
    let a = state.pop.anchor;
    if (!a || !document.body.contains(a)) return;
    const r = a.getBoundingClientRect();
    const pw = el.offsetWidth, ph = el.offsetHeight;
    let left = Math.min(r.left, window.innerWidth - 16 - pw);
    left = Math.max(16, left);
    let top = r.bottom + 10;
    if (top + ph > window.innerHeight - 12 && r.top - 10 - ph > 12) top = r.top - 10 - ph;
    el.style.left = left + "px";
    el.style.top = top + "px";
  }
  function toggleMenu(id, force) {
    const m = document.getElementById(id);
    if (!m) return;
    const open = force != null ? force : m.hidden;
    document.querySelectorAll(".menu").forEach((x) => { if (x !== m) x.hidden = true; });
    m.hidden = !open;
  }

  // ---------- routing ----------
  function parse() {
    const parts = (location.hash || "#home").slice(1).split("/");
    return { page: parts[0] || "home", id: parts[1], member: parts[2] };
  }
  function render(withPanel) {
    const r = parse();
    const key = r.page + "/" + (r.id || "");
    state.route = r;
    const buildPages = ["workflow", "workflows", "agent", "agents", "skill", "skills", "mcp"];
    state.mode = buildPages.includes(r.page) ? "build" : "run";
    if (state.mode === "build") state.lastBuild = "#" + key.replace(/\/$/, ""); else state.lastRun = "#" + key.replace(/\/$/, "");
    if (state.pop) { state.pop = null; popEl().hidden = true; document.getElementById("sheet-scrim").hidden = true; }
    const main = document.getElementById("main");
    if (key !== state.key) {
      let html;
      switch (r.page) {
        case "run": html = pageRun(runById(r.id)); break;
        case "start": html = pageStart(); break;
        case "workflow": html = pageWorkflow(wfBy(r.id)); break;
        case "agent": html = pageAgent(agentBy(r.id)); break;
        case "skill": html = pageSkill(S.skills.find((s) => s.name === r.id)); break;
        case "mcp": html = r.id ? pageMcp(S.mcp.find((m) => m.name === r.id)) : pageList("mcp"); break;
        case "workflows": case "agents": case "skills": html = pageList(r.page); break;
        default: html = pageHome();
      }
      main.innerHTML = html;
      main.scrollTop = 0;
      state.key = key;
    }
    renderSide();
    const band = document.getElementById("band");
    const lit = band && (band.querySelector(".node.lit") || band.querySelector(".node.asking"));
    if (band && lit && band.scrollWidth > band.clientWidth) band.scrollLeft = Math.max(0, lit.offsetLeft + lit.offsetWidth / 2 - band.clientWidth / 2 + 16);
    document.getElementById("app").classList.remove("drawer");
    renderMock();
    if (r.page === "run" && r.member) {
      const a = document.querySelector(`.node[data-member="${r.member}"]`) || document.querySelector(`.who[data-member="${r.member}"]`);
      if (a) openPop("member", r.member, a, { joinMenu: true });
    }
  }
  function rerenderMain() { state.key = null; const r = parse(); if (r.member) history.replaceState(null, "", `#${r.page}/${r.id}`); render(); }

  // ---------- actions ----------
  function sendMessage(run) {
    const ta = document.getElementById("msg");
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    run.thread.push({ kind: "message", from: "person", to: state.to[run.id], at: 0, text });
    const top = document.getElementById("main").scrollTop;
    rerenderMain();
    const main = document.getElementById("main");
    main.scrollTop = main.scrollHeight;
  }
  function answer(run, card) {
    const text = card.querySelector("textarea").value.trim();
    if (!text) { card.querySelector("textarea").focus(); return; }
    const from = run.needs.from;
    run.thread.push({ kind: "answer", from: "person", to: from, at: 0, text });
    run.needs = null;
    run.status = "running";
    Object.assign(run.members[from], { state: "working", now: "reading your answer" });
    rerenderMain();
  }
  function approve(run, card, back) {
    const note = card.querySelector("textarea").value.trim();
    const from = run.needs.from;
    if (back && !note) { card.querySelector("textarea").focus(); card.querySelector("textarea").placeholder = "Write what should change, then send it back."; return; }
    run.thread.push(back ? { kind: "message", from: "person", to: from, at: 0, text: note } : { kind: "approved", from: "person", to: from, at: 0, text: note });
    run.needs = null;
    run.status = "running";
    Object.assign(run.members[from], { state: "working", now: back ? "rewriting the draft" : "running scripts/post-release.sh" });
    rerenderMain();
  }
  function copy(text, el) {
    try { navigator.clipboard && navigator.clipboard.writeText(text); } catch (e) { /* file:// may refuse */ }
    const span = el.querySelector(".two span") || null;
    if (span) { const was = span.textContent; span.textContent = "Copied"; setTimeout(() => { span.textContent = was; }, 1200); }
    else el.title = "Copied";
  }

  document.addEventListener("click", (ev) => {
    const t = ev.target;
    const c = (sel) => t.closest(sel);
    const r = state.route;
    const run = r && r.page === "run" ? runById(r.id) : null;
    const inPop = c("#pop");

    // menus first
    if (c("[data-act=join-menu]")) { toggleMenu("join-menu"); return; }
    if (c("[data-act=to-menu]")) { toggleMenu("to-menu"); return; }
    const toPick = c("[data-to]");
    if (toPick && run) { state.to[run.id] = toPick.dataset.to; const box = document.querySelector(".composer"); const v = document.getElementById("msg").value; box.outerHTML = composer(run); document.getElementById("msg").value = v; document.getElementById("msg").focus(); return; }
    const openW = c("[data-open]");
    if (openW && run) { state.openWith = openW.dataset.open; state.joined[run.id] = openW.dataset.member; closePop(); rerenderMain(); return; }
    const cp = c("[data-copy]");
    if (cp) { copy(cp.dataset.copy, cp); return; }
    if (!c(".menu")) document.querySelectorAll(".menu").forEach((m) => (m.hidden = true));

    const mode = c("[data-mode]");
    if (mode) { const m = mode.dataset.mode; if (m !== state.mode) location.hash = m === "run" ? state.lastRun : state.lastBuild; return; }
    const size = c("[data-size]");
    if (size) { state.startSize = size.dataset.size; rerenderMain(); return; }
    if (c("[data-act=drawer]")) { document.getElementById("app").classList.add("drawer"); return; }
    if (c(".scrim")) { document.getElementById("app").classList.remove("drawer"); return; }
    if (c("#sheet-scrim") || c("[data-act=close]")) { closePop(); return; }

    const gate = c(".gate");
    if (gate) { const o = document.getElementById(gate.dataset.out); o.hidden = !o.hidden; gate.setAttribute("aria-expanded", String(!o.hidden)); return; }

    const act = c("[data-act]");
    if (act) {
      const a = act.dataset.act;
      if (a === "send" && run) return sendMessage(run);
      if (a === "answer") { const rr = runById(act.dataset.run); return answer(rr, act.closest(".needs-card")); }
      if (a === "approve" || a === "sendback") { const rr = runById(act.dataset.run); return approve(rr, act.closest(".needs-card"), a === "sendback"); }
      if (a === "message" && run) { const m = act.dataset.member; state.to[run.id] = m; closePop(); const box = document.querySelector(".composer"); if (box) { box.outerHTML = composer(run); const ta = document.getElementById("msg"); ta.focus(); } return; }
      if (a === "join" && run) { if (run.helpers && run.helpers.some((h) => h.id === act.dataset.member)) { closePop(); return; } state.joined[run.id] = act.dataset.member; closePop(); rerenderMain(); return; }
      if (a === "leave" && run) { delete state.joined[run.id]; closePop(); rerenderMain(); return; }
      if (a === "to-needs") { closePop(); const n = document.getElementById("needs"); if (n) { n.scrollIntoView({ block: "center" }); const ta = n.querySelector("textarea"); if (ta) ta.focus({ preventScroll: true }); } return; }
      if (a === "to-start") { const s = document.getElementById("wf-start"); if (s) s.scrollIntoView({ block: "start" }); const i = s && s.querySelector("input"); if (i) i.focus({ preventScroll: true }); return; }
      if (a === "stop") return;
    }

    if (r && (r.page === "run" || r.page === "workflow")) {
      const node = c("[data-member]");
      if (node && !inPop) { if (state.pop && state.pop.kind === "member" && state.pop.id === node.dataset.member) return closePop(); return openPop("member", node.dataset.member, node); }
      const route = c("[data-route]");
      if (route) { if (state.pop && state.pop.id === route.dataset.route) return closePop(); return openPop("route", route.dataset.route, route.classList.contains("hit") ? route : route); }
      const end = c("[data-end]");
      if (end) return openPop("end", end.dataset.end, end);
      const helper = c("[data-helper]");
      if (helper) return openPop("helper", helper.dataset.helper, helper);
    }
    if (state.pop && !inPop) closePop();
  });
  // SVG paths have pointer-events on their stroke only: route clicks on the hit path arrive above.
  document.addEventListener("change", (ev) => {
    if (ev.target.matches("[data-act=pick-wf]")) { state.startWf = ev.target.value; rerenderMain(); }
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      const open = [...document.querySelectorAll(".menu")].find((m) => !m.hidden);
      if (open) { open.hidden = true; return; }
      if (state.pop) { closePop(); return; }
      document.getElementById("app").classList.remove("drawer");
    }
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && ev.target.id === "msg") {
      const run = runById(state.route.id);
      if (run) sendMessage(run);
    }
  });
  window.addEventListener("hashchange", () => render());
  window.addEventListener("resize", () => { document.getElementById("sheet-scrim").hidden = !(state.pop && isNarrow()); place(); });
  document.addEventListener("scroll", () => place(), true);

  // ---------- mock control ----------
  function renderMock() {
    const el = document.getElementById("mockctl");
    const theme = document.documentElement.getAttribute("data-theme") || "system";
    const links = [["#home", "home"], ["#run/r-7k2m", "run r-7k2m, question"], ["#run/r-7k2m/reviewer", "r-7k2m, reviewer + Join menu"], ["#run/r-3f9a", "run r-3f9a, running"], ["#run/r-2b7e", "run r-2b7e, approval"], ["#run/r-8c1d", "run r-8c1d, one session"], ["#run/r-9d4c", "run r-9d4c, done"], ["#run/r-1c5f", "run r-1c5f, failed"], ["#start", "start"], ["#workflow/implement-ticket", "workflow implement-ticket"], ["#agent/implementer", "agent implementer"], ["#skills", "skills"], ["#skill/writing-tests", "skill writing-tests"], ["#mcp", "mcp"], ["#mcp/linear", "mcp linear"]];
    el.innerHTML = `<button data-mock="toggle">mock ${state.mockOpen ? "[-]" : "[+]"}</button>${state.mockOpen ? `<div class="mc-body">${links.map(([h, l]) => `<a href="${h}">${l}</a>`).join("")}
      <div class="mc-theme">${["light", "dark", "system"].map((t) => `<button data-theme-set="${t}" class="${theme === t ? "on" : ""}">${t}</button>`).join("")}</div><a href="../index.html">all proposals</a></div>` : ""}`;
  }
  document.getElementById("mockctl").addEventListener("click", (ev) => {
    ev.stopPropagation();
    const t = ev.target.closest("[data-mock],[data-theme-set],a");
    if (!t) return;
    if (t.dataset.mock) { state.mockOpen = !state.mockOpen; renderMock(); }
    else if (t.dataset.themeSet) { const v = t.dataset.themeSet; if (v === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", v); renderMock(); }
    else if (t.getAttribute("href").startsWith("#")) { ev.preventDefault(); if (location.hash === t.getAttribute("href")) render(); else location.hash = t.getAttribute("href"); }
  });

  render();
})();
