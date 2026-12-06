// Proposal e-graph-chat: "Graph and chat", round 2, grown from b-stage. Plain script, no modules,
// so it opens from file://. The graph is the run's base view and runs top to bottom; the thread is
// a chat pane docked on the right that can fold to a thin rail.
(function () {
  "use strict";
  const S = window.SOUS;
  const runById = (id) => S.runs.find((r) => r.id === id);
  const agentBy = (n) => S.agents.find((a) => a.name === n);
  const wfBy = (n) => S.workflows.find((w) => w.name === n);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ago = (m) => (m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`);
  const shortAge = (m) => (m < 1 ? "now" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`);
  const firstLine = (s) => String(s || "").split("\n").find((l) => l.trim()) || "";
  const ENDED = ["done", "failed", "stopped", "interrupted"];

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
    arrow: () => svg(`<path d="M2.5 7h9M8.5 4l3 3-3 3"/>`),
    copy: () => svg(`<rect x="4.75" y="4.75" width="7" height="7" rx="1.25"/><path d="M9.25 4.75V3a.75.75 0 0 0-.75-.75H3a.75.75 0 0 0-.75.75v5.5c0 .41.34.75.75.75h1.75"/>`),
    x: () => svg(`<path d="M3.75 3.75l6.5 6.5M10.25 3.75l-6.5 6.5"/>`),
    check: () => svg(`<path d="M2.75 7.4l2.9 2.85 5.6-6.1"/>`),
    person: () => svg(`<circle cx="7" cy="4.75" r="2.25"/><path d="M2.75 12c.4-2.3 2.15-3.75 4.25-3.75S10.85 9.7 11.25 12"/>`),
    flow: () => svg(`<rect x="1.75" y="2" width="4" height="3.5" rx=".75"/><rect x="8.25" y="8.5" width="4" height="3.5" rx=".75"/><path d="M3.75 5.5v2.25c0 1 .75 1.75 1.75 1.75h2.75"/>`),
    skill: () => svg(`<path d="M2.75 2.75h3.5c.7 0 .75.5.75 1.25v7.25c0-.6-.4-1-1-1H2.75z"/><path d="M11.25 2.75h-3.5c-.7 0-.75.5-.75 1.25v7.25c0-.6.4-1 1-1h3.25z"/>`),
    plug: () => svg(`<path d="M5 2v2.5M9 2v2.5M3.75 4.5h6.5v2.25a3.25 3.25 0 0 1-6.5 0zM7 10v2.25"/>`),
    menu: () => svg(`<path d="M2.5 4h9M2.5 7h9M2.5 10h9"/>`, "ico16"),
    chat: () => svg(`<path d="M2.25 3.5c0-.69.56-1.25 1.25-1.25h7c.69 0 1.25.56 1.25 1.25v5c0 .69-.56 1.25-1.25 1.25H6.25L3.5 11.75V9.75h0c-.69 0-1.25-.56-1.25-1.25z"/>`),
    panel: () => svg(`<rect x="1.75" y="2.25" width="10.5" height="9.5" rx="1.5"/><path d="M8.25 2.25v9.5"/>`),
  };
  const runIcon = (st) => (I[{ running: "running", waiting: "waiting", done: "done", failed: "failed", stopped: "stopped", interrupted: "interrupted" }[st]] || I.idle)();
  const memberIconKey = (st) => ({ working: "running", asking: "waiting", done: "done", idle: "idle", "not started": "notstarted", failed: "failed", stopped: "stopped", joined: "joined" }[st] || "idle");
  const statusWord = { running: "Running", waiting: "Needs you", done: "Done", failed: "Failed", stopped: "Stopped", interrupted: "Interrupted" };

  // ---------- avatars ----------
  // An agent's avatar is a shape and a color from a small muted palette, set by the avatar line of
  // its agent file. Copper, blue and red stay out: they mean needs you, running and failed.
  const SHAPES = {
    circle: `<circle cx="12" cy="12" r="11"/>`,
    square: `<rect x="1.5" y="1.5" width="21" height="21" rx="6"/>`,
    hex: `<path d="M12 1.9l8.8 5.05v10.1L12 22.1l-8.8-5.05V6.95z" stroke-width="2.6" stroke-linejoin="round"/>`,
    blob: `<path d="M12 1.4c2.7 0 4.5 1.6 5.3 3.5 2.2 0 4.4 1.3 5 3.9.6 2.6-.6 4.5-2.1 5.6.6 2.2 0 4.6-2.2 6-2.2 1.4-4.6 1-6 0-1.4 1-3.8 1.4-6 0-2.2-1.4-2.8-3.8-2.2-6C1.3 13.3.1 11.4.7 8.8 1.3 6.2 3.5 4.9 5.7 4.9 6.5 3 8.3 1.4 12 1.4z"/>`,
    drop: `<path d="M12 1c3.3 3.5 10 9.1 10 14.1a10 10 0 0 1-20 0C2 10.1 8.7 4.5 12 1z"/>`,
  };
  const SHAPE_NAMES = Object.keys(SHAPES);
  const PALETTE = ["sage", "lavender", "teal", "rose", "olive", "sand", "slate"];
  function pickAvatar(name) {
    let h = 7;
    for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return { shape: SHAPE_NAMES[h % SHAPE_NAMES.length], color: PALETTE[(h >>> 4) % PALETTE.length], picked: true };
  }
  function avSvg(spec, letter, size) {
    const s = size || 24;
    const open = `<svg class="av" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true">`;
    const text = (ch, cls, y) => (s >= 18 && ch ? `<text x="12" y="${y || 12.4}" text-anchor="middle" dominant-baseline="central" class="av-l${cls ? " " + cls : ""}">${esc(ch)}</text>` : "");
    if (spec.kind === "you") return `${open}<circle cx="12" cy="12" r="11" fill="var(--ink)"/><g transform="translate(5 5)" fill="none" stroke="var(--on-ink)" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="4.9" r="2.2"/><path d="M3 11.6c.4-2.1 2-3.4 4-3.4s3.6 1.3 4 3.4"/></g></svg>`;
    if (spec.kind === "done") return `${open}<circle cx="12" cy="12" r="10.5" fill="none" stroke="var(--icon-muted)" stroke-width="1.5"/><path d="M7.4 12.3l3.1 3 6.1-6.6" fill="none" stroke="var(--icon-muted)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    if (spec.kind === "setup") return `${open}<rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="var(--av-stone)"/><g transform="translate(5 5)" fill="none" stroke="var(--av-fg)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 2.5a3 3 0 0 0-3.7 3.9L2.5 8.7v2.8h2.8l2.3-2.3a3 3 0 0 0 3.9-3.7L9.6 7.4 7.6 7.1 7.3 5.1z"/></g></svg>`;
    if (spec.kind === "helper") return `${open}<circle cx="12" cy="12" r="10.4" fill="none" stroke="var(--icon-muted)" stroke-width="1.4" stroke-dasharray="2.6 2.2"/>${text(letter, "mut")}</svg>`;
    if (spec.kind === "all") return `${open}<circle cx="12" cy="12" r="11" fill="var(--bg-selected)"/>${text("@", "ink", 11.6)}</svg>`;
    const shape = SHAPES[spec.shape] ? spec.shape : "circle";
    return `${open}<g fill="var(--av-${spec.color})" stroke="var(--av-${spec.color})" stroke-width="0">${SHAPES[shape]}</g>${text(letter, "", shape === "drop" ? 14.4 : 12.4)}</svg>`;
  }
  function specOf(name, ctx) {
    ctx = ctx || {};
    if (name === "person" || name === "you") return { kind: "you" };
    if (name === "done") return { kind: "done" };
    if (name === "everyone") return { kind: "all" };
    if (name === "setup") return { kind: "setup" };
    const run = ctx.run;
    if (run && run.helpers && run.helpers.some((h) => h.name === name || h.id === name)) return { kind: "helper" };
    const team = ctx.team || (run && teamOf(run));
    const def = team && team.members[name];
    const agentName = def ? def.agent : run && run.single ? null : name;
    const a = agentName ? agentBy(agentName) : null;
    if (a && a.avatar) return a.avatar;
    return pickAvatar(agentName || name);
  }
  const av = (name, ctx, size) => avSvg(specOf(name, ctx), String(name || "").charAt(0).toUpperCase(), size);

  // ---------- state ----------
  const state = {
    mode: "run",
    lastRun: "#home",
    lastBuild: "#workflows",
    key: null,
    route: null,
    pop: null, // { kind, id, anchor }: the card on the page
    sel: null, // { kind: "member" | "route", id }: what the graph has selected and the thread shows
    rcpt: {}, // run id -> the names the box writes to
    reply: {}, // run id -> "message" when the person writes to others while a member waits
    joined: {}, // run id -> the member or helper the person is joined to
    openWith: "paradev",
    startSize: "workflow",
    startWf: "implement-ticket",
    mockOpen: false,
    pane: true, // the thread pane is open; false folds it to a rail
    tab: "team", // on a phone: "team" or "thread"
    groupBy: "project",
    folded: {},
    mention: null,
  };
  const curRun = () => (state.route && state.route.page === "run" ? runById(state.route.id) : null);

  // ---------- team helpers ----------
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
    const has = (n) => team.members[n] || n === "done" || n === "person";
    (run.thread || []).forEach((t) => {
      if (t.kind === "note" && team.members.setup) { const k = routeKey("setup", team.start); counts[k] = (counts[k] || 0) + 1; last = k; lastOn[k] = t; return; }
      if (!t.from || t.from === "person" || !team.members[t.from] || !has(t.to)) return;
      const k = routeKey(t.from, t.to);
      if (t.kind === "failed") { fails[k] = (fails[k] || 0) + 1; lastOn[k] = t; return; }
      if (["message", "question", "approval", "result"].includes(t.kind)) { counts[k] = (counts[k] || 0) + 1; last = k; lastOn[k] = t; }
    });
    return { counts, fails, last, lastOn };
  }
  function members(run) {
    return run.single ? ["agent"] : Object.keys(teamOf(run).members).filter((n) => n !== "setup");
  }

  // ---------- the graph: top to bottom, so it fits beside the thread ----------
  function labelWidth(e) {
    let w = 0;
    if (e.run) w += e.run.length * 7.3 + 12;
    else if (e.approval) w += 62;
    if (e.failLast) w += 20;
    if (e.count) w += 24;
    return w;
  }
  function graph(team, run) {
    const names = Object.keys(team.members);
    const order = names.includes("setup") ? ["setup", ...names.filter((n) => n !== "setup")] : names;
    const cols = [...order, "done"];
    const ctx = { run, team };
    const stats = run ? routeStats(run, team) : { counts: {}, fails: {}, last: null, lastOn: {} };
    const edges = team.routes.map((r) => ({ ...r, key: routeKey(r.from, r.to) }));
    if (run) (run.thread || []).forEach((t) => {
      if ((t.kind === "question" || t.kind === "approval") && t.to === "person" && !edges.find((e) => e.key === routeKey(t.from, "person"))) edges.push({ from: t.from, to: "person", ask: true, key: routeKey(t.from, "person") });
    });
    const idx = (n) => cols.indexOf(n);
    const NW = 212, GAP = 60;
    const nodes = {};
    let y = 0;
    cols.forEach((n, i) => {
      const w = n === "setup" ? 180 : n === "done" ? 88 : NW;
      const h = n === "setup" ? 52 : n === "done" ? 34 : 70;
      nodes[n] = { x: (NW - w) / 2, y, w, h, cy: y + h / 2 };
      y += h + (i < cols.length - 1 ? GAP : 0);
    });
    let bottom = y;
    const cx = NW / 2;
    const holder = run ? holderOf(run) : null;
    const pend = run && run.needs ? routeKey(run.needs.from, "person") : null;
    let minX = 0, maxX = NW, gapMaxX = NW;
    const drawn = [], lefts = [], rights = [], toPerson = [];
    const pairOf = (e) => edges.some((o) => o.from === e.to && o.to === e.from);
    edges.forEach((e) => {
      e.count = stats.counts[e.key] || 0;
      e.failLast = !!(stats.lastOn[e.key] && stats.lastOn[e.key].kind === "failed");
      e.lw = labelWidth(e);
      if (e.to === "person") return toPerson.push(e);
      const a = nodes[e.from], b = nodes[e.to];
      if (!a || !b) return;
      const ia = idx(e.from), ib = idx(e.to);
      if (Math.abs(ia - ib) === 1) {
        const fwd = ib > ia, pair = pairOf(e);
        const x = cx + (pair ? (fwd ? -14 : 14) : 0);
        const y1 = fwd ? a.y + a.h : a.y, y2 = fwd ? b.y - 2 : b.y + b.h + 2;
        e.d = `M${x} ${y1} L${x} ${y2}`;
        e.ly = (y1 + y2) / 2;
        if (pair && fwd) { e.lx = x - 10 - e.lw / 2; minX = Math.min(minX, x - 10 - e.lw); }
        else { e.lx = x + 10 + e.lw / 2; gapMaxX = Math.max(gapMaxX, x + 10 + e.lw); }
        drawn.push(e);
      } else (ib < ia ? lefts : rights).push(e);
    });
    // A route that skips back a member curves out on the left; one that skips ahead, on the right.
    let lane = Math.min(0, minX) - 26;
    lefts.forEach((e) => {
      const a = nodes[e.from], b = nodes[e.to];
      const c = (lane - 0.125 * (a.x + b.x)) / 0.75;
      e.d = `M${a.x} ${a.cy} C${c} ${a.cy} ${c} ${b.cy} ${b.x - 2} ${b.cy}`;
      e.lx = lane; e.ly = (a.cy + b.cy) / 2;
      minX = Math.min(minX, lane - (e.lw ? e.lw / 2 + 4 : 0) - 6);
      drawn.push(e);
      lane -= 30;
    });
    let rlane = gapMaxX + 26, laneMaxX = NW;
    rights.forEach((e) => {
      const a = nodes[e.from], b = nodes[e.to];
      const xa = a.x + a.w, xb = b.x + b.w;
      const c = (rlane - 0.125 * (xa + xb)) / 0.75;
      e.d = `M${xa} ${a.cy} C${c} ${a.cy} ${c} ${b.cy} ${xb + 2} ${b.cy}`;
      e.lx = rlane; e.ly = (a.cy + b.cy) / 2;
      laneMaxX = Math.max(laneMaxX, rlane + (e.lw ? e.lw / 2 : 0) + 6);
      drawn.push(e);
      rlane += 30;
    });
    // Helpers and you sit in a column on the right, beside the member they belong to.
    const helpers = run && run.helpers ? run.helpers : [];
    const personLw = toPerson.reduce((w, e) => Math.max(w, e.lw), 0);
    const colX = Math.max(NW + 64, laneMaxX + 32, NW + personLw + 44);
    const side = {};
    helpers.forEach((h) => (side[h.startedBy] = side[h.startedBy] || []).push({ kind: "helper", h }));
    if (toPerson.length) { const f = toPerson[0].from; (side[f] = side[f] || []).push({ kind: "person" }); }
    Object.keys(side).forEach((m) => {
      const base = nodes[m];
      if (!base) return;
      const list = side[m], IH = 36, SP = 12;
      let yy = base.cy - (list.length * IH + (list.length - 1) * SP) / 2;
      list.forEach((it) => {
        const w = it.kind === "person" ? 92 : 148;
        nodes[it.kind === "person" ? "person" : "helper:" + it.h.id] = { x: colX, y: yy, w, h: IH, cy: yy + IH / 2 };
        maxX = Math.max(maxX, colX + w);
        yy += IH + SP;
        bottom = Math.max(bottom, yy);
      });
    });
    const curve = (x1, y1, x2, y2) => (Math.abs(y1 - y2) < 1 ? `M${x1} ${y1} L${x2} ${y2}` : `M${x1} ${y1} C${x1 + 32} ${y1} ${x2 - 32} ${y2} ${x2} ${y2}`);
    toPerson.forEach((e) => {
      const a = nodes[e.from], b = nodes.person;
      if (!a || !b) return;
      e.d = curve(a.x + a.w, a.cy, b.x - 2, b.cy);
      e.lx = (a.x + a.w + b.x) / 2; e.ly = Math.min(a.cy, b.cy) - 15;
      drawn.push(e);
    });
    maxX = Math.max(maxX, gapMaxX, laneMaxX);

    let paths = "", labels = "";
    drawn.forEach((e) => {
      const cls = ["e"];
      if (pend === e.key) cls.push("ask");
      else if (e.to === "person" && !e.count) cls.push("idle-person");
      else if (stats.last === e.key) cls.push("last");
      else if (e.count) cls.push("taken");
      const marker = cls.includes("ask") ? "ah-ask" : cls.includes("last") ? "ah-last" : cls.includes("taken") ? "ah-taken" : "ah";
      paths += `<path class="${cls.join(" ")}" data-key="${esc(e.key)}" d="${e.d}" marker-end="url(#${marker})"/><path class="hit" data-route="${esc(e.key)}" d="${e.d}"/>`;
      const inner = (e.run ? `<span class="cmd">${esc(e.run)}</span>` : e.approval ? `<span class="appr">approval</span>` : "")
        + (e.failLast ? `<span class="fail" title="The last attempt failed">${I.failed()}</span>` : "")
        + (e.count ? `<span class="cnt" title="Taken ${e.count} ${e.count === 1 ? "time" : "times"}">${e.count}</span>` : "");
      if (inner) labels += `<button class="elabel${e.run || e.approval ? "" : " bare"}" data-route="${esc(e.key)}" style="left:${e.lx}px;top:${e.ly}px" aria-label="Route ${esc(e.from)} to ${esc(e.to)}">${inner}</button>`;
    });
    helpers.forEach((h) => {
      const a = nodes[h.startedBy], b = nodes["helper:" + h.id];
      if (a && b) paths += `<path class="e helper" d="${curve(a.x + a.w, a.cy, b.x, b.cy)}"/>`;
    });

    let html = "";
    const box = (p) => `left:${p.x}px;top:${p.y}px;width:${p.w}px;height:${p.h}px`;
    order.forEach((n) => {
      const p = nodes[n];
      const def = team.members[n];
      let cls = "node", sub;
      if (run) {
        const st = memberState(run, n);
        sub = `${I[memberIconKey(st)]()}<span>${esc(memberLine(run, n))}</span>`;
        if (st === "not started") cls += " notstarted";
        if (st === "working") cls += " working";
        if (st === "asking") cls += " asking";
        if (st === "joined") cls += " joined";
        if (n === holder) cls += " lit";
      } else {
        const a = agentBy(def.agent);
        sub = `<span>${esc(def.builtin ? "built in, readies the worktree" : a ? `${a.model}, ${a.effort} effort` : "no agent file, a plain session")}</span>`;
      }
      if (n === "setup") cls += " setup";
      html += `<button class="${cls}" data-member="${esc(n)}" data-name="${esc(n)}" style="${box(p)}"><span class="nt">${av(n, ctx, n === "setup" ? 20 : 24)}<span class="nn">${esc(n)}</span></span><span class="ns">${sub}</span></button>`;
    });
    const doneLit = run && run.status === "done";
    html += `<button class="node end${doneLit ? " done-lit" : ""}" data-end="done" data-name="done" style="${box(nodes.done)}"><span class="nt">${doneLit ? I.done() : ""}done</span></button>`;
    if (nodes.person) html += `<button class="node end person${pend ? " asking" : ""}" data-end="person" data-name="person" style="${box(nodes.person)}"><span class="nt">${av("person", ctx, 20)}you</span></button>`;
    helpers.forEach((h) => {
      const p = nodes["helper:" + h.id];
      if (!p) return;
      const joined = run && state.joined[run.id] === h.name;
      html += `<button class="node helper${joined ? " joined" : ""}" data-helper="${esc(h.id)}" data-name="${esc(h.name)}" style="${box(p)}">${av(h.name, ctx, 20)}<span class="nt">${esc(h.name)}</span><span class="k">${joined ? "joined" : "helper"}</span></button>`;
    });

    const PAD = 28;
    const W = Math.ceil(maxX - minX + PAD * 2), H = Math.ceil(bottom + PAD * 2);
    const marker = (id, color) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1.5L9 5 1 8.5z" style="fill:${color}"/></marker>`;
    return `<div class="graph" style="width:${W}px;height:${H}px"><svg class="edges" width="${W}" height="${H}" viewBox="${minX - PAD} ${-PAD} ${W} ${H}"><defs>${marker("ah", "var(--edge)")}${marker("ah-taken", "var(--icon-muted)")}${marker("ah-last", "var(--text)")}${marker("ah-ask", "var(--needs)")}</defs>${paths}</svg><div class="origin" style="left:${PAD - minX}px;top:${PAD}px">${html}${labels}</div></div>`;
  }

  // ---------- sidebar ----------
  function sideRuns() {
    const needs = S.runs.filter((r) => r.status === "waiting");
    const cur = state.route && state.route.page === "run" ? state.route.id : null;
    const p = state.route ? state.route.page : "home";
    const ageOf = (r) => (r.status === "waiting" ? r.needs.at : r.status === "running" ? r.started : r.ended || r.started);
    const rank = (r) => (r.status === "waiting" ? 0 : r.status === "running" ? 1 : 2);
    const item = (r) => `<a class="nav-item${cur === r.id ? " on" : ""}" href="#run/${r.id}" title="${esc(r.title)}">${runIcon(r.status)}<span class="t">${esc(r.title)}</span><span class="age">${shortAge(ageOf(r))}</span></a>`;
    let groups;
    if (state.groupBy === "project") {
      groups = S.projects.map((proj) => {
        const list = S.runs.filter((r) => r.project === proj).sort((a, b) => rank(a) - rank(b) || ageOf(a) - ageOf(b));
        if (!list.length) return "";
        const waiting = list.filter((r) => r.status === "waiting");
        const folded = !!state.folded[proj];
        // A folded project still shows the runs that need you.
        const shown = folded ? waiting : list;
        return `<div class="group"><button class="group-h proj" data-fold="${esc(proj)}" aria-expanded="${!folded}"><span class="chev${folded ? " shut" : ""}">${I.chev()}</span><span class="pn">${esc(proj)}</span>${waiting.length ? `<span class="pdot" title="${waiting.length} ${waiting.length === 1 ? "run needs" : "runs need"} you"></span>` : ""}<span class="n">${list.length}</span></button>${shown.map(item).join("")}</div>`;
      }).join("");
    } else {
      const running = S.runs.filter((r) => r.status === "running");
      const finished = S.runs.filter((r) => rank(r) === 2).sort((a, b) => ageOf(a) - ageOf(b));
      const grp = (label, list, cls) => (list.length ? `<div class="group"><div class="group-h ${cls}">${label} <span class="n">${list.length}</span></div>${list.map(item).join("")}</div>` : "");
      groups = grp("Needs you", needs, "needs") + grp("Running", running, "") + grp("Finished", finished, "");
    }
    return `<a class="nav-item${p === "home" ? " on" : ""}" href="#home">${I.home()}<span>Home</span>${needs.length ? `<span class="count" style="color:var(--needs-text)">${needs.length}</span>` : ""}</a>
      <a class="nav-item${p === "start" ? " on" : ""}" href="#start">${I.plus()}<span>Start a run</span></a>
      <div class="runs-h"><span>Runs by</span><div class="mini-seg" role="tablist"><button data-group="project" class="${state.groupBy === "project" ? "on" : ""}">project</button><button data-group="status" class="${state.groupBy === "status" ? "on" : ""}">status</button></div></div>
      ${groups}`;
  }
  function sideBuild() {
    const r = state.route || {};
    const on = (page, id) => (r.page === page && r.id === id ? " on" : "");
    const head = (href, label, n) => `<a class="group-h" href="${href}">${label} <span class="n">${n}</span></a>`;
    return `<div class="group" style="margin-top:4px">${head("#workflows", "Workflows", S.workflows.length)}
        ${S.workflows.map((w) => `<a class="nav-item${on("workflow", w.name)}" href="#workflow/${w.name}">${I.flow()}<span class="t">${esc(w.name)}</span>${w.check !== "ok" ? `<span class="age" title="sous check has a warning">1 warning</span>` : ""}</a>`).join("")}</div>
      <div class="group">${head("#agents", "Agents", S.agents.length)}
        ${S.agents.map((a) => `<a class="nav-item${on("agent", a.name)}" href="#agent/${a.name}">${av(a.name, {}, 18)}<span class="t">${esc(a.name)}</span><span class="age">${esc(a.model.replace("-codex", ""))}</span></a>`).join("")}
        <span class="nav-item disabled" title="Creating agents from the page comes later">${I.plus()}<span>New agent</span><span class="age">later</span></span></div>
      <div class="group">${head("#skills", "Skills", S.skills.length)}
        ${S.skills.map((s) => `<a class="nav-item${on("skill", s.name)}" href="#skill/${s.name}">${I.skill()}<span class="t">${esc(s.name)}</span></a>`).join("")}</div>
      <div class="group">${head("#mcp", "MCP servers", S.mcp.length)}
        ${S.mcp.map((m) => `<a class="nav-item${on("mcp", m.name)}" href="#mcp/${m.name}">${I.plug()}<span class="t">${esc(m.name)}</span></a>`).join("")}</div>`;
  }
  function renderSide() {
    const el = document.getElementById("side");
    const keep = el.querySelector(".side-scroll");
    const top = keep ? keep.scrollTop : 0;
    el.innerHTML = `<div class="side-top"><a class="brand" href="#home"><span class="logo">s</span>sous</a></div>
      <div class="seg" role="tablist"><button data-mode="run" class="${state.mode === "run" ? "on" : ""}" role="tab">Run</button><button data-mode="build" class="${state.mode === "build" ? "on" : ""}" role="tab">Build</button></div>
      <div class="side-scroll">${state.mode === "run" ? sideRuns() : sideBuild()}</div>`;
    el.querySelector(".side-scroll").scrollTop = top;
    const needs = S.runs.filter((r) => r.status === "waiting").length;
    document.getElementById("topbar").innerHTML = `<button class="icon-btn" data-act="drawer" aria-label="Open the sidebar">${I.menu()}</button><span class="where">${esc(whereLabel())}</span>${needs ? `<a class="needs-n" href="#home" title="${needs} runs need you">${I.waiting()}${needs}</a>` : ""}`;
  }
  function whereLabel() {
    const r = state.route || {};
    if (r.page === "run") { const run = runById(r.id); return run ? run.title : "Run"; }
    return { home: "Home", start: "Start a run", workflows: "Workflows", agents: "Agents", skills: "Skills", mcp: "MCP servers" }[r.page] || r.id || "sous";
  }

  // ---------- the thread ----------
  function whoAttr(n, run) {
    const h = run && run.helpers && run.helpers.find((x) => x.name === n);
    if (h) return `data-helper="${esc(h.id)}"`;
    if (n === "person" || n === "done" || n === "everyone") return "";
    return `data-member="${esc(n)}"`;
  }
  const whoName = (n) => (n === "person" ? "you" : n);
  function who(n, run) {
    const attr = whoAttr(n, run);
    return attr ? `<button class="who" ${attr}>${esc(whoName(n))}</button>` : `<span class="who">${esc(whoName(n))}</span>`;
  }
  function avStack(run) {
    return `<span class="stack">${members(run).slice(0, 3).map((m) => av(m, { run }, 16)).join("")}</span>`;
  }
  function toChips(list, run) {
    if (list.includes("everyone")) return `<span class="tochip">${avStack(run)}everyone</span>`;
    return list.map((n) => `<span class="tochip">${av(n, { run }, 16)}${esc(whoName(n))}</span>`).join("");
  }
  let outId = 0;
  function gateLine(cmd) {
    const id = "out" + ++outId;
    const ok = cmd.passed;
    return `<div class="gate-w"><button class="gate" aria-expanded="false" data-out="${id}"><span class="${ok ? "ok" : "bad"}">${ok ? I.check() : I.failed()}</span><span class="cmd">${esc(cmd.run)}</span><span>${ok ? `passed in ${esc(cmd.took)}` : "failed"}</span><span class="chev">${I.chevR()}</span></button><pre class="out" id="${id}" hidden>${esc(cmd.output)}</pre></div>`;
  }
  // A member's message: its avatar and name on the left, who it went to as chips.
  function msgFrom(t, run, o) {
    o = o || {};
    return `<div class="msg${o.cls ? " " + o.cls : ""}" data-route="${esc(o.route || routeKey(t.from, t.to))}">
      <button class="av-b" ${whoAttr(t.from, run)} aria-label="${esc(t.from)}">${av(t.from, { run }, 28)}</button>
      <div class="mc"><div class="mh">${who(t.from, run)}<span class="to-l">to</span>${toChips(t.toList || [t.to], run)}${o.tag ? `<span class="tag">${o.tag}</span>` : ""}<span class="when" title="${t.at} minutes ago">${ago(t.at)}</span></div>${o.body}</div></div>`;
  }
  // Your own message: on the right, in a bubble.
  function msgMine(t, run, tag, body) {
    const list = t.toList || [t.to];
    return `<div class="msg me" data-nodes="${esc((list.includes("everyone") ? members(run) : list).join(","))}"><div class="mh"><span class="to-l">You to</span>${toChips(list, run)}${tag ? `<span class="tag">${tag}</span>` : ""}<span class="when" title="${t.at} minutes ago">${ago(t.at)}</span></div><div class="bubble">${body}</div></div>`;
  }
  function line(icon, text, at, attrs, cls) {
    return `<div class="line${cls ? " " + cls : ""}" ${attrs || ""}><span class="lic">${icon}</span><div class="lt">${text}</div>${at != null ? `<span class="when" title="${at} minutes ago">${ago(at)}</span>` : ""}</div>`;
  }
  function threadItem(t, run) {
    const team = teamOf(run);
    const isHelper = run.helpers && run.helpers.some((h) => h.name === t.from);
    switch (t.kind) {
      case "brief": {
        let body = esc(t.text);
        if (run.brief && run.brief.length > t.text.length + 20) {
          const id = "out" + ++outId;
          body += `<div class="gate-w"><button class="gate light" aria-expanded="false" data-out="${id}"><span>The full brief</span><span class="chev">${I.chevR()}</span></button><div class="out prose" id="${id}" hidden>${esc(run.brief)}</div></div>`;
        }
        return msgMine(t, run, "brief", body);
      }
      case "note":
        return line(av("setup", { run }, 18), `${who("setup", run)} ${esc(t.text.replace(/^setup /, ""))}`, t.at, `data-route="${esc(routeKey("setup", team ? team.start : ""))}"`);
      case "helper":
        return line(av(t.from, { run }, 18), `${who(t.from, run)} started a helper, ${who(t.to, run)}, to find where invoices are listed and filtered.`, t.at, `data-nodes="${esc(t.from + "," + t.to)}"`);
      case "failed":
        return line(I.failed(), `<div>${who(t.from, run)} to ${who(t.to, run)} did not go through, so the work stayed with ${esc(t.from)}.</div>${gateLine({ run: t.run, passed: false, output: t.output })}`, t.at, `data-route="${esc(routeKey(t.from, t.to))}"`, "failed");
      case "question": {
        const pending = run.needs && run.needs.kind === "question" && run.needs.from === t.from;
        return msgFrom(t, run, { cls: pending ? "asks" : "", tag: pending ? `<span class="needs-t">asks you</span>` : "question", body: `<div class="mt">${esc(t.text)}</div>` });
      }
      case "approval": {
        const pending = run.needs && run.needs.kind === "approval" && run.needs.from === t.from;
        return msgFrom(t, run, { cls: pending ? "asks" : "", tag: pending ? `<span class="needs-t">waits for your approval</span>` : "approval", body: pending ? `<div class="draft">${esc(run.needs.text)}</div>` : `<div class="mt">${esc(t.text)}</div>` });
      }
      case "answer":
        return msgMine(t, run, "answer", esc(t.text));
      case "approved":
        return line(I.check(), `You approved the draft of ${who(t.to, run)}.${t.text ? " " + esc(t.text) : ""}`, t.at, `data-nodes="${esc(t.to)}"`);
      case "result":
        return msgFrom(t, run, { cls: "result", tag: "result", body: `${t.command ? gateLine(t.command) : ""}<div class="rbox">${esc(t.text)}</div>` });
      default:
        if (t.from === "person") return msgMine(t, run, "", esc(t.text));
        return msgFrom(t, run, { tag: isHelper ? "helper" : "", body: `<div class="mt">${esc(t.text)}</div>${t.command ? gateLine(t.command) : ""}` });
    }
  }
  function selMatches(t, run) {
    const sel = state.sel;
    if (!sel) return true;
    const team = teamOf(run);
    let from = t.from, to = t.to;
    if (t.kind === "note") { from = "setup"; to = team ? team.start : null; }
    const list = t.toList || [to];
    if (sel.kind === "member") return from === sel.id || list.includes(sel.id) || (list.includes("everyone") && sel.id !== "setup");
    const [a, b] = sel.id.split(">");
    if (a === "person") return from === "person" && list.includes(b);
    return from === a && to === b;
  }
  function filterBar(run) {
    const sel = state.sel;
    if (!sel) return "";
    const team = teamOf(run);
    const chip = (n) => `<span class="tochip">${av(n, { run }, 16)}${esc(whoName(n))}</span>`;
    let what, sub = "";
    if (sel.kind === "member") what = `<span>Only what ${chip(sel.id)} sent or got</span>`;
    else {
      const [a, b] = sel.id.split(">");
      what = `<span>Only</span>${chip(a)}<span class="arr">${I.arrow()}</span>${chip(b)}`;
      const r = team && team.routes.find((x) => x.from === a && x.to === b);
      const st = team ? routeStats(run, team) : null;
      const n = st ? st.counts[sel.id] || 0 : 0, f = st ? st.fails[sel.id] || 0 : 0;
      const taken = n === 0 ? "Not taken yet" : n === 1 ? "Taken once" : `Taken ${n} times`;
      const rule = r && r.run ? `<span class="mono">${esc(r.run)}</span> must pass first.` : r && r.approval ? "You approve each handoff." : b === "person" ? "A question for you." : "No command on this route.";
      sub = `${rule} ${taken}${f ? `, and ${f} ${f === 1 ? "attempt" : "attempts"} failed` : ""}.`;
    }
    return `<div class="filter"><div class="fl">${what}<button class="link" data-act="clear-sel">Show all</button></div>${sub ? `<div class="fs">${sub}</div>` : ""}</div>`;
  }
  function lastSpoken(run) {
    const list = (run.thread || []).filter((t) => ["message", "question", "approval", "answer", "result", "brief"].includes(t.kind));
    return list[list.length - 1] || null;
  }
  function endLine(run) {
    if (run.status === "done") return line(I.done(), `The run is done. The last message is its result.`, run.ended, "", "end");
    if (run.status === "failed") return line(I.failed(), `The run failed. ${esc(run.reason)}`, run.ended, "", "end");
    if (run.status === "stopped") return line(I.stopped(), `${esc(run.reason)} Resume starts it again from where it stopped.`, run.ended, "", "end");
    return "";
  }
  function liveLine(run) {
    const h = holderOf(run);
    if (!h || memberState(run, h) !== "working") return "";
    return `<div class="line live" data-nodes="${esc(h)}"><span class="lic">${av(h, { run }, 18)}</span><div class="lt">${who(h, run)} is ${esc(memberOf(run, h).now || "working")}</div><span class="typing"><i></i><i></i><i></i></span></div>`;
  }
  function joinedBar(run) {
    const m = state.joined[run.id];
    if (!m) return "";
    return `<div class="joined-bar">${I.joined()}<span>You are in the session of <b>${esc(m)}</b> in ${esc(state.openWith)}. The run waits for you to leave.</span><button class="btn sm" data-act="leave">I left</button></div>`;
  }

  // ---------- the box ----------
  function recipients(run) {
    if (!state.rcpt[run.id]) {
      const h = holderOf(run);
      state.rcpt[run.id] = [(run.needs && run.needs.from) || (h && h !== "setup" ? h : null) || members(run)[0]];
    }
    return state.rcpt[run.id];
  }
  function rchip(n, run, removable) {
    return `<span class="rchip">${n === "everyone" ? avStack(run) : av(n, { run }, 18)}<span>${esc(n)}</span>${removable ? `<button class="x" data-unto="${esc(n)}" aria-label="Remove ${esc(n)}">${I.x()}</button>` : ""}</span>`;
  }
  function toRow(run) {
    const rc = recipients(run);
    const n = run.needs;
    return `<span class="lbl">To</span>${rc.map((x) => rchip(x, run, !run.single)).join("")}${run.single ? "" : `<button class="add-to" data-act="mention" aria-label="Add a member" title="Add a member">@</button>`}${n ? `<button class="link r" data-act="reply-back">Back to ${n.kind === "approval" ? "the approval" : "your answer"}</button>` : ""}`;
  }
  function placeholderFor(run) {
    const rc = recipients(run);
    return rc.length ? `Write to ${rc.includes("everyone") ? "everyone" : rc.join(" and ")}` : "Type @ to pick who gets it";
  }
  function composer(run) {
    if (ENDED.includes(run.status)) return `<div class="composer-done">${run.status === "done" ? "The run is done, so the box is closed." : "Resume the run to write to its members."}</div>`;
    const n = run.needs;
    const mode = n && state.reply[run.id] !== "message" ? n.kind : "message";
    if (mode === "question") {
      return `<div class="composer answer" id="composer"><div class="to-row">${I.waiting()}<span class="lbl">Answer</span>${rchip(n.from, run)}<button class="link r" data-act="reply-other">Write to someone else</button></div>
        <div class="cbox"><textarea id="msg" rows="3" placeholder="Your answer to ${esc(n.from)}" aria-label="Your answer"></textarea></div>
        <div class="c-foot"><span class="hint">The run goes on as soon as you answer.</span><button class="btn ink sm" data-act="answer">Send answer</button></div></div>`;
    }
    if (mode === "approval") {
      const team = teamOf(run);
      const next = team && team.routes.find((r) => r.from === n.from && r.to === "done" && r.run);
      return `<div class="composer answer" id="composer"><div class="to-row">${I.waiting()}${rchip(n.from, run)}<span class="lbl">waits for your approval</span><button class="link r" data-act="reply-other">Write to someone else</button></div>
        <div class="cbox"><textarea id="msg" rows="2" placeholder="What should change? Needed to send it back." aria-label="Note for ${esc(n.from)}"></textarea></div>
        <div class="c-foot"><span class="hint">${next ? `Approve runs <span class="mono">${esc(next.run)}</span> next.` : ""}</span><button class="btn sm" data-act="sendback">Send back</button><button class="btn ink sm" data-act="approve">Approve</button></div></div>`;
    }
    return `<div class="composer" id="composer"><div class="to-row" id="to-row">${toRow(run)}</div>
      <div class="cbox"><textarea id="msg" rows="2" placeholder="${esc(placeholderFor(run))}" aria-label="Message"></textarea></div>
      <div class="c-foot"><span class="hint">${run.single ? "&#8984;Enter sends." : "Type @ to add a member, or @everyone."}</span><button class="btn ink sm" data-act="send">Send</button></div>
      <div class="menu mention" id="mention" hidden role="listbox"></div></div>`;
  }
  function mentionItems(run, q) {
    const rc = recipients(run);
    const list = [{ name: "everyone", line: `all ${members(run).length} members` }, ...members(run).map((m) => ({ name: m, line: memberLine(run, m) }))];
    return list.filter((it) => it.name.startsWith(q.toLowerCase()) && !rc.includes(it.name));
  }
  function openMention(run, q, fromButton) {
    const el = document.getElementById("mention");
    if (!el) return;
    const items = mentionItems(run, q);
    if (!items.length) return closeMention();
    const idx = state.mention && state.mention.q === q ? Math.min(state.mention.idx, items.length - 1) : 0;
    state.mention = { q, idx, items, fromButton };
    el.innerHTML = `<div class="mh">Send to</div>${items.map((it, i) => `<button role="option" class="${i === idx ? "on" : ""}" data-mention="${esc(it.name)}">${it.name === "everyone" ? avStack(run) : av(it.name, { run }, 20)}<span class="mn">@${esc(it.name)}</span><span class="r">${esc(it.line)}</span></button>`).join("")}<div class="mfoot">Each one you add gets the message.</div>`;
    el.hidden = false;
  }
  function closeMention() {
    state.mention = null;
    const el = document.getElementById("mention");
    if (el) el.hidden = true;
  }
  function pickMention(run, name) {
    const ta = document.getElementById("msg");
    if (state.mention && !state.mention.fromButton && ta) {
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos).replace(/@[\w-]*$/, "");
      ta.value = before + ta.value.slice(pos);
      ta.selectionStart = ta.selectionEnd = before.length;
    }
    let rc = recipients(run).slice();
    if (name === "everyone") rc = ["everyone"];
    else { rc = rc.filter((x) => x !== "everyone"); if (!rc.includes(name)) rc.push(name); }
    state.rcpt[run.id] = rc;
    closeMention();
    refreshToRow(run);
    if (ta) ta.focus();
  }
  function refreshToRow(run) {
    const row = document.getElementById("to-row");
    if (row) row.innerHTML = toRow(run);
    const ta = document.getElementById("msg");
    if (ta) ta.placeholder = placeholderFor(run);
  }

  // ---------- the pane ----------
  function paneHtml(run) {
    const all = run.thread || [];
    const shown = all.filter((t) => selMatches(t, run));
    const items = shown.map((t) => threadItem(t, run)).join("");
    const empty = state.sel && !shown.length ? `<p class="muted empty">Nothing on this ${state.sel.kind === "route" ? "route" : "member"} yet.</p>` : "";
    const last = lastSpoken(run);
    const speakers = [];
    all.slice().reverse().forEach((t) => { if (t.from && t.from !== "person" && !speakers.includes(t.from) && speakers.length < 3) speakers.push(t.from); });
    return `<aside class="pane" id="pane" aria-label="Thread">
        <div class="pane-head"><h2>Thread</h2><span class="n">${all.length}</span><button class="icon-btn" data-act="pane" aria-label="Fold the thread" title="Fold the thread">${I.panel()}</button></div>
        ${joinedBar(run)}${filterBar(run)}
        <div class="msgs" id="msgs">${items}${empty}${state.sel ? "" : endLine(run) + liveLine(run)}</div>
        ${composer(run)}
      </aside>
      <aside class="rail" aria-label="Thread, folded"><button class="icon-btn" data-act="pane" aria-label="Open the thread" title="Open the thread">${I.panel()}</button>
        <button class="rail-n" data-act="pane" title="${all.length} messages">${I.chat()}<span>${all.length}</span></button>
        ${run.needs ? `<button class="rail-needs" data-act="pane" title="${esc(run.needs.from)} waits for you">${I.waiting()}</button>` : ""}
        <div class="rail-avs">${speakers.map((s) => `<button ${whoAttr(s, run)} title="${esc(s)}">${av(s, { run }, 24)}</button>`).join("")}</div>
        ${last ? "" : ""}</aside>`;
  }
  function renderPane(run, opts) {
    const slot = document.getElementById("pane-slot");
    if (!slot) return;
    const ta = document.getElementById("msg");
    const v = ta ? ta.value : "";
    slot.innerHTML = paneHtml(run);
    const nta = document.getElementById("msg");
    if (nta && v && !(opts && opts.clear)) nta.value = v;
    scrollMsgs();
  }
  function scrollMsgs() {
    const m = document.getElementById("msgs");
    if (m) m.scrollTop = m.scrollHeight;
  }
  function peek(run) {
    const n = run.needs;
    if (n) {
      return `<button class="peek needs" data-act="open-thread">${av(n.from, { run }, 28)}<span class="pk"><span class="ph1"><b>${esc(n.from)}</b> ${n.kind === "approval" ? "waits for your approval" : "asks you"}<span class="when">${ago(n.at)}</span></span><span class="pt">${esc(firstLine(n.text))}</span></span><span class="go">${n.kind === "approval" ? "Review" : "Answer"}</span></button>`;
    }
    const t = lastSpoken(run);
    if (!t) return "";
    const to = (t.toList || [t.to]).map(whoName).join(", ");
    return `<button class="peek" data-act="open-thread">${av(t.from, { run }, 28)}<span class="pk"><span class="ph1"><b>${esc(whoName(t.from))}</b> to ${esc(to)}<span class="when">${ago(t.at)}</span></span><span class="pt">${esc(firstLine(t.text))}</span></span><span class="go">Open the thread</span></button>`;
  }

  // ---------- pages ----------
  function tabs(run, labels) {
    return `<div class="tabs" role="tablist"><button data-tab="team" class="${state.tab === "team" ? "on" : ""}" role="tab">${labels[0]}</button><button data-tab="thread" class="${state.tab === "thread" ? "on" : ""}" role="tab">${labels[1]}${run ? ` <span class="n">${run.thread.length}</span>${run.needs ? `<span class="tdot"></span>` : ""}` : ""}</button></div>`;
  }
  function runHead(run) {
    const wf = run.workflow ? `<span class="opt">Workflow <a href="#workflow/${run.workflow}"><b>${esc(run.workflow)}</b></a></span>` : run.single ? `<span class="opt"><b>One session</b></span>` : `<span class="opt">Team <b>${esc(Object.keys(teamOf(run).members).join(", "))}</b></span>`;
    const actions = ["running", "waiting"].includes(run.status)
      ? `<button class="btn sm" data-act="stop">${I.stopped()}Stop</button>`
      : run.status === "done" ? `<button class="btn sm">Discard</button>` : `<button class="btn ink sm">Resume</button><button class="btn sm">Discard</button>`;
    const joinedNote = state.joined[run.id] ? `<span>${I.joined()}<b>Waits for you to leave the session</b></span>` : "";
    return `<div class="run-top"><div class="head"><h1>${esc(run.title)}</h1><div class="actions">${actions}</div></div>
      <div class="meta"><span>${runIcon(run.status)}<b>${statusWord[run.status]}</b></span>${joinedNote}<span class="mono opt">${run.id}</span>
      ${run.branch ? `<span>Branch <b class="mono">${esc(run.branch)}</b><button class="icon-btn" style="width:22px;height:22px" title="Copy the branch name" data-copy="${esc(run.branch)}">${I.copy()}</button></span>` : `<span>Works in <b class="mono">${esc(run.folder)}</b></span>`}
      ${wf}<span class="opt">Project <b>${esc(run.project)}</b></span><span class="opt">Started <b>${ago(run.started)}</b></span></div>
      ${tabs(run, [run.single ? "Session" : "Team", "Thread"])}</div>`;
  }
  function canvas(inner, run, hint) {
    return `<div class="canvas-wrap" id="canvas-wrap"><div class="canvas" id="canvas">${inner}</div>${hint ? `<div class="canvas-hint">${hint}</div>` : ""}${run ? peek(run) : ""}</div>`;
  }
  function soloCard(run) {
    const m = run.members.agent;
    const st = memberState(run, "agent");
    return `<div class="solo"><div class="solo-top">${av("agent", { run }, 36)}<div><div class="solo-n">agent <span class="muted">a plain Claude Code session</span></div><div class="solo-now">${I[memberIconKey(st)]()}<span>${esc(memberLine(run, "agent"))}</span></div></div></div>
      <div class="lbl" style="margin-top:14px">Last text</div><div class="quote">${esc(m.last || "Nothing yet.")}</div>
      ${ENDED.includes(run.status) ? "" : `<div class="pop-actions">${joinActions(run, "agent")}</div>`}</div>`;
  }
  function pageRun(run) {
    if (!run) return `<div class="scroll"><div class="page"><h1>No such run</h1></div></div>`;
    const stage = run.single ? soloCard(run) : graph(teamOf(run), run);
    const hint = run.single ? "" : "Click a member or an arrow to read only its messages.";
    return `<div class="runview${state.pane ? "" : " pane-closed"} tab-${state.tab}" id="runview">
      <section class="stage">${runHead(run)}${canvas(stage, run, hint)}</section>
      <div class="pane-slot" id="pane-slot">${paneHtml(run)}</div></div>`;
  }

  function needsCard(run) {
    const n = run.needs;
    const head = `<h3><a href="#run/${run.id}">${esc(run.title)}</a><span class="muted">${esc(run.project)}</span></h3><div class="ihead">${av(n.from, { run }, 22)}${who(n.from, run)}<span>${n.kind === "approval" ? "asks for your approval" : "asks you"}</span><span class="when">${ago(n.at)}</span></div>`;
    if (n.kind === "question") {
      return `<div class="needs-card" data-run="${run.id}">${head}<div class="q">${esc(n.text)}</div>
        <textarea placeholder="Your answer goes to ${esc(n.from)}" aria-label="Your answer"></textarea>
        <div class="row"><button class="btn ink" data-act="answer-card" data-run="${run.id}">Send answer</button><span class="or">The run goes on as soon as you answer.</span></div></div>`;
    }
    return `<div class="needs-card" data-run="${run.id}">${head}<div class="draft">${esc(n.text)}</div>
      <textarea placeholder="What should change? Needed to send it back." aria-label="Note for ${esc(n.from)}"></textarea>
      <div class="row"><button class="btn ink" data-act="approve-card" data-run="${run.id}">Approve</button><button class="btn" data-act="sendback-card" data-run="${run.id}">Send back</button><span class="or">Approve runs <span class="mono">scripts/post-release.sh</span> next.</span></div></div>`;
  }
  function pageHome() {
    const needs = S.runs.filter((r) => r.status === "waiting");
    const running = S.runs.filter((r) => r.status === "running");
    const fin = S.runs.filter((r) => !["waiting", "running"].includes(r.status)).sort((a, b) => a.ended - b.ended);
    const runRow = (r) => {
      const h = r.single ? "agent" : holderOf(r);
      const s = h ? `<span class="s">${av(h, { run: r }, 16)}<span>${esc(h)} is ${esc(memberOf(r, h).now || memberLine(r, h))}</span></span>` : "";
      return `<a class="row" href="#run/${r.id}">${runIcon(r.status)}<span class="t">${esc(r.title)}</span><span class="r">${esc(r.project)}, started ${ago(r.started)}</span>${s}</a>`;
    };
    const finRow = (r) => `<a class="row" href="#run/${r.id}">${runIcon(r.status)}<span class="t">${esc(r.title)}</span><span class="r">${esc(r.project)}, ${esc(statusWord[r.status].toLowerCase())} ${ago(r.ended)}</span><span class="s"><span>${esc(r.result || r.reason || "")}</span></span></a>`;
    return `<div class="scroll"><div class="page narrow"><div class="head"><h1>Home</h1><div class="actions"><a class="btn" href="#start">${I.plus()}Start a run</a></div></div>
      <div class="sec"><h2 class="needs">Needs you <span class="n">${needs.length}</span></h2><div class="home-needs">${needs.map(needsCard).join("") || `<p class="muted">Nothing needs you.</p>`}</div></div>
      <div class="sec"><h2>Running <span class="n">${running.length}</span></h2><div class="rows">${running.map(runRow).join("")}</div></div>
      <div class="sec"><h2>Finished <span class="n">${fin.length}</span></h2><div class="rows">${fin.map(finRow).join("")}</div></div></div></div>`;
  }

  function pageStart() {
    const sz = state.startSize;
    const wf = wfBy(state.startWf);
    const proj = `<div class="field"><label for="proj">Project</label><select id="proj">${S.projects.map((p) => `<option${p === "billing-api" ? " selected" : ""}>${p}</option>`).join("")}</select><span class="hint">A run gets its own worktree on a branch <span class="mono">sous/&lt;run&gt;</span>, unless its workflow says it works here.</span></div>`;
    let body;
    if (sz === "prompt") {
      body = `<div class="field"><label for="p">Prompt</label><textarea id="p" placeholder="Fix the failing date test."></textarea></div>
        <div class="field"><label for="ag">Agent</label><select id="ag"><option>None, a plain Claude Code session</option>${S.agents.map((a) => `<option>${a.name}</option>`).join("")}</select></div>`;
    } else if (sz === "team") {
      const chip = (n) => `<span class="chip">${av(n, {}, 18)}${n}<button class="x" aria-label="Remove">${I.x()}</button></span>`;
      body = `<div class="field"><label>Agents, in order</label><div><div class="chips">${chip("implementer")}${chip("reviewer")}<button class="chip" style="color:var(--text-muted)">${I.plus()}Add an agent</button></div></div><span class="hint">Each one hands to the next, and the next may hand back. The last one hands to done.</span></div>
        <div class="field"><label for="p">Brief</label><textarea id="p" placeholder="What the team should do. The first agent gets it."></textarea></div>`;
    } else {
      body = `<div class="field"><label for="wf">Workflow</label><select id="wf" data-act="pick-wf">${S.workflows.map((w) => `<option${w.name === wf.name ? " selected" : ""}>${w.name}</option>`).join("")}</select><span class="hint">${esc(wf.description)}. <a href="#workflow/${wf.name}" style="text-decoration:underline">See its team</a></span></div>
        ${wf.inputs.map((i) => `<div class="field"><label for="in-${i.name}">${esc(i.name)} ${i.required ? `<span class="req">required</span>` : ""}</label><input id="in-${i.name}" value="${esc(i.default || "")}" placeholder="${esc(i.description)}"><span class="hint">${esc(i.description)}</span></div>`).join("")}`;
    }
    return `<div class="scroll"><div class="page narrow"><div class="head"><h1>Start a run</h1></div>
      <div class="sec" style="margin-top:20px"><div class="qbar" role="tablist">
        <button data-size="prompt" class="${sz === "prompt" ? "on" : ""}">One session</button><button data-size="team" class="${sz === "team" ? "on" : ""}">A team of agents</button><button data-size="workflow" class="${sz === "workflow" ? "on" : ""}">A workflow</button></div>
        <p class="size-desc">${{ prompt: "One agent session from a prompt. Its page shows the session and its thread, no graph.", team: "An ad hoc team from agent names, a chain. Its page shows the team graph.", workflow: "A saved workflow file: a team with routes, gate commands and inputs." }[sz]}</p></div>
      <div class="sec" style="margin-top:16px">${proj}${body}<div class="form-foot"><a class="btn ink" href="#run/r-3f9a">Start</a><span class="muted">Runs in the background. Its page opens.</span></div></div></div></div>`;
  }

  function wfSource(wf) {
    return (wf.source || "").replace(/\n$/, "").split("\n").map((l, i) => `<span class="ln">${i + 1}</span>${esc(l)}`).join("\n");
  }
  function pageWorkflow(wf) {
    if (!wf) return `<div class="scroll"><div class="page"><h1>No such workflow</h1></div></div>`;
    const ok = wf.check === "ok";
    const runs = wf.lastRuns.map(runById).filter(Boolean);
    const head = `<div class="run-top"><div class="head"><h1>${esc(wf.name)}</h1><div class="actions"><button class="btn sm" disabled title="Editing from the page comes later">Edit</button></div></div>
      <p class="sub">${esc(wf.description)}</p>
      <div class="meta"><span class="mono" style="color:var(--text)">${esc(wf.file)}</span><span class="opt">Project <b>${esc(wf.project || "any")}</b></span><span class="opt">Works <b>${wf.place === "worktree" ? "in a new worktree" : "in the project folder"}</b></span><span>${ok ? I.check() : I.failed()}<b>${ok ? "sous check passed" : "sous check has 1 warning"}</b></span></div>
      ${tabs(null, ["Team", "Details"])}</div>`;
    const details = `<div class="sec first" id="wf-start"><h2>Start</h2>
          ${wf.inputs.map((i) => `<div class="field stack"><label for="w-${i.name}">${esc(i.name)} ${i.required ? `<span class="req">required</span>` : ""}</label><input id="w-${i.name}" value="${esc(i.default || "")}" placeholder="${esc(i.description)}"></div>`).join("")}
          <div class="form-foot"><a class="btn ink sm" href="#run/r-3f9a">Start</a><span class="muted">in ${esc(wf.project || "the project you pick")}</span></div></div>
        <div class="sec"><h2>Brief</h2><div class="box pre">${esc(wf.brief).replace(/\{\{(\w+)\}\}/g, '<span class="ph">{{$1}}</span>')}</div></div>
        ${ok ? "" : `<div class="sec"><h2>sous check</h2><div class="check-line">${I.failed()}<span>${esc(wf.check.replace(/^warning: /, ""))}</span></div></div>`}
        <div class="sec"><h2>Last runs <span class="n">${runs.length}</span></h2><div class="rows">${runs.map((r) => `<a class="row" href="#run/${r.id}">${runIcon(r.status)}<span class="t">${esc(r.title)}</span><span class="r">${ago(r.ended || r.started)}</span></a>`).join("") || `<p class="muted">No runs yet.</p>`}</div></div>
        ${wf.source ? `<div class="sec"><h2>Source file</h2><div class="box"><pre class="code">${wfSource(wf)}</pre></div></div>` : ""}`;
    return `<div class="runview tab-${state.tab}" id="runview"><section class="stage">${head}${canvas(graph(wf.team, null), null, "Click a member to see its agent.")}</section>
      <div class="pane-slot"><aside class="pane details" aria-label="Workflow details"><div class="pane-head"><h2>Workflow</h2></div><div class="details-body">${details}</div></aside></div></div>`;
  }
  function avatarBlock(a) {
    const spec = a.avatar || pickAvatar(a.name);
    const lineTxt = a.runsOn === "Codex" ? `avatar = { shape = "${spec.shape}", color = "${spec.color}" }` : `avatar: { shape: ${spec.shape}, color: ${spec.color} }`;
    const L = a.name.charAt(0).toUpperCase();
    return `<div class="av-row">${avSvg(spec, L, 36)}<div><div>${esc(spec.shape)}, ${esc(spec.color)}${a.avatar ? "" : `<span class="muted">, picked from the name</span>`}</div><div class="mono muted">${esc(lineTxt)}</div></div></div>
      <div class="swatches" title="Picking it here comes with editing">${SHAPE_NAMES.map((s) => `<span class="sw${s === spec.shape ? " on" : ""}">${avSvg({ shape: s, color: spec.color }, L, 24)}</span>`).join("")}<span class="sep"></span>${PALETTE.map((c) => `<span class="sw${c === spec.color ? " on" : ""}">${avSvg({ shape: spec.shape, color: c }, "", 24)}</span>`).join("")}</div>
      <div class="hint">The avatar line of the agent file sets it. It shows on the graph, in the thread and in the box. Picking it here comes with editing.</div>`;
  }
  function pageAgent(a) {
    if (!a) return `<div class="scroll"><div class="page"><h1>No such agent</h1></div></div>`;
    const skills = Array.isArray(a.skills) ? `<div class="chips">${a.skills.map((s) => `<a class="chip" href="#skill/${s}">${I.skill()}${esc(s)}</a>`).join("")}</div>` : esc(a.skills);
    const mcp = a.mcp.length ? `<div class="chips">${a.mcp.map((m) => `<a class="chip" href="#mcp/${m}">${I.plug()}${esc(m)}</a>`).join("")}</div>` : `<span class="muted">none</span>`;
    return `<div class="scroll"><div class="page narrow"><div class="head"><span class="h-av">${av(a.name, {}, 36)}</span><h1>${esc(a.name)}</h1><div class="actions"><button class="btn" disabled title="Editing from the page comes later">Edit</button></div></div>
      <p class="sub">${esc(a.description)}</p>
      <div class="sec"><dl class="kv wide"><dt>Avatar</dt><dd>${avatarBlock(a)}</dd><dt>Runs on</dt><dd>${esc(a.runsOn)}</dd><dt>Model</dt><dd>${esc(a.model)}</dd><dt>Effort</dt><dd>${esc(a.effort)}</dd><dt>Tools</dt><dd>${a.tools === "all" ? "all" : `<span class="mono">${esc(a.tools)}</span>`}</dd><dt>Skills</dt><dd>${skills}</dd><dt>MCP servers</dt><dd>${mcp}</dd><dt>File</dt><dd class="mono">${esc(a.file)}</dd></dl></div>
      <div class="sec"><h2>Instructions</h2><div class="box pre">${esc(a.body)}</div></div>
      <div class="sec"><h2>Used by <span class="n">${a.usedBy.length}</span></h2><div class="rows">${a.usedBy.map((w) => `<a class="row plain" href="#workflow/${w}"><span class="t">${esc(w)}</span><span class="r">${esc(wfBy(w).description)}</span></a>`).join("") || `<p class="muted">No workflow uses it yet. A team of agent names can still start it.</p>`}</div></div></div></div>`;
  }
  function pageList(kind) {
    const conf = {
      workflows: { t: "Workflows", items: S.workflows, row: (w) => `<a class="row plain" href="#workflow/${w.name}"><span class="t">${esc(w.name)}</span><span class="r">${esc(w.project || "every project")}</span><span class="s">${esc(w.description)}</span></a>` },
      agents: { t: "Agents", items: S.agents, row: (a) => `<a class="row" href="#agent/${a.name}">${av(a.name, {}, 20)}<span class="t">${esc(a.name)}</span><span class="r">${esc(a.runsOn)}, ${esc(a.model)}</span><span class="s">${esc(a.description)}</span></a>`, action: `<button class="btn" disabled title="Creating agents from the page comes later">${I.plus()}New agent</button>` },
      skills: { t: "Skills", items: S.skills, row: (s) => `<a class="row plain" href="#skill/${s.name}"><span class="t">${esc(s.name)}</span><span class="r">${s.usedBy.length ? "used by " + esc(s.usedBy.join(", ")) : "no agent lists it"}</span><span class="s">${esc(s.description)}</span></a>` },
      mcp: { t: "MCP servers", items: S.mcp, row: (m) => `<a class="row plain" href="#mcp/${m.name}"><span class="t">${esc(m.name)}</span><span class="r">${m.tools} tools</span><span class="s"><span class="mono">${esc(m.where)}</span></span></a>` },
    }[kind];
    return `<div class="scroll"><div class="page narrow"><div class="head"><h1>${conf.t}</h1><div class="actions">${conf.action || ""}</div></div><div class="sec" style="margin-top:20px"><div class="rows">${conf.items.map(conf.row).join("")}</div></div></div></div>`;
  }
  const agentChip = (n) => `<a class="chip" href="#agent/${n}">${av(n, {}, 18)}${esc(n)}</a>`;
  function pageSkill(s) {
    if (!s) return `<div class="scroll"><div class="page"><h1>No such skill</h1></div></div>`;
    return `<div class="scroll"><div class="page narrow"><div class="head"><h1>${esc(s.name)}</h1></div><p class="sub">${esc(s.description)}</p>
      <div class="sec"><dl class="kv wide"><dt>File</dt><dd class="mono">${esc(s.file)}</dd><dt>Used by</dt><dd>${s.usedBy.length ? `<div class="chips">${s.usedBy.map(agentChip).join("")}</div>` : `<span class="muted">No agent lists it. Agents with every skill, such as Codex ones, still load it.</span>`}</dd></dl></div></div></div>`;
  }
  function pageMcp(m) {
    if (!m) return `<div class="scroll"><div class="page"><h1>No such server</h1></div></div>`;
    const env = m.env ? Object.entries(m.env).map(([k, v]) => `<div class="mono">${esc(k)}=${esc(v)}</div>`).join("") : `<span class="muted">none</span>`;
    return `<div class="scroll"><div class="page narrow"><div class="head"><h1>${esc(m.name)}</h1></div>
      <div class="sec"><dl class="kv wide"><dt>Kind</dt><dd>${esc(m.kind)}</dd><dt>Address</dt><dd class="mono">${esc(m.where)}</dd><dt>Scope</dt><dd>${esc(m.scope)}</dd><dt>Tools</dt><dd>${m.tools}</dd><dt>Secrets</dt><dd>${env}</dd><dt>Used by</dt><dd>${m.usedBy.length ? `<div class="chips">${m.usedBy.map(agentChip).join("")}</div>` : `<span class="muted">No agent lists it.</span>`}</dd></dl></div></div></div>`;
  }

  // ---------- cards ----------
  function joinActions(run, name) {
    const st = run.helpers && run.helpers.some((h) => h.name === name) ? "helper" : memberState(run, name);
    const can = st !== "not started";
    const cmd = S.joinCommand(run.id, name);
    if (state.joined[run.id] === name) return `<button class="btn" data-act="message" data-member="${esc(name)}">Message</button><button class="btn ink" data-act="leave">I left the session</button>`;
    return `${st === "helper" ? "" : `<button class="btn" data-act="message" data-member="${esc(name)}">Message</button>`}
      <div class="split"><button class="btn ink main-b" data-act="join" data-member="${esc(name)}" ${can ? "" : "disabled"}>${I.joined()}Join in ${esc(state.openWith)}</button><button class="btn ink arrow-b" data-act="join-menu" aria-haspopup="menu" aria-label="Open with" ${can ? "" : "disabled"}>${I.chev()}</button>
      <div class="menu" id="join-menu" hidden role="menu"><div class="mh">Open with</div>
        ${S.openWith.map((o) => `<button role="menuitem" data-open="${esc(o.name)}" data-member="${esc(name)}">${I.joined()}<span>${esc(o.name)}</span>${o.name === state.openWith ? `<span class="r">last used ${I.check()}</span>` : ""}</button>`).join("")}
        <hr><button role="menuitem" data-copy="${esc(cmd)}"><span style="display:inline-flex;color:var(--icon-muted)">${I.copy()}</span><span class="two"><span>Copy command</span><span class="mono muted">${esc(cmd)}</span></span></button></div></div>`;
  }
  function popMember(run, name, workflow) {
    if (workflow) {
      const def = workflow.team.members[name];
      const a = agentBy(def.agent);
      return `<div class="pop-head">${av(name, { team: workflow.team }, 28)}<h3>${esc(name)}</h3><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
        <div class="pop-sec">${esc(def.builtin ? "Built in. It readies the run's worktree: installs the packages and runs the tests once." : a ? a.description : "No agent file. It runs as a plain session.")}</div>
        <dl class="kv"><dt>Agent</dt><dd>${a ? `<a href="#agent/${a.name}">${esc(a.name)}</a>` : esc(def.builtin ? "built in" : def.agent)}</dd>${a ? `<dt>Model</dt><dd>${esc(a.model)}, ${esc(a.effort)} effort</dd>` : ""}${def.fresh ? `<dt>Session</dt><dd>a fresh one each turn</dd>` : ""}<dt>Hands to</dt><dd>${workflow.team.routes.filter((r) => r.from === name).map((r) => esc(r.to === "person" ? "you" : r.to)).join(", ")}</dd></dl>`;
    }
    const m = memberOf(run, name);
    const team = teamOf(run);
    const def = team ? team.members[name] : null;
    const a = def ? agentBy(def.agent) : null;
    const st = memberState(run, name);
    const helpers = (run.helpers || []).filter((h) => h.startedBy === name);
    const now = st === "joined" ? "You are in this session. The run waits for you to leave." : st === "working" || st === "asking" ? m.now || memberLine(run, name) : st === "not started" ? "Not started. It starts when a member hands to it." : st === "done" ? "Done, nothing to do now." : st === "stopped" ? "Stopped with the run." : "Idle. It handed the work on and waits for its next turn.";
    return `<div class="pop-head">${av(name, { run }, 28)}<h3>${esc(name)}</h3><span class="st">${I[memberIconKey(st)]()}${esc(memberLine(run, name))}</span><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
      <div class="pop-sec"><div class="lbl">Now</div><div class="now">${esc(now)}</div></div>
      <div class="pop-sec"><div class="lbl">Last text</div><div class="quote">${m.last ? esc(m.last) : `<span class="muted">Nothing yet.</span>`}</div></div>
      <dl class="kv">${def && def.builtin ? `<dt>Agent</dt><dd>built in</dd>` : `<dt>Agent</dt><dd>${a ? `<a href="#agent/${a.name}">${esc(a.name)}</a>` : esc(def ? def.agent : "none, a plain Claude Code session")}</dd><dt>Model</dt><dd>${esc(a ? `${a.model}, ${a.effort} effort` : "sonnet, medium effort")}</dd>`}${def && def.fresh ? `<dt>Session</dt><dd>a fresh one each turn</dd>` : ""}${helpers.length ? `<dt>Helpers</dt><dd>${helpers.map((h) => `<button class="who link-who" data-helper="${esc(h.id)}">${esc(h.name)}</button>`).join(", ")}</dd>` : ""}</dl>
      <button class="btn sm phone-only see-msgs" data-act="see-msgs">See its messages</button>
      ${ENDED.includes(run.status) ? "" : `<div class="pop-actions">${joinActions(run, name)}</div>`}`;
  }
  function popEnd(kind, run) {
    if (kind === "done") return `<div class="pop-head">${av("done", {}, 24)}<h3>done</h3><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div><div class="pop-sec">${run && run.result ? esc(run.result) : "A handoff to done ends the run. Its message is the result."}</div>`;
    const pend = run && run.needs;
    return `<div class="pop-head">${av("person", {}, 24)}<h3>you</h3><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
      <div class="pop-sec">${pend ? `${esc(pend.from)} ${pend.kind === "approval" ? "waits for your approval" : "asks you a question"}. The box under the thread takes your ${pend.kind === "approval" ? "decision" : "answer"}.` : "A member that hands to you waits for your answer in the thread."}</div>
      ${pend ? `<div class="pop-actions"><button class="btn ink" data-act="open-thread">${pend.kind === "approval" ? "Approve or send back" : "Answer"}</button></div>` : ""}`;
  }
  function popHelper(run, id) {
    const h = run.helpers.find((x) => x.id === id);
    return `<div class="pop-head">${av(h.name, { run }, 28)}<h3>${esc(h.name)}</h3><span class="st">helper of ${esc(h.startedBy)}</span><button class="icon-btn" data-act="close" aria-label="Close">${I.x()}</button></div>
      <div class="pop-sec"><div class="lbl">Now</div><div>Done. It sent its result to ${esc(h.startedBy)}.</div></div>
      <div class="pop-sec"><div class="lbl">Last text</div><div class="quote">${esc(h.result)}</div></div>
      <dl class="kv"><dt>Session</dt><dd class="mono">${esc(h.id)}</dd></dl>
      ${ENDED.includes(run.status) ? "" : `<div class="pop-actions">${joinActions(run, h.name)}</div>`}`;
  }

  const popEl = () => document.getElementById("pop");
  function openPop(kind, id, anchor, opts) {
    const r = state.route;
    const run = r.page === "run" ? runById(r.id) : null;
    const wf = r.page === "workflow" ? wfBy(r.id) : null;
    let html = "", small = false;
    if (kind === "member") html = popMember(run, id, wf);
    else if (kind === "end") { html = popEnd(id, run); small = true; }
    else if (kind === "helper") html = popHelper(run, id);
    state.pop = { kind, id, anchor };
    const el = popEl();
    el.className = "pop" + (small ? " small" : "");
    el.innerHTML = html;
    el.hidden = false;
    document.getElementById("sheet-scrim").hidden = !isNarrow();
    markGraph();
    place();
    if (opts && opts.joinMenu) toggleMenu("join-menu", true);
  }
  function hidePop() {
    if (!state.pop) return;
    state.pop = null;
    popEl().hidden = true;
    document.getElementById("sheet-scrim").hidden = true;
    markGraph();
  }
  function setHash() {
    const r = state.route;
    if (!r || r.page !== "run") return;
    const want = state.sel && state.sel.kind === "member" && state.pop ? `#run/${r.id}/${state.sel.id}` : `#run/${r.id}`;
    if (location.hash !== want) history.replaceState(null, "", want);
  }
  function setSel(sel) {
    state.sel = sel;
    markGraph();
    const run = curRun();
    if (run) renderPane(run);
    setHash();
  }
  function selectMember(name, anchor, opts) {
    hidePop();
    setSel({ kind: "member", id: name });
    const node = document.querySelector(`#canvas .node[data-member="${name}"]`);
    openPop("member", name, node || anchor, opts);
    setHash();
  }
  function selectRoute(key) {
    hidePop();
    setSel({ kind: "route", id: key });
  }
  function clearSel() {
    hidePop();
    if (state.sel) setSel(null);
    setHash();
  }
  function markGraph() {
    document.querySelectorAll(".node.sel, .elabel.on, .e.on").forEach((n) => n.classList.remove("sel", "on"));
    const sel = state.sel;
    if (sel && sel.kind === "member") document.querySelectorAll(`.node[data-member="${sel.id}"]`).forEach((n) => n.classList.add("sel"));
    if (sel && sel.kind === "route") document.querySelectorAll(`.elabel[data-route="${sel.id}"], .e[data-key="${sel.id}"]`).forEach((n) => n.classList.add("on"));
    if (state.pop && state.pop.kind === "end") document.querySelectorAll(`.node[data-end="${state.pop.id}"]`).forEach((n) => n.classList.add("sel"));
    if (state.pop && state.pop.kind === "helper") document.querySelectorAll(`.node[data-helper="${state.pop.id}"]`).forEach((n) => n.classList.add("sel"));
  }
  const isNarrow = () => window.innerWidth <= 760;
  // The card opens beside its node, inside the graph's area, so it never covers the thread.
  function place() {
    if (!state.pop) return;
    const el = popEl();
    if (isNarrow()) { el.style.left = ""; el.style.top = ""; return; }
    const a = state.pop.anchor;
    if (!a || !document.body.contains(a)) return;
    const r = a.getBoundingClientRect();
    const wrap = document.getElementById("canvas-wrap");
    const B = wrap ? wrap.getBoundingClientRect() : { left: 0, right: window.innerWidth };
    const pw = el.offsetWidth, ph = el.offsetHeight;
    let left, top;
    if (r.right + 12 + pw <= B.right - 8) { left = r.right + 12; top = r.top - 4; }
    else if (r.left - 12 - pw >= B.left + 8) { left = r.left - 12 - pw; top = r.top - 4; }
    else {
      left = Math.max(B.left + 8, Math.min(r.left, B.right - 8 - pw));
      top = r.bottom + 10;
      if (top + ph > window.innerHeight - 12) top = r.top - 10 - ph;
    }
    top = Math.max(12, Math.min(top, window.innerHeight - 12 - ph));
    el.style.left = left + "px";
    el.style.top = top + "px";
  }
  function toggleMenu(id, force) {
    const m = document.getElementById(id);
    if (!m) return;
    const open = force != null ? force : m.hidden;
    document.querySelectorAll(".menu").forEach((x) => { if (x !== m) x.hidden = true; });
    m.hidden = !open;
    // Open the menu upward when the card sits low on the screen.
    m.classList.remove("up");
    if (open && m.getBoundingClientRect().bottom > window.innerHeight - 8) m.classList.add("up");
  }
  function setTab(t) {
    state.tab = t;
    const rv = document.getElementById("runview");
    if (rv) { rv.classList.remove("tab-team", "tab-thread"); rv.classList.add("tab-" + t); }
    document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    if (t === "thread") scrollMsgs();
  }
  function openThread(focus) {
    if (isNarrow()) setTab("thread");
    else if (!state.pane) { state.pane = true; document.getElementById("runview").classList.remove("pane-closed"); }
    scrollMsgs();
    const ta = document.getElementById("msg");
    if (focus && ta) ta.focus({ preventScroll: true });
  }

  // ---------- routing ----------
  function parse() {
    const parts = (location.hash || "#home").slice(1).split("/");
    return { page: parts[0] || "home", id: parts[1], member: parts[2] };
  }
  function render() {
    const r = parse();
    const key = r.page + "/" + (r.id || "");
    const changed = key !== state.key;
    state.route = r;
    const buildPages = ["workflow", "workflows", "agent", "agents", "skill", "skills", "mcp"];
    state.mode = buildPages.includes(r.page) ? "build" : "run";
    if (state.mode === "build") state.lastBuild = "#" + key.replace(/\/$/, ""); else state.lastRun = "#" + key.replace(/\/$/, "");
    state.pop = null; popEl().hidden = true; document.getElementById("sheet-scrim").hidden = true;
    state.mention = null;
    if (changed) { state.sel = null; if (isNarrow()) state.tab = "team"; }
    const main = document.getElementById("main");
    if (changed) {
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
      state.key = key;
    }
    renderSide();
    document.getElementById("app").classList.remove("drawer");
    renderMock();
    scrollMsgs();
    centerGraph();
    if ((r.page === "run" || r.page === "workflow") && r.member) {
      const node = document.querySelector(`#canvas .node[data-member="${r.member}"]`);
      if (node || r.page === "run") {
        if (r.page === "run") selectMember(r.member, node, { joinMenu: true });
        else openPop("member", r.member, node);
      }
    } else markGraph();
  }
  // When the graph is wider or taller than its area, start with the member that holds the work in view.
  function centerGraph() {
    const c = document.getElementById("canvas");
    if (!c) return;
    const lit = c.querySelector(".node.lit") || c.querySelector(".node.asking");
    if (!lit) return;
    const lr = lit.getBoundingClientRect(), cr = c.getBoundingClientRect();
    if (c.scrollWidth > c.clientWidth) c.scrollLeft += lr.left + lr.width / 2 - (cr.left + cr.width / 2);
    if (c.scrollHeight > c.clientHeight) c.scrollTop += lr.top + lr.height / 2 - (cr.top + cr.height / 2);
  }
  function rerenderMain() {
    const sel = state.sel;
    state.key = null;
    const r = parse();
    if (r.member) history.replaceState(null, "", `#${r.page}/${r.id}`);
    render();
    if (sel && sel.kind === "route") setSel(sel);
  }

  // ---------- actions ----------
  function sendMessage(run) {
    const ta = document.getElementById("msg");
    const text = ta.value.trim();
    const rc = recipients(run);
    if (!text || !rc.length) { ta.focus(); return; }
    run.thread.push({ kind: "message", from: "person", to: rc[0], toList: rc.slice(), at: 0, text });
    renderPane(run, { clear: true });
    document.getElementById("msg").focus();
  }
  function answer(run, text) {
    const from = run.needs.from;
    run.thread.push({ kind: "answer", from: "person", to: from, at: 0, text });
    run.needs = null;
    run.status = "running";
    Object.assign(run.members[from], { state: "working", now: "reading your answer" });
    delete state.reply[run.id];
    state.rcpt[run.id] = [from];
    rerenderMain();
  }
  function approve(run, note, back) {
    const from = run.needs.from;
    run.thread.push(back ? { kind: "message", from: "person", to: from, at: 0, text: note } : { kind: "approved", from: "person", to: from, at: 0, text: note });
    run.needs = null;
    run.status = "running";
    Object.assign(run.members[from], { state: "working", now: back ? "rewriting the draft" : "running scripts/post-release.sh" });
    delete state.reply[run.id];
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
    const run = curRun();
    const inPop = c("#pop");

    // the @ list and menus first
    const men = c("[data-mention]");
    if (men && run) { pickMention(run, men.dataset.mention); return; }
    if (c("[data-act=mention]") && run) { if (state.mention) closeMention(); else { openMention(run, "", true); } return; }
    if (state.mention && !c("#composer")) closeMention();
    if (c("[data-act=join-menu]")) { toggleMenu("join-menu"); return; }
    const openW = c("[data-open]");
    if (openW && run) { state.openWith = openW.dataset.open; state.joined[run.id] = openW.dataset.member; rerenderMain(); return; }
    const cp = c("[data-copy]");
    if (cp) { copy(cp.dataset.copy, cp); return; }
    if (!c(".menu")) document.querySelectorAll(".menu:not(.mention)").forEach((m) => (m.hidden = true));

    const mode = c("[data-mode]");
    if (mode) { const m = mode.dataset.mode; if (m !== state.mode) location.hash = m === "run" ? state.lastRun : state.lastBuild; return; }
    const grp = c("[data-group]");
    if (grp) { state.groupBy = grp.dataset.group; renderSide(); return; }
    const fold = c("[data-fold]");
    if (fold) { state.folded[fold.dataset.fold] = !state.folded[fold.dataset.fold]; renderSide(); return; }
    const tab = c("[data-tab]");
    if (tab) { setTab(tab.dataset.tab); return; }
    const size = c("[data-size]");
    if (size) { state.startSize = size.dataset.size; rerenderMain(); return; }
    if (c("[data-act=drawer]")) { document.getElementById("app").classList.add("drawer"); return; }
    if (c(".scrim")) { document.getElementById("app").classList.remove("drawer"); return; }
    if (c("#sheet-scrim") || c("[data-act=close]")) { if (state.pop && state.pop.kind === "member") clearSel(); else hidePop(); return; }

    const gate = c(".gate");
    if (gate) { const o = document.getElementById(gate.dataset.out); o.hidden = !o.hidden; gate.setAttribute("aria-expanded", String(!o.hidden)); return; }
    const unto = c("[data-unto]");
    if (unto && run) { state.rcpt[run.id] = recipients(run).filter((x) => x !== unto.dataset.unto); refreshToRow(run); document.getElementById("msg").focus(); return; }

    const act = c("[data-act]");
    if (act) {
      const a = act.dataset.act;
      const card = act.closest(".needs-card");
      const ta = document.getElementById("msg");
      if (a === "send" && run) return sendMessage(run);
      if (a === "answer" && run) { const v = ta.value.trim(); if (!v) return ta.focus(); return answer(run, v); }
      if ((a === "approve" || a === "sendback") && run) {
        const v = ta.value.trim();
        if (a === "sendback" && !v) { ta.placeholder = "Write what should change, then send it back."; return ta.focus(); }
        return approve(run, v, a === "sendback");
      }
      if (a === "answer-card") { const v = card.querySelector("textarea").value.trim(); if (!v) return card.querySelector("textarea").focus(); return answer(runById(act.dataset.run), v); }
      if (a === "approve-card" || a === "sendback-card") {
        const v = card.querySelector("textarea").value.trim();
        if (a === "sendback-card" && !v) return card.querySelector("textarea").focus();
        return approve(runById(act.dataset.run), v, a === "sendback-card");
      }
      if (a === "reply-other" && run) { state.reply[run.id] = "message"; if (run.needs && recipients(run).length === 1 && recipients(run)[0] === run.needs.from) state.rcpt[run.id] = []; renderPane(run); document.getElementById("msg").focus(); return; }
      if (a === "reply-back" && run) { delete state.reply[run.id]; renderPane(run); document.getElementById("msg").focus(); return; }
      if (a === "message" && run) {
        const m = act.dataset.member;
        if (run.needs && run.needs.from === m) delete state.reply[run.id];
        else { if (run.needs) state.reply[run.id] = "message"; state.rcpt[run.id] = [m]; }
        hidePop();
        renderPane(run);
        openThread(true);
        return;
      }
      if (a === "see-msgs") { hidePop(); openThread(false); return; }
      if (a === "join" && run) { state.joined[run.id] = act.dataset.member; rerenderMain(); return; }
      if (a === "leave" && run) { delete state.joined[run.id]; rerenderMain(); return; }
      if (a === "pane") { state.pane = !state.pane; const rv = document.getElementById("runview"); if (rv) rv.classList.toggle("pane-closed", !state.pane); if (state.pane) scrollMsgs(); place(); renderMock(); return; }
      if (a === "open-thread") { hidePop(); openThread(true); return; }
      if (a === "clear-sel") { clearSel(); return; }
      if (a === "stop") return;
    }

    if (r && (r.page === "run" || r.page === "workflow")) {
      const node = c("[data-member]");
      if (node && !inPop) {
        const name = node.dataset.member;
        if (state.sel && state.sel.kind === "member" && state.sel.id === name) return clearSel();
        if (r.page === "workflow") { hidePop(); state.sel = { kind: "member", id: name }; openPop("member", name, node); return; }
        return selectMember(name, node);
      }
      const route = c(".elabel[data-route], .hit[data-route]");
      if (route && r.page === "run") { if (state.sel && state.sel.id === route.dataset.route) return clearSel(); return selectRoute(route.dataset.route); }
      const end = c("[data-end]");
      if (end) { clearSel(); return openPop("end", end.dataset.end, end); }
      const helper = c("[data-helper]");
      if (helper && run) { clearSel(); return openPop("helper", helper.dataset.helper, document.querySelector(`#canvas .node[data-helper="${helper.dataset.helper}"]`) || helper); }
      if (c("#canvas") && !inPop) { clearSel(); return; }
    }
  });
  document.addEventListener("change", (ev) => {
    if (ev.target.matches("[data-act=pick-wf]")) { state.startWf = ev.target.value; rerenderMain(); }
  });
  // Typing @ in the box opens the list of members.
  document.addEventListener("input", (ev) => {
    if (ev.target.id !== "msg") return;
    const run = curRun();
    if (!run || run.single || !document.getElementById("mention")) return;
    const ta = ev.target;
    const m = ta.value.slice(0, ta.selectionStart).match(/(^|\s)@([\w-]*)$/);
    if (m) openMention(run, m[2], false); else closeMention();
  });
  document.addEventListener("keydown", (ev) => {
    const run = curRun();
    if (state.mention && ev.target.id === "msg") {
      const mm = state.mention;
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); mm.idx = (mm.idx + (ev.key === "ArrowDown" ? 1 : mm.items.length - 1)) % mm.items.length; openMention(run, mm.q, mm.fromButton); return; }
      if (ev.key === "Enter" || ev.key === "Tab") { ev.preventDefault(); pickMention(run, mm.items[mm.idx].name); return; }
      if (ev.key === "Escape") { closeMention(); return; }
    }
    if (ev.key === "Escape") {
      const open = [...document.querySelectorAll(".menu")].find((m) => !m.hidden);
      if (open) { open.hidden = true; return; }
      if (state.pop || state.sel) { clearSel(); return; }
      document.getElementById("app").classList.remove("drawer");
    }
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && ev.target.id === "msg" && run) {
      const b = document.querySelector("#composer [data-act=send], #composer [data-act=answer], #composer [data-act=approve]");
      if (b) b.click();
    }
  });
  // Pointing at a message lights its route and its two members on the graph.
  let hl = null;
  document.addEventListener("mouseover", (ev) => {
    const m = ev.target.closest ? ev.target.closest("#msgs [data-route], #msgs [data-nodes]") : null;
    if (m === hl) return;
    document.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl"));
    hl = m;
    if (!m) return;
    let names = [];
    if (m.dataset.route) {
      document.querySelectorAll(`.e[data-key="${m.dataset.route}"], .elabel[data-route="${m.dataset.route}"]`).forEach((x) => x.classList.add("hl"));
      names = m.dataset.route.split(">");
    } else names = m.dataset.nodes.split(",");
    names.forEach((n) => document.querySelectorAll(`#canvas .node[data-name="${n}"]`).forEach((x) => x.classList.add("hl")));
  });
  window.addEventListener("hashchange", () => render());
  window.addEventListener("resize", () => { document.getElementById("sheet-scrim").hidden = !(state.pop && isNarrow()); place(); });
  document.addEventListener("scroll", () => place(), true);

  // ---------- mock control ----------
  function renderMock() {
    const el = document.getElementById("mockctl");
    const theme = document.documentElement.getAttribute("data-theme") || "system";
    const links = [["#home", "home"], ["#run/r-7k2m", "run r-7k2m, question"], ["#run/r-7k2m/reviewer", "r-7k2m, reviewer + Join menu"], ["#run/r-3f9a", "run r-3f9a, running"], ["#run/r-2b7e", "run r-2b7e, approval"], ["#run/r-8c1d", "run r-8c1d, one session"], ["#run/r-9d4c", "run r-9d4c, done"], ["#run/r-1c5f", "run r-1c5f, failed"], ["#start", "start"], ["#workflow/implement-ticket", "workflow implement-ticket"], ["#agent/implementer", "agent implementer"], ["#agents", "agents"], ["#skills", "skills"], ["#skill/writing-tests", "skill writing-tests"], ["#mcp", "mcp"], ["#mcp/linear", "mcp linear"]];
    el.innerHTML = `<button data-mock="toggle">mock ${state.mockOpen ? "[-]" : "[+]"}</button>${state.mockOpen ? `<div class="mc-body">${links.map(([h, l]) => `<a href="${h}">${l}</a>`).join("")}
      <div class="mc-theme">${["light", "dark", "system"].map((t) => `<button data-theme-set="${t}" class="${theme === t ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="mc-theme"><button data-mock="pane">thread pane ${state.pane ? "open" : "folded"}</button></div><a href="../index.html">all proposals</a></div>` : ""}`;
  }
  document.getElementById("mockctl").addEventListener("click", (ev) => {
    ev.stopPropagation();
    const t = ev.target.closest("[data-mock],[data-theme-set],a");
    if (!t) return;
    if (t.dataset.mock === "toggle") { state.mockOpen = !state.mockOpen; renderMock(); }
    else if (t.dataset.mock === "pane") { state.pane = !state.pane; const rv = document.getElementById("runview"); if (rv) rv.classList.toggle("pane-closed", !state.pane); renderMock(); }
    else if (t.dataset.themeSet) { const v = t.dataset.themeSet; if (v === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", v); renderMock(); }
    else if (t.getAttribute("href").startsWith("#")) { ev.preventDefault(); if (location.hash === t.getAttribute("href")) { state.key = null; render(); } else location.hash = t.getAttribute("href"); }
  });

  render();
})();
