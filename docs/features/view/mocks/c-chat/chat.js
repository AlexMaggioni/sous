// Proposal C: chat with the team. A static mock: hash routes, plain DOM, sample data from window.SOUS.
(function () {
  "use strict";
  const S = window.SOUS;
  const NOW = 14 * 60 + 30; // "now" is 14:30, so a message 34 minutes old shows 13:56.

  // ---------- helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clock = (at) => { const m = NOW - at; return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); };
  const ago = (at) => (at < 1 ? "now" : at < 60 ? at + "m" : at < 1440 ? Math.round(at / 60) + "h" : Math.round(at / 1440) + "d");
  const agoLong = (at) => (at < 1 ? "just now" : at < 60 ? at + " min ago" : Math.round(at / 60) + " h ago");
  const runById = (id) => S.runs.find((r) => r.id === id);
  const agentBy = (n) => S.agents.find((a) => a.name === n);
  const wfBy = (n) => S.workflows.find((w) => w.name === n);
  const initial = (name) => (name === "person" ? "You" : name ? name[0].toUpperCase() : "?");

  // ---------- icons ----------
  const svg = (d, cls = "ic") => `<svg class="${cls}" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
  const IC = {
    plus: svg('<path d="M8 3.5v9M3.5 8h9"/>'),
    search: svg('<circle cx="7" cy="7" r="4.25"/><path d="M10.2 10.2 13 13"/>'),
    down: svg('<path d="m4.5 6.5 3.5 3.5 3.5-3.5"/>'),
    left: svg('<path d="M10 3.5 5.5 8l4.5 4.5"/>'),
    right: svg('<path d="m6 3.5 4.5 4.5L6 12.5"/>'),
    arrow: svg('<path d="M3 8h9.5M9.5 5l3 3-3 3"/>', "ic arr"),
    x: svg('<path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/>'),
    copy: svg('<rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5"/><path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/>'),
    branch: svg('<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5" r="1.5"/><path d="M4.5 5v6M11.5 6.5c0 3-7 2-7 4.5"/>'),
    team: svg('<rect x="1.5" y="5.5" width="4" height="5" rx="1"/><rect x="10.5" y="2" width="4" height="4.5" rx="1"/><rect x="10.5" y="9.5" width="4" height="4.5" rx="1"/><path d="M5.5 8h2.5m0 0V4.3h2.5M8 8v3.7h2.5"/>'),
    send: svg('<path d="M2.5 8 13.5 2.5 10.5 13.5 7.5 9z"/><path d="m7.5 9 6-6.5"/>'),
    stop: svg('<rect x="4" y="4" width="8" height="8" rx="1.5"/>'),
    play: svg('<path d="M5 3.5v9l7-4.5z"/>'),
    home: svg('<path d="M2.5 7.5 8 3l5.5 4.5V13a.5.5 0 0 1-.5.5H9.5V10h-3v3.5H3a.5.5 0 0 1-.5-.5z"/>'),
    workflow: svg('<rect x="2" y="2.5" width="5" height="4" rx="1"/><rect x="9" y="9.5" width="5" height="4" rx="1"/><path d="M4.5 6.5v3.5a1.5 1.5 0 0 0 1.5 1.5H9"/>'),
    agent: svg('<rect x="3" y="5" width="10" height="8" rx="2"/><path d="M8 2.5V5M6 9h.01M10 9h.01"/>'),
    skill: svg('<path d="M3 3.5A1.5 1.5 0 0 1 4.5 2H13v10H4.5A1.5 1.5 0 0 0 3 13.5zM3 13.5A1.5 1.5 0 0 0 4.5 15H13v-3"/>'),
    plug: svg('<path d="M6 2v3M10 2v3M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM8 11v3"/>'),
    note: svg('<path d="M4 2.5h6l2.5 2.5v8.5H4z"/><path d="M6 7h4.5M6 9.5h4.5"/>'),
    check: svg('<path d="m3.5 8.5 3 3 6-7"/>'),
    terminal: svg('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="m4.5 6.5 2 1.5-2 1.5M8 10h3"/>'),
    route: svg('<path d="M2.5 8h11M10.5 5l3 3-3 3"/>'),
    edit: svg('<path d="M10.5 3 13 5.5 6 12.5H3.5V10z"/>'),
    trash: svg('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5"/>'),
  };
  const ST = {
    running: '<svg class="st spin" viewBox="0 0 16 16" aria-label="running"><circle cx="8" cy="8" r="6" fill="none" stroke="var(--border-strong)" stroke-width="1.5"/><path class="arc" d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="var(--run)" stroke-width="1.5" stroke-linecap="round"/></svg>',
    done: '<svg class="st" viewBox="0 0 16 16" aria-label="done"><circle cx="8" cy="8" r="6" fill="none" stroke="var(--icon-muted)" stroke-width="1.3"/><path d="m5.4 8.2 1.8 1.8 3.4-3.7" fill="none" stroke="var(--icon-muted)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    failed: '<svg class="st" viewBox="0 0 16 16" aria-label="failed"><circle cx="8" cy="8" r="6" fill="none" stroke="var(--fail)" stroke-width="1.3"/><path d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4" stroke="var(--fail)" stroke-width="1.4" stroke-linecap="round"/></svg>',
    stopped: '<svg class="st" viewBox="0 0 16 16" aria-label="stopped"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="none" stroke="var(--icon-muted)" stroke-width="1.3"/></svg>',
    waiting: '<svg class="st" viewBox="0 0 16 16" aria-label="needs you"><circle cx="8" cy="8" r="4.5" fill="var(--needs)"/></svg>',
    idle: '<svg class="st" viewBox="0 0 16 16" aria-label="idle"><circle cx="8" cy="8" r="5" fill="none" stroke="var(--icon-muted)" stroke-width="1.3"/></svg>',
    notStarted: '<svg class="st" viewBox="0 0 16 16" aria-label="not started"><circle cx="8" cy="8" r="5" fill="none" stroke="var(--edge)" stroke-width="1.3" stroke-dasharray="2 2"/></svg>',
    passed: '<svg class="st" viewBox="0 0 16 16" aria-label="passed"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="var(--icon-muted)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  ST.interrupted = ST.stopped;
  const runIcon = (r) => ST[r.status] || ST.idle;
  const STATUS_WORD = { running: "Running", waiting: "Needs you", done: "Done", failed: "Failed", stopped: "Stopped", interrupted: "Interrupted" };

  // ---------- run model ----------
  const ui = {
    mode: {}, // run id -> "answer" | "approve" | "message"
    to: {}, // run id -> member
    joined: null, // { run, member, app }
    app: (S.openWith.find((o) => o.last) || S.openWith[0]).name,
    drawer: null, // { run, member } | { run, notes: true }
    joinMenu: false,
    toMenu: false,
    overlay: null, // run id
    route: null, // "from>to" selected in overlay or workflow graph
    outputs: new Set(),
    startSize: "prompt",
    startWorkflow: "implement-ticket",
    chain: ["implementer", "reviewer"],
    homeSendBack: false,
    homeDone: {},
  };

  function teamOf(run) {
    if (!run || run.single) return null;
    if (run.team && typeof run.team === "object") return run.team;
    return runById("r-7k2m").team;
  }
  function membersOf(run) {
    if (run.members) return run.members;
    const t = teamOf(run);
    const m = {};
    if (t) Object.keys(t.members).forEach((k) => (m[k] = { state: "done" }));
    return m;
  }
  function memberOrder(run) {
    const t = teamOf(run);
    return t ? Object.keys(t.members) : Object.keys(membersOf(run));
  }
  function memberState(run, name) {
    if (ui.joined && ui.joined.run === run.id && ui.joined.member === name) return "joined";
    const m = membersOf(run)[name];
    return m ? m.state : "not started";
  }
  function holder(run) {
    const ms = membersOf(run);
    return Object.keys(ms).find((k) => ms[k].state === "working" || ms[k].state === "asking") || null;
  }
  function memberInfo(run, name) {
    const t = teamOf(run);
    if (t && t.members[name]) {
      const m = t.members[name];
      const a = agentBy(m.agent);
      return { agent: m.builtin ? "built-in setup" : m.agent, runsOn: a ? a.runsOn : "Claude Code", model: m.model || (a && a.model) || "sonnet", effort: m.effort || (a && a.effort) || "medium", fresh: m.fresh, builtin: m.builtin };
    }
    const info = run.agentInfo || {};
    return { agent: "plain session", runsOn: info.runsOn || "Claude Code", model: info.model || "sonnet", effort: info.effort || "medium" };
  }
  function helperOf(run, name) { return (run.helpers || []).find((h) => h.name === name); }
  function isEnded(run) { return ["done", "failed", "stopped", "interrupted"].includes(run.status); }
  function lastAt(run) {
    if (run.needs) return run.needs.at;
    if (run.ended != null) return run.ended;
    if (run.status === "running") return 0;
    const t = run.thread || [];
    return t.length ? t[t.length - 1].at : run.started;
  }
  function preview(run) {
    const nm = (n) => (n === "person" ? "You" : n);
    if (run.needs) return [run.needs.from, run.needs.text.split("\n")[0]];
    if (ui.joined && ui.joined.run === run.id) return ["You", "in " + ui.joined.member + "'s session"];
    const ms = membersOf(run);
    const w = Object.keys(ms).find((k) => ms[k].state === "working");
    if (run.status === "running" && w) return [w, ms[w].now];
    if (run.status === "done" && run.result) return [null, run.result];
    if (run.reason) return [null, run.reason];
    const t = (run.thread || []).filter((m) => m.text);
    const last = t[t.length - 1];
    return last ? [last.from ? nm(last.from) : null, last.text] : [null, ""];
  }
  function stackFor(run) {
    const order = memberOrder(run).filter((n) => !(teamOf(run) && teamOf(run).members[n] && teamOf(run).members[n].builtin));
    return `<span class="stack" aria-hidden="true">${order.slice(0, 4).map((n) => `<span class="mk sm">${esc(initial(n))}</span>`).join("")}</span>`;
  }

  // ---------- sidebar ----------
  function groups() {
    const needs = S.runs.filter((r) => r.status === "waiting");
    const running = S.runs.filter((r) => r.status === "running");
    const finished = S.runs.filter((r) => isEnded(r));
    return { needs, running, finished };
  }
  function convRow(run, current) {
    const [who, text] = preview(run);
    return `<a class="conv${current === run.id ? " on" : ""}" href="#run/${run.id}">
      ${runIcon(run)}<span class="t">${esc(run.title)}</span><span class="time">${ago(lastAt(run))}</span>
      <span class="pv">${who ? `<b>${esc(who)}:</b> ` : ""}${esc(text)}</span>${stackFor(run)}
    </a>`;
  }
  function renderSide(r) {
    const g = groups();
    const cur = r.name === "run" ? r.id : null;
    const buildOn = (k) => (r.build === k ? " on" : "");
    $("#side").innerHTML = `
      <div class="side-top">
        <div class="brand"><span class="brand-name"><span class="logo">s</span>sous</span></div>
        <div class="side-btns"><a class="btn-start" href="#start">${IC.plus}Start a run</a></div>
        <label class="search">${IC.search}<input placeholder="Search runs" aria-label="Search runs"></label>
      </div>
      <div class="side-scroll">
        <a class="navrow${r.name === "home" ? " on" : ""}" href="#home">${IC.home}Home${g.needs.length ? `<span class="count needs">${g.needs.length} need you</span>` : ""}</a>
        ${g.needs.length ? `<div class="group-h needs">Needs you <span>${g.needs.length}</span></div>${g.needs.map((x) => convRow(x, cur)).join("")}` : ""}
        ${g.running.length ? `<div class="group-h">Running <span>${g.running.length}</span></div>${g.running.map((x) => convRow(x, cur)).join("")}` : ""}
        <div class="group-h">Finished <span>${g.finished.length}</span></div>${g.finished.map((x) => convRow(x, cur)).join("")}
      </div>
      <div class="side-build">
        <div class="group-h">Build</div>
        <a class="navrow${buildOn("workflows")}" href="#workflows">${IC.workflow}Workflows<span class="count">${S.workflows.length}</span></a>
        <a class="navrow${buildOn("agents")}" href="#agents">${IC.agent}Agents<span class="count">${S.agents.length}</span></a>
        <a class="navrow${buildOn("skills")}" href="#skills">${IC.skill}Skills<span class="count">${S.skills.length}</span></a>
        <a class="navrow${buildOn("mcp")}" href="#mcp">${IC.plug}MCP servers<span class="count">${S.mcp.length}</span></a>
      </div>`;
  }

  // ---------- run page ----------
  function stateWord(run, name) {
    const st = memberState(run, name);
    if (st === "joined") return "you are in this session";
    if (st === "asking") return run.needs && run.needs.kind === "approval" ? "waits for your approval" : "asks you";
    if (st === "working") return "working";
    return st;
  }
  function stateIcon(st) {
    return { working: ST.running, asking: ST.waiting, done: ST.done, idle: ST.idle, "not started": ST.notStarted, joined: ST.waiting }[st] || ST.idle;
  }
  function strip(run) {
    const order = memberOrder(run);
    const h = holder(run);
    const chips = order.map((n) => {
      const st = memberState(run, n);
      const cls = ["chip"];
      if (n === h || st === "joined") cls.push("lit");
      if (st === "not started") cls.push("idle-ns");
      if (ui.drawer && ui.drawer.member === n) cls.push("on");
      const icon = st === "not started" || st === "idle" ? "" : stateIcon(st);
      return `<button class="${cls.join(" ")}" data-member="${n}" title="${esc(n)}: ${esc(stateWord(run, n))}"><span class="mk sm">${initial(n)}</span>${esc(n)}${icon}</button>`;
    });
    const doneChip = `<span class="chip end">${run.status === "done" ? ST.done : ""}done</span>`;
    return chips.join(IC.arrow) + IC.arrow + doneChip;
  }
  function runHead(run) {
    const t = teamOf(run);
    const st = run.status;
    const cls = st === "waiting" ? "needs" : st === "running" ? "running" : st === "failed" ? "failed" : "";
    let word = STATUS_WORD[st];
    if (ui.joined && ui.joined.run === run.id) { word = "Waits for you to leave " + ui.joined.member + "'s session"; }
    const kind = run.single ? "One session" : run.chain ? "Team: " + memberOrder(run).join(", ") : run.workflow;
    const where = run.branch ? `<span title="Branch">${IC.branch}<span class="mono">${esc(run.branch)}</span></span>` : `<span class="hide-m">works in <span class="mono">${esc(run.folder)}</span></span>`;
    const actions = isEnded(run)
      ? (run.status === "stopped" || run.status === "interrupted" ? `<button class="btn" data-act="resume">${IC.play}<span class="lbl">Resume</span></button>` : "") + `<button class="btn quiet" data-act="noop" title="Discard deletes the run, its worktree and its branch">${IC.trash}<span class="lbl">Discard</span></button>`
      : `<button class="btn quiet" data-act="stop">${IC.stop}<span class="lbl">Stop</span></button>`;
    let stripRow;
    if (t) {
      stripRow = `<div class="strip-row"><div class="strip" role="list" aria-label="Team">${strip(run)}</div>
        <div class="strip-btns"><button class="btn sm" data-act="team">${IC.team}<span class="lbl">Team</span></button><button class="btn sm quiet" data-act="notes">${IC.note}<span class="lbl">Notes</span></button></div></div>`;
    } else {
      const n = memberOrder(run)[0];
      const st = memberState(run, n);
      const info = memberInfo(run, n);
      stripRow = `<div class="strip-row"><div class="strip"><button class="chip${st === "working" ? " lit" : ""}" data-member="${n}"><span class="mk sm">A</span>${esc(n)}<span class="chip-sub">${esc(info.model)}, ${esc(info.effort)}</span>${st === "working" || st === "joined" ? stateIcon(st) : ""}</button></div>
        <div class="strip-btns">${joinButton(run, n, "sm")}</div></div>`;
    }
    return `<header class="run-head">
      <div class="row1"><div class="grow"><h1 class="title">${esc(run.title)}</h1></div><div class="head-actions">${actions}</div></div>
      <div class="meta">
        <span class="${cls}">${runIcon(run)}${esc(word)}</span>
        <span class="mono">${run.id}</span>
        <span class="hide-m">${esc(kind)}</span>
        <span class="hide-m">${esc(run.project)}</span>
        ${where}
      </div>
      ${stripRow}
    </header>`;
  }

  function who(name, cls = "who") { return `<button class="${cls}" data-member="${esc(name)}">${esc(name)}</button>`; }
  function toLabel(to) {
    if (to === "person") return `<span class="to">to you</span>`;
    if (to === "done") return `<span class="to">to done</span>`;
    return `<span class="to">to ${who(to)}</span>`;
  }
  function gateLine(m, i) {
    const c = m.command;
    const open = ui.outputs.has(i);
    return `<div class="sys gate"><span class="sys-line">${ST.passed}<span class="mono">${esc(c.run)}</span> passed in ${esc(c.took)}<button class="linkbtn" data-out="${i}">${open ? "Hide output" : "Output"}</button></span>${open ? `<pre class="out">${esc(c.output)}</pre>` : ""}</div>`;
  }
  function msgBlock(run, m, i) {
    const helper = !teamOf(run) || !teamOf(run).members[m.from] ? helperOf(run, m.from) : null;
    const isHelper = !!helper;
    let tags = "";
    let body = `<div class="msg-b">${esc(m.text)}</div>`;
    let cls = "msg";
    if (isHelper) tags += `<span class="tag">helper of ${esc(helper.startedBy)}</span>`;
    if (m.kind === "question") { cls += " asks"; tags += `<span class="tag needs">question</span>`; }
    if (m.kind === "approval") {
      cls += " asks";
      tags += `<span class="tag needs">for your approval</span>`;
      const draft = run.needs && run.needs.kind === "approval" ? run.needs.text : null;
      if (draft) body = `<div class="msg-b">I will post this to #releases once you approve.</div><div class="draft">${esc(draft.replace(/\n\nI will post it to #releases once you approve\.$/, ""))}</div>`;
    }
    if (m.kind === "done") { tags += `<span class="tag result">result</span>`; body = `<div class="msg-b result-b">${esc(m.text)}</div>`; }
    let out = `<div class="${cls}"><span class="mk${isHelper ? " helper" : ""}" data-member="${esc(m.from)}">${initial(m.from)}</span><div>
      <div class="msg-h">${who(m.from)}${toLabel(m.to)}${tags}<span class="at">${clock(m.at)}</span></div>${body}</div></div>`;
    if (m.command && m.command.passed) out += gateLine(m, i);
    return out;
  }
  function threadHTML(run) {
    const t = run.thread || [];
    let html = `<div class="day">Today</div>`;
    t.forEach((m, i) => {
      if (m.kind === "brief" || m.kind === "mine" || m.kind === "answer") {
        const text = m.kind === "brief" ? (run.brief || m.text).replace(/\{\{(\w+)\}\}/g, (_, k) => (run.inputs && run.inputs[k]) || _) : m.text;
        const tag = m.kind === "brief" ? `<span class="tag">brief</span>` : m.tag ? `<span class="tag">${esc(m.tag)}</span>` : "";
        html += `<div class="mine"><div class="msg-h"><span class="at">${clock(m.at)}</span>${tag}<span class="who" style="cursor:default">You</span>${toLabel(m.to)}</div><div class="bubble">${esc(text)}</div></div>`;
      } else if (m.kind === "note") {
        html += `<div class="sys"><span class="sys-line"><span class="mk sm sous">s</span>${esc(m.text)}<span class="at">${clock(m.at)}</span></span></div>`;
      } else if (m.kind === "sys") {
        html += `<div class="sys"><span class="sys-line">${esc(m.text)}<span class="at">${clock(m.at)}</span></span></div>`;
      } else if (m.kind === "helper") {
        const hp = helperOf(run, m.to);
        html += `<div class="sys"><span class="sys-line">${who(m.from)} started a helper, ${who(m.to)}${hp && hp.status === "done" ? ST.done : ST.running}<span class="at">${clock(m.at)}</span></span><span class="sys-sub">${esc(m.text.replace(/^Started a helper to /, "To "))}</span></div>`;
      } else if (m.kind === "failed") {
        const open = ui.outputs.has(i);
        const toWhat = m.to === "done" ? "finish the run" : `hand to ${who(m.to)}`;
        html += `<div class="sys"><span class="sys-line fail">${ST.failed}${who(m.from)} tried to ${toWhat}. <span class="mono">${esc(m.run)}</span> failed, so it did not go through.<span class="at">${clock(m.at)}</span><button class="linkbtn" data-out="${i}">${open ? "Hide output" : "Output"}</button></span>${open ? `<pre class="out">${esc(m.output)}</pre>` : ""}</div>`;
      } else {
        html += msgBlock(run, m, i);
      }
    });
    // live line: who holds the work now
    if (ui.joined && ui.joined.run === run.id) {
      const n = ui.joined.member;
      html += `<div class="live"><span class="mk you">You</span><span class="live-t">You are in ${who(n)}'s session in ${esc(ui.joined.app)}. The run goes on when you leave it.</span></div>`;
    } else if (run.status === "running") {
      const ms = membersOf(run);
      Object.keys(ms).filter((k) => ms[k].state === "working").forEach((k) => {
        html += `<div class="live"><span class="mk" data-member="${k}">${initial(k)}</span><span class="live-t">${ST.running}${who(k)} is ${esc(ms[k].now)}</span></div>`;
      });
    }
    return `<div class="thread" id="thread">${html}</div>`;
  }

  function composerMode(run) {
    if (ui.mode[run.id]) return ui.mode[run.id];
    if (isEnded(run)) return "closed";
    if (run.needs && run.needs.kind === "question") return "answer";
    if (run.needs && run.needs.kind === "approval") return "approve";
    return "message";
  }
  function defaultTo(run) {
    if (ui.to[run.id]) return ui.to[run.id];
    if (run.needs) return run.needs.from;
    const t = teamOf(run);
    return holder(run) || (t ? t.start : memberOrder(run)[0]);
  }
  function toPicker(run) {
    const to = defaultTo(run);
    const order = memberOrder(run);
    if (order.length < 2) return `<span class="to-btn" style="cursor:default"><span class="lab">To</span><span class="mk sm">${initial(to)}</span>${esc(to)}</span>`;
    const items = order.map((n) => `<button class="mi" data-to="${n}"><span class="ck">${n === to ? IC.check : ""}</span><span class="mk sm">${initial(n)}</span>${esc(n)}<span class="r">${esc(stateWord(run, n))}</span></button>`).join("");
    return `<div class="to-pick"><button class="to-btn" data-act="to-menu" aria-haspopup="menu" aria-expanded="${ui.toMenu}"><span class="lab">To</span><span class="mk sm">${initial(to)}</span>${esc(to)}${IC.down}</button>
      <div class="menu${ui.toMenu ? " open" : ""}" role="menu"><div class="mh">Send to</div>${items}</div></div>`;
  }
  function composerHTML(run) {
    const mode = composerMode(run);
    if (mode === "closed") {
      const text = run.status === "done" ? "The run is done. Read the change on " + (run.branch || "sous/" + run.id) + " in paradev or GitHub." : run.status === "failed" ? "The run failed. " + (run.reason || "") : "The run is stopped. Resume goes on where it stopped.";
      const btn = run.status === "stopped" || run.status === "interrupted" ? `<button class="btn" data-act="resume">${IC.play}Resume</button>` : "";
      return `<div class="composer"><div class="closed-bar"><span class="grow">${esc(text)}</span>${btn}</div></div>`;
    }
    if (mode === "answer") {
      const q = run.needs;
      return `<div class="composer">
        <div class="quote"><div class="quote-h">${ST.waiting}${who(q.from)} asks you</div><div class="quote-b">${esc(q.text)}</div></div>
        <div class="box"><textarea id="ta" rows="2" placeholder="Answer ${esc(q.from)}" aria-label="Answer"></textarea>
          <div class="box-bar"><button class="linkbtn" data-act="to-message">Message another member instead</button><span class="grow"></span><span class="hint">Enter sends</span><button class="btn ink sm" data-act="send-answer">Send answer</button></div></div>
      </div>`;
    }
    if (mode === "approve") {
      const q = run.needs;
      return `<div class="composer">
        <div class="quote"><div class="quote-h">${ST.waiting}${who(q.from)} asks for your approval</div><div class="quote-b">The draft is the last message above. Approve lets ${esc(q.from)} go on to post it. Send back returns it with your note.</div></div>
        <div class="box"><textarea id="ta" rows="2" placeholder="A note for ${esc(q.from)}, needed to send it back" aria-label="Note"></textarea>
          <div class="box-bar"><button class="linkbtn" data-act="to-message">Message instead</button><span class="grow"></span><button class="btn sm" data-act="send-back">Send back</button><button class="btn ink sm" data-act="approve">Approve</button></div></div>
      </div>`;
    }
    const back = run.needs ? `<button class="linkbtn" data-act="to-answer">${run.needs.kind === "question" ? "Back to the question" : "Back to the approval"}</button>` : "";
    return `<div class="composer">
      <div class="box"><textarea id="ta" rows="2" placeholder="Message ${esc(defaultTo(run))}" aria-label="Message"></textarea>
        <div class="box-bar">${toPicker(run)}${back}<span class="grow"></span><span class="hint">It arrives between turns</span><button class="btn ink sm" data-act="send">Send</button></div></div>
    </div>`;
  }

  function renderRun(r) {
    const run = runById(r.id);
    if (!run) return notFound();
    $("#main").innerHTML = mbar(run.title) + runHead(run) + `<div class="run-body" id="runbody">${threadHTML(run)}</div><div class="composer-wrap" id="composer">${composerHTML(run)}</div>`;
    const body = $("#runbody");
    body.scrollTop = body.scrollHeight;
  }
  function refreshRun(run, keepScroll) {
    const body = $("#runbody");
    const top = body ? body.scrollTop : 0;
    const atBottom = body ? body.scrollHeight - body.scrollTop - body.clientHeight < 8 : true;
    const draft = $("#ta") ? $("#ta").value : "";
    $("#main").innerHTML = mbar(run.title) + runHead(run) + `<div class="run-body" id="runbody">${threadHTML(run)}</div><div class="composer-wrap" id="composer">${composerHTML(run)}</div>`;
    const b2 = $("#runbody");
    b2.scrollTop = keepScroll && !atBottom ? top : b2.scrollHeight;
    if ($("#ta") && draft) $("#ta").value = draft;
  }

  // ---------- Join split button ----------
  function joinButton(run, name, size) {
    const st = memberState(run, name);
    const helper = helperOf(run, name);
    const canJoin = st !== "not started" && !(teamOf(run) && teamOf(run).members[name] && teamOf(run).members[name].builtin);
    const cls = size === "sm" ? "btn sm" : "btn";
    const label = st === "joined" ? "Open again" : "Join in " + ui.app;
    const items = S.openWith.map((o) => `<button class="mi" data-join-app="${esc(o.name)}" data-member="${esc(name)}" data-noopen="1"><span class="ck">${o.name === ui.app ? IC.check : ""}</span>${esc(o.name)}${o.name === ui.app ? '<span class="r">used last</span>' : ""}</button>`).join("");
    const cmd = S.joinCommand(run.id, name);
    return `<div class="split">
      <button class="${cls}" data-act="join" data-member="${esc(name)}" data-noopen="1" ${canJoin ? "" : "disabled"}>${IC.terminal}${esc(label)}</button>
      <button class="${cls} arrow" data-act="join-menu" aria-label="Open with" aria-haspopup="menu" aria-expanded="${ui.joinMenu}" ${canJoin ? "" : "disabled"}>${IC.down}</button>
      <div class="menu${ui.joinMenu && canJoin ? " open" : ""}" role="menu" id="joinmenu"><div class="mh">Open with</div>${items}<div class="sep"></div>
        <button class="mi cmd" data-act="copy" data-copy="${esc(cmd)}"><span style="display:flex;gap:8px;align-items:center">${IC.copy}<span class="cplabel">Copy command</span></span><span class="mono">${esc(cmd)}</span></button></div>
    </div>`;
  }

  // ---------- drawer ----------
  function openDrawer(spec, withMenu) {
    ui.drawer = spec;
    ui.joinMenu = !!withMenu;
    renderDrawer();
    const run = runById(spec.run);
    if (run && $("#runbody") && document.body.dataset.page === "run") {
      // refresh only the header strip, so the thread keeps its place
      const head = $(".run-head");
      if (head) head.outerHTML = runHead(run);
    }
  }
  function closeDrawer() {
    if (!ui.drawer) return;
    const run = runById(ui.drawer.run);
    ui.drawer = null; ui.joinMenu = false;
    renderDrawer();
    if (run && $(".run-head")) $(".run-head").outerHTML = runHead(run);
    const h = location.hash.split("/");
    if (h.length > 2 && h[0] === "#run") history.replaceState(null, "", h.slice(0, 2).join("/"));
  }
  function renderDrawer() {
    const d = $("#drawer");
    const spec = ui.drawer;
    document.body.classList.toggle("sheet", !!spec);
    if (!spec) { d.classList.remove("open"); d.setAttribute("aria-hidden", "true"); return; }
    const run = runById(spec.run);
    d.setAttribute("aria-hidden", "false");
    if (spec.notes) {
      d.innerHTML = `<div class="dr-head"><span class="mk lg sous">s</span><div class="grow"><div class="dr-name">Notes</div><div class="dr-sub mono">.sous/notes.md</div></div><button class="iconbtn" data-act="close-drawer" aria-label="Close">${IC.x}</button></div>
        <div class="dr-body"><div class="muted" style="margin-bottom:10px">The members share this file. Each one adds what it assumed or found.</div><div class="dr-text">${run.notes ? esc(run.notes) : '<span class="muted">No notes yet.</span>'}</div></div>`;
      d.classList.add("open");
      return;
    }
    const name = spec.member;
    const helper = teamOf(run) && teamOf(run).members[name] ? null : helperOf(run, name);
    const ms = membersOf(run);
    const m = ms[name] || {};
    const st = helper ? (helper.status === "done" ? "done" : "working") : memberState(run, name);
    let nowCls = "", nowText;
    if (st === "joined") { nowCls = "needs"; nowText = "You are in this session. The run waits for you to leave."; }
    else if (st === "asking") { nowCls = "needs"; nowText = m.now ? m.now.charAt(0).toUpperCase() + m.now.slice(1) : "Asks you"; }
    else if (st === "working") { nowCls = "running"; nowText = m.now ? m.now.charAt(0).toUpperCase() + m.now.slice(1) : "Working"; }
    else if (st === "done") nowText = helper ? "Done. Its result went to " + helper.startedBy + "." : "Done";
    else if (st === "idle") nowText = "Idle. It waits until a member hands it work.";
    else nowText = "Not started. It starts when a member hands it work.";
    const info = helper ? { agent: "plain session", runsOn: "Claude Code", model: "haiku", effort: "low" } : memberInfo(run, name);
    const last = helper ? helper.result : m.last;
    const agentLink = info.agent && agentBy(info.agent) ? `<a href="#agent/${esc(info.agent)}">${esc(info.agent)}</a>` : esc(info.agent);
    d.innerHTML = `<div class="dr-head"><span class="mk lg${helper ? " helper" : ""}">${initial(name)}</span><div class="grow"><div class="dr-name">${esc(name)}</div><div class="dr-sub">${helper ? "helper of " + esc(helper.startedBy) : run.single ? "the session of this run" : "member of this run"}</div></div><button class="iconbtn" data-act="close-drawer" aria-label="Close">${IC.x}</button></div>
      <div class="dr-body">
        <div class="dr-now ${nowCls}">${stateIcon(st)}<span>${esc(nowText)}</span></div>
        <div class="dr-actions"><button class="btn" data-act="message" data-member="${esc(name)}" data-noopen="1" ${helper || isEnded(run) ? "disabled" : ""}>${IC.send}Message</button>${joinButton(run, name)}</div>
        ${st === "joined" ? `<div class="joined-note">Leave the session in ${esc(ui.joined.app)} to give the turn back.</div>` : ""}
        <div class="dr-label">Last text</div>
        <div class="dr-text">${last ? esc(last) : '<span class="muted">Nothing yet.</span>'}</div>
        <div class="dr-label">Session</div>
        <dl class="kv"><dt>Agent</dt><dd>${agentLink}</dd><dt>Runs on</dt><dd>${esc(info.runsOn)}</dd><dt>Model</dt><dd>${esc(info.model)}</dd><dt>Effort</dt><dd>${esc(info.effort)}</dd>${info.fresh ? "<dt>Session</dt><dd>A fresh session each turn</dd>" : ""}</dl>
      </div>`;
    d.classList.add("open");
  }

  // ---------- team graph ----------
  function graphSVG(team, run, opts = {}) {
    const order = Object.keys(team.members);
    const NW = 136, NH = 54, GAP = 132, PX = 24;
    const idx = (n) => (n === "done" ? order.length : order.indexOf(n));
    const routes = team.routes.map((r) => Object.assign({}, r));
    if (run && run.needs && run.needs.kind === "question" && !routes.some((r) => r.from === run.needs.from && r.to === "person")) routes.push({ from: run.needs.from, to: "person", ask: true });
    if (run && run.needs) routes.forEach((r) => { if (r.to === "person" && r.from === run.needs.from) r.ask = true; });
    const toPerson = routes.filter((r) => r.to === "person");
    const back = routes.filter((r) => r.to !== "person" && idx(r.to) < idx(r.from)).sort((a, b) => (idx(a.from) - idx(a.to)) - (idx(b.from) - idx(b.to)));
    const helpers = run ? run.helpers || [] : [];
    const y0 = toPerson.length ? 92 : 20;
    const X = (i) => PX + i * (NW + GAP);
    const doneW = 80;
    const W = X(order.length) + doneW + PX;
    const laneY = (i) => y0 + NH + 24 + i * 24;
    const helperY = y0 + NH + 24 + Math.max(0, back.length - 1) * 24 + 34;
    const H = helpers.length ? helperY + 38 + 14 : y0 + NH + 24 + Math.max(0, back.length - 1) * 24 + 22;
    const cnt = (from, to) => {
      if (!run) return 0;
      let n = (run.thread || []).filter((m) => m.from === from && m.to === to && ["message", "question", "approval", "done", "answer"].includes(m.kind)).length;
      if (from === "setup" && membersOf(run).setup && membersOf(run).setup.state === "done") n += 1;
      return n;
    };
    const pill = (cx, cy, text, word) => {
      const w = Math.round(text.length * (word ? 6.2 : 6.4) + 14);
      return `<g class="pill${word ? " word" : ""}"><rect x="${cx - w / 2}" y="${cy - 9}" width="${w}" height="18" rx="4"/><text x="${cx}" y="${cy + 3.5}" text-anchor="middle">${esc(text)}</text></g>`;
    };
    const count = (cx, cy, n) => (n ? `<g class="cnt"><circle cx="${cx}" cy="${cy}" r="8"/><text x="${cx}" y="${cy + 3.5}" text-anchor="middle">${n}</text></g>` : "");
    const head = (x, y, dir) => {
      const p = { r: `${x},${y} ${x - 7},${y - 4} ${x - 7},${y + 4}`, l: `${x},${y} ${x + 7},${y - 4} ${x + 7},${y + 4}`, u: `${x},${y} ${x - 4},${y + 7} ${x + 4},${y + 7}`, d: `${x},${y} ${x - 4},${y - 7} ${x + 4},${y - 7}` }[dir];
      return `<polygon class="arrowhead" points="${p}"/>`;
    };
    let edges = "";
    const key = (r) => r.from + ">" + r.to;
    routes.forEach((r) => {
      const label = r.run || (r.approval ? "approval" : r.ask ? "question" : "");
      const n = cnt(r.from, r.to);
      const sel = ui.route === key(r) ? " sel" : "";
      const ask = r.ask && run && run.status === "waiting" ? " ask" : "";
      let d, extra = "", ah;
      if (r.to === "person") {
        const cx = X(idx(r.from)) + NW / 2;
        d = `M${cx} ${y0} L${cx} ${y0 - 40}`;
        ah = head(cx, y0 - 39, "u");
        if (label) extra += pill(cx + 10 + (label.length * 6.2 + 14) / 2, y0 - 20, label, !r.run);
      } else if (idx(r.to) > idx(r.from)) {
        const x1 = X(idx(r.from)) + NW, x2 = X(idx(r.to)), y = y0 + NH / 2;
        d = `M${x1} ${y} L${x2 - 1} ${y}`;
        ah = head(x2, y, "r");
        if (label) extra += pill((x1 + x2) / 2, y - 16, label, !r.run);
        extra += count(x2 - 22, y, n);
      } else {
        const li = back.indexOf(r);
        const xs = X(idx(r.from)) + NW * 0.4, xe = X(idx(r.to)) + NW * 0.6 + li * 14, ly = laneY(li);
        d = `M${xs} ${y0 + NH} L${xs} ${ly - 6} Q${xs} ${ly} ${xs - 6} ${ly} L${xe + 6} ${ly} Q${xe} ${ly} ${xe} ${ly - 6} L${xe} ${y0 + NH + 1}`;
        ah = head(xe, y0 + NH, "u");
        if (label) extra += pill((xs + xe) / 2, ly, label, !r.run);
        extra += count(xs - 22, ly, n);
      }
      edges += `<g class="edge${ask}${sel}" data-route="${esc(key(r))}"><path class="ln" d="${d}"/>${ah}<path class="hit" d="${d}"/>${extra}</g>`;
    });
    let nodes = "";
    const h = run ? holder(run) : null;
    order.forEach((n, i) => {
      const x = X(i), y = y0;
      const m = team.members[n];
      let sub, subCls = "", lit = false, icon = "";
      if (run) {
        const st = memberState(run, n);
        sub = stateWord(run, n);
        if (sub.length > 17) sub = st === "joined" ? "you are in it" : sub.slice(0, 16) + "...";
        if (st === "asking" || st === "joined") subCls = "needs";
        if (st === "working") subCls = "running";
        lit = n === h || st === "joined";
        icon = st === "not started" || st === "idle" ? "" : stateIcon(st);
      } else {
        sub = m.builtin ? "built in" : (m.model || "sonnet") + ", " + (m.effort || "medium");
      }
      const sel = ui.drawer && ui.drawer.member === n ? " sel" : "";
      nodes += `<g class="node${lit ? " lit" : ""}${sel}" data-member="${n}" ${run ? "" : `data-agent="${esc(m.agent)}"`}>
        <rect class="box" x="${x}" y="${y}" width="${NW}" height="${NH}" rx="8"/>
        <rect class="mkbox" x="${x + 10}" y="${y + 10}" width="20" height="20" rx="5"/><text class="mkt" x="${x + 20}" y="${y + 23.5}" text-anchor="middle">${initial(n)}</text>
        <text class="nm" x="${x + 38}" y="${y + 24}">${esc(n)}</text><text class="sub ${subCls}" x="${x + 38}" y="${y + 42}">${esc(sub)}</text>
        ${icon ? `<g transform="translate(${x + NW - 22} ${y + 12})">${icon.replace('class="st', 'width="14" height="14" class="st')}</g>` : ""}
      </g>`;
    });
    // done end
    const dx = X(order.length);
    nodes += `<g class="node end"><rect class="box" x="${dx}" y="${y0 + 8}" width="${doneW}" height="${NH - 16}" rx="${(NH - 16) / 2}"/><text class="nm" x="${dx + doneW / 2}" y="${y0 + NH / 2 + 4.5}" text-anchor="middle">done</text></g>`;
    // person end
    if (toPerson.length) {
      const cx = X(idx(toPerson[0].from)) + NW / 2;
      const waiting = run && run.status === "waiting";
      nodes += `<g class="node end"><rect class="box" x="${cx - 52}" y="12" width="104" height="40" rx="8"/><rect class="mkbox you" x="${cx - 42}" y="22" width="20" height="20" rx="5"/><text class="mkt you" x="${cx - 32}" y="35.5" text-anchor="middle" style="font-size:8.5px">You</text><text class="nm" x="${cx - 14}" y="36.5">you</text>${waiting ? `<circle cx="${cx + 36}" cy="32" r="4.5" fill="var(--needs)"/>` : ""}</g>`;
    }
    // helpers under the member that started them
    helpers.forEach((hp, k) => {
      const i = idx(hp.startedBy);
      const x = X(i) + 6 + k * 8, y = helperY;
      const lx = X(i) + 16;
      nodes += `<path class="hl" d="M${lx} ${y0 + NH} L${lx} ${y}"/>
        <g class="node helper" data-member="${esc(hp.name)}"><rect class="box" x="${x}" y="${y}" width="${NW - 12}" height="38" rx="7"/>
        <text class="nm" x="${x + 12}" y="${y + 16}" style="font-size:12px">${esc(hp.name)}</text><text class="sub" x="${x + 12}" y="${y + 30}">helper, ${esc(hp.status)}</text></g>`;
    });
    return `<svg class="graph" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Team graph">${edges}${nodes}</svg>`;
  }
  function routeInfo(team, run, keyStr) {
    if (!keyStr) return `<div class="muted">Click a member to open its panel, or an arrow to see its route.</div>`;
    const [from, to] = keyStr.split(">");
    const r = team.routes.find((x) => x.from === from && x.to === to) || { from, to, ask: true };
    const toName = to === "person" ? "you" : to;
    let last = null, n = 0;
    if (run) {
      (run.thread || []).forEach((m) => {
        if (m.from === from && m.to === to) {
          if (["message", "done", "question", "approval"].includes(m.kind)) n++;
          if (m.command) last = { out: m.command.output, passed: m.command.passed, took: m.command.took };
          if (m.kind === "failed") last = { out: m.output, passed: false };
        }
      });
      if (from === "setup") n = 1;
    }
    const what = r.run ? `<span class="mono">${esc(r.run)}</span> must pass for the handoff to go through.` : r.approval ? "You approve before the handoff goes through." : r.ask ? "A member may always ask you a question." : "No command. The handoff goes through at once.";
    return `<div class="route-info"><div class="rh">${IC.route}${esc(from)} to ${esc(toName)}</div>
      <dl class="kv"><dt>Gate</dt><dd>${what}</dd>${run ? `<dt>Taken</dt><dd>${n} ${n === 1 ? "time" : "times"}</dd>` : ""}
      ${last ? `<dt>Last run</dt><dd>${last.passed ? "passed" : '<span style="color:var(--fail)">failed</span>'}${last.took ? " in " + esc(last.took) : ""}</dd>` : ""}</dl>
      ${last ? `<pre class="out">${esc(last.out)}</pre>` : ""}</div>`;
  }
  function openOverlay(runId) {
    ui.overlay = runId;
    renderOverlay();
  }
  function renderOverlay() {
    const ov = $("#ov");
    if (!ui.overlay) { ov.classList.remove("open"); ov.setAttribute("aria-hidden", "true"); ov.innerHTML = ""; return; }
    const run = runById(ui.overlay);
    const team = teamOf(run);
    ov.innerHTML = `<div class="ov-panel" role="dialog" aria-label="Team">
      <div class="ov-head"><div class="grow"><div class="ov-title">Team</div><div class="muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(run.title)}</div></div><button class="iconbtn" data-act="close-ov" aria-label="Close">${IC.x}</button></div>
      <div class="ov-body">${graphSVG(team, run)}</div>
      <div class="ov-foot" id="ovfoot">${routeInfo(team, run, ui.route)}</div></div>`;
    ov.classList.add("open");
    ov.setAttribute("aria-hidden", "false");
  }
  function closeOverlay() { ui.overlay = null; ui.route = null; renderOverlay(); }

  // ---------- actions on a run ----------
  function send(run) {
    const ta = $("#ta");
    const text = ta && ta.value.trim();
    if (!text) { ta && ta.focus(); return; }
    const to = defaultTo(run);
    run.thread.push({ kind: "mine", from: "person", to, at: 0, text });
    refreshRun(run);
    renderSide(parse());
  }
  function answer(run, text) {
    const q = run.needs;
    run.thread.push({ kind: "answer", from: "person", to: q.from, at: 0, text, tag: "answer" });
    run.needs = null;
    run.status = "running";
    const m = membersOf(run)[q.from];
    m.state = "working"; m.now = "reading your answer";
    delete ui.mode[run.id];
  }
  function approve(run) {
    const q = run.needs;
    run.thread.push({ kind: "sys", at: 0, text: "You approved the draft. " + q.from + " goes on." });
    run.needs = null; run.status = "running";
    const m = membersOf(run)[q.from]; m.state = "working"; m.now = "running scripts/post-release.sh";
    delete ui.mode[run.id];
  }
  function sendBack(run, note) {
    const q = run.needs;
    run.thread.push({ kind: "answer", from: "person", to: q.from, at: 0, text: note, tag: "sent back" });
    run.needs = null; run.status = "running";
    const m = membersOf(run)[q.from]; m.state = "working"; m.now = "reworking the draft";
    delete ui.mode[run.id];
  }
  function join(run, member, app) {
    if (app) ui.app = app;
    ui.joined = { run: run.id, member, app: ui.app };
    ui.joinMenu = false;
    renderAll();
  }

  // ---------- home ----------
  function renderHome() {
    const g = groups();
    const q = runById("r-7k2m"), a = runById("r-2b7e");
    const askBlocks = g.needs.map((run) => {
      const n = run.needs;
      const head = `<div class="ask-h">${ST.waiting}<a href="#run/${run.id}">${esc(run.title)}</a><span class="grow"></span><span class="muted">${esc(run.project)}</span><span class="muted">${ago(n.at)}</span></div>`;
      if (n.kind === "question") {
        return `<div class="ask">${head}<div class="ask-from"><span class="mk" data-member="${n.from}" data-run="${run.id}">${initial(n.from)}</span><span><b style="font-weight:500">${esc(n.from)}</b> <span class="lab">asks you</span></span></div>
          <div class="ask-b">${esc(n.text)}</div>
          <div class="box"><textarea id="ta-${run.id}" rows="2" placeholder="Answer ${esc(n.from)}" aria-label="Answer"></textarea><div class="box-bar"><a class="linkbtn" href="#run/${run.id}">Open the thread</a><span class="grow"></span><button class="btn ink sm" data-act="home-answer" data-run="${run.id}">Send answer</button></div></div></div>`;
      }
      return `<div class="ask">${head}<div class="ask-from"><span class="mk">${initial(n.from)}</span><span><b style="font-weight:500">${esc(n.from)}</b> <span class="lab">asks for your approval</span></span></div>
        <div class="ask-b"><div class="draft">${esc(n.text)}</div></div>
        <div class="box"><textarea id="ta-${run.id}" rows="1" placeholder="A note, needed to send it back" aria-label="Note"></textarea><div class="box-bar"><a class="linkbtn" href="#run/${run.id}">Open the thread</a><span class="grow"></span><button class="btn sm" data-act="home-sendback" data-run="${run.id}">Send back</button><button class="btn ink sm" data-act="home-approve" data-run="${run.id}">Approve</button></div></div></div>`;
    }).join("");
    const doneAsks = Object.keys(ui.homeDone).map((id) => `<div class="ask"><div class="ask-h">${ST.running}<a href="#run/${id}">${esc(runById(id).title)}</a><span class="grow"></span></div><div class="done-line">${IC.check}${esc(ui.homeDone[id])}</div></div>`).join("");
    const hrow = (run) => {
      const [w, t] = preview(run);
      return `<a class="hrow" href="#run/${run.id}">${runIcon(run)}<div style="min-width:0"><div class="t">${esc(run.title)}</div><div class="pv">${w ? `<b>${esc(w)}:</b> ` : ""}${esc(t)}</div></div><div class="rt"><span class="time">${ago(lastAt(run))}</span>${stackFor(run)}</div></a>`;
    };
    $("#main").innerHTML = mbar("Home") + `<div class="page-scroll"><div class="page">
      <h1 class="title">Home</h1>
      <p class="lede">${g.needs.length ? `${g.needs.length} runs wait for you. ` : "Nothing waits for you. "}${g.running.length} running, ${g.finished.length} finished today.</p>
      <h2 class="sec needs">Needs you <span class="n">${g.needs.length}</span></h2>
      ${askBlocks || '<div class="muted">Nothing waits for you.</div>'}${doneAsks}
      <h2 class="sec">Running <span class="n">${g.running.length}</span></h2>
      <div class="list">${g.running.map(hrow).join("")}</div>
      <h2 class="sec">Finished <span class="n">${g.finished.length}</span></h2>
      <div class="list">${g.finished.map(hrow).join("")}</div>
    </div></div>`;
  }

  // ---------- start ----------
  function renderStart() {
    const size = ui.startSize;
    const seg = [["prompt", "One session"], ["team", "A team of agents"], ["workflow", "A workflow"]].map(([k, l]) => `<button class="${k === size ? "on" : ""}" data-size="${k}">${l}</button>`).join("");
    let body = "", cmd = "";
    if (size === "prompt") {
      body = `<div class="field"><label for="p">Prompt</label><textarea class="ta" id="p" placeholder="Fix the failing date test."></textarea><div class="help">One session works on it in a new worktree and hands to done when it finishes.</div></div>
        <div class="field"><label for="ag">Agent</label><select class="sel" id="ag"><option>None, a plain session</option>${S.agents.map((a) => `<option>${esc(a.name)}</option>`).join("")}</select></div>`;
      cmd = 'sous run "Fix the failing date test."';
    } else if (size === "team") {
      const chips = ui.chain.map((n, i) => `<span class="chip"><span class="mk sm">${initial(n)}</span>${esc(n)}<span class="x" data-unchain="${i}" title="Remove">${IC.x}</span></span>`).join(IC.arrow);
      body = `<div class="field"><span class="lab">Agents, in order</span><div class="chain">${chips}${IC.arrow}<span class="chip end">done</span>
          <select class="sel" id="addag" style="width:auto;height:28px"><option value="">Add an agent</option>${S.agents.map((a) => `<option>${esc(a.name)}</option>`).join("")}</select></div>
          <div class="help">Each agent hands to the next. The last one hands to done.</div></div>
        <div class="field"><label for="p">Prompt</label><textarea class="ta" id="p" placeholder="Show the queue position in sous status."></textarea></div>`;
      cmd = `sous run --team ${ui.chain.join(",")} "<prompt>"`;
    } else {
      const wf = wfBy(ui.startWorkflow);
      body = `<div class="field"><label for="wf">Workflow</label><select class="sel" id="wf">${S.workflows.map((w) => `<option${w.name === wf.name ? " selected" : ""}>${esc(w.name)}</option>`).join("")}</select><div class="help">${esc(wf.description)}</div></div>
        <div class="inputs-grid">${wf.inputs.map((i) => `<div class="field"><label for="in-${i.name}">${esc(i.name)}${i.required ? "" : ' <span class="muted" style="font-weight:400">optional</span>'}</label><input class="inp${i.default ? " mono" : ""}" id="in-${i.name}" ${i.default ? `value="${esc(i.default)}"` : `placeholder="${esc(i.description)}"`}><div class="help">${esc(i.description)}</div></div>`).join("")}</div>`;
      cmd = `sous run ${wf.name} ${wf.inputs.filter((i) => i.required).map((i) => `--${i.name} <${i.name}>`).join(" ")}`;
    }
    $("#main").innerHTML = mbar("Start a run") + `<div class="page-scroll"><div class="page" style="max-width:680px">
      <h1 class="title">Start a run</h1>
      <p class="lede">It runs in the background. It shows in the sidebar, and comes to Needs you when it asks something.</p>
      <div class="field"><span class="lab">What to start</span><div class="seg" role="tablist">${seg}</div></div>
      <div class="field"><label for="proj">Project</label><select class="sel" id="proj">${S.projects.map((p) => `<option>${esc(p)}</option>`).join("")}</select><div class="help mono">~/code/billing-api</div></div>
      ${body}
      <div class="form-foot"><button class="btn ink" data-act="noop">${IC.play}Start</button><span class="cmdline">or <code>${esc(cmd)}</code></span></div>
    </div></div>`;
  }

  // ---------- build pages ----------
  function crumbs(...parts) { return `<div class="crumbs">${parts.map((p) => (p[1] ? `<a href="${p[1]}">${esc(p[0])}</a>` : `<span>${esc(p[0])}</span>`)).join("<span>/</span>")}</div>`; }
  const editBtn = (what) => `<button class="btn" disabled title="Editing from the page comes later">${IC.edit}${what}</button>`;
  function page(title, inner, wide) { $("#main").innerHTML = mbar(title) + `<div class="page-scroll"><div class="page"${wide ? ' style="max-width:1080px"' : ""}>${inner}</div></div>`; }

  function renderWorkflows() {
    page("Workflows", `${crumbs(["Build"], ["Workflows"])}<div class="title-row"><div class="grow"><h1 class="title">Workflows</h1><p class="lede">Teams saved as files. A project's own, then the ones in your home folder.</p></div>${editBtn("New workflow")}</div>
      <h2 class="sec">All <span class="n">${S.workflows.length}</span></h2>
      <div class="list">${S.workflows.map((w) => `<a class="lrow" href="#workflow/${w.name}"><div style="min-width:0"><div class="nm">${esc(w.name)}</div><div class="ds">${esc(w.description)}</div></div><div class="rt">${w.check === "ok" ? "" : '<span style="color:var(--needs-text)">1 warning</span><br>'}${esc(w.project || "home folder")}</div></a>`).join("")}</div>`);
  }
  function renderWorkflow(name) {
    const w = wfBy(name);
    if (!w) return notFound();
    const team = w.teamOf ? runById(w.teamOf).team : null;
    const lastRuns = w.lastRuns.map(runById).filter(Boolean);
    const graph = team ? `<div class="graph-box joined">${graphSVG(team, null)}</div><div class="graph-foot" id="wffoot">${routeInfo(team, null, ui.route)}</div>` : `<div class="prose muted">This workflow names no team. It runs as one session.</div>`;
    page(w.name, `${crumbs(["Build"], ["Workflows", "#workflows"], [w.name])}
      <div class="title-row"><div class="grow"><h1 class="title">${esc(w.name)}</h1><p class="lede">${esc(w.description)}</p></div>${editBtn("Edit")}</div>
      <div class="meta"><span class="mono">${esc(w.file)}</span><span>${w.place === "worktree" ? "works in a new worktree" : "works in the project folder"}</span><span>${esc(w.project || "any project")}</span></div>
      <h2 class="sec">Team</h2>${graph}
      <h2 class="sec">Brief</h2><div class="prose">${esc(w.brief || "")}</div>
      <h2 class="sec">Start it</h2>
      <div class="inputs-grid">${w.inputs.map((i) => `<div class="field" style="margin-top:0;margin-bottom:12px"><label for="wi-${i.name}">${esc(i.name)}${i.required ? "" : ' <span class="muted" style="font-weight:400">optional</span>'}</label><input class="inp${i.default ? " mono" : ""}" id="wi-${i.name}" ${i.default ? `value="${esc(i.default)}"` : `placeholder="${esc(i.description)}"`}><div class="help">${esc(i.description)}</div></div>`).join("")}</div>
      <div class="form-foot" style="margin-top:8px"><button class="btn ink" data-act="noop">${IC.play}Start</button><span class="cmdline">or <code>sous run ${esc(w.name)} ${w.inputs.filter((i) => i.required).map((i) => `--${i.name} &lt;${i.name}&gt;`).join(" ")}</code></span></div>
      <h2 class="sec">Check</h2>
      ${w.check === "ok" ? `<div class="check-ok">${ST.passed}<span><span class="mono">sous check ${esc(w.name)}</span> found no problem.</span></div>` : `<div class="check-warn">${ST.waiting}<span>${esc(w.check)}</span></div>`}
      <h2 class="sec">Source</h2><div class="code"><div class="code-h"><span class="mono">${esc(w.file)}</span><button class="iconbtn" data-act="noop" aria-label="Copy">${IC.copy}</button></div><pre>${esc(w.source || "---\n...\n---")}</pre></div>
      <h2 class="sec">Last runs <span class="n">${lastRuns.length}</span></h2>
      ${lastRuns.length ? `<div class="list">${lastRuns.map((run) => { const [wh, t] = preview(run); return `<a class="hrow" href="#run/${run.id}">${runIcon(run)}<div style="min-width:0"><div class="t">${esc(run.title)}</div><div class="pv">${wh ? `<b>${esc(wh)}:</b> ` : ""}${esc(t)}</div></div><div class="rt"><span class="time">${ago(lastAt(run))}</span></div></a>`; }).join("")}</div>` : '<div class="muted">No runs yet.</div>'}`, true);
  }
  function renderAgents() {
    page("Agents", `${crumbs(["Build"], ["Agents"])}<div class="title-row"><div class="grow"><h1 class="title">Agents</h1><p class="lede">Each agent is a file: its instructions, model, effort, tools, skills and MCP servers.</p></div>${editBtn("New agent")}</div>
      <h2 class="sec">All <span class="n">${S.agents.length}</span></h2>
      <div class="list">${S.agents.map((a) => `<a class="lrow" href="#agent/${a.name}"><div style="min-width:0"><div class="nm">${esc(a.name)}</div><div class="ds">${esc(a.description)}</div></div><div class="rt">${esc(a.runsOn)}, ${esc(a.model)}</div></a>`).join("")}</div>`);
  }
  function renderAgent(name) {
    const a = agentBy(name);
    if (!a) return notFound();
    const skills = Array.isArray(a.skills) ? (a.skills.length ? a.skills.map((s) => `<a href="#skill/${s}">${esc(s)}</a>`).join(", ") : "none") : esc(a.skills);
    const mcp = a.mcp.length ? a.mcp.map((s) => `<a href="#mcp/${s}">${esc(s)}</a>`).join(", ") : "none";
    page(a.name, `${crumbs(["Build"], ["Agents", "#agents"], [a.name])}
      <div class="title-row"><div class="grow"><h1 class="title">${esc(a.name)}</h1><p class="lede">${esc(a.description)}</p></div>${editBtn("Edit")}</div>
      <h2 class="sec">The unit</h2>
      <dl class="facts"><dt>Runs on</dt><dd>${esc(a.runsOn)}</dd><dt>Model</dt><dd>${esc(a.model)}</dd><dt>Effort</dt><dd>${esc(a.effort)}</dd><dt>Tools</dt><dd>${a.tools === "all" ? "all" : `<span class="mono">${esc(a.tools)}</span>`}</dd><dt>Skills</dt><dd>${skills}</dd><dt>MCP servers</dt><dd>${mcp}</dd><dt>File</dt><dd class="mono">${esc(a.file)}</dd></dl>
      <h2 class="sec">Instructions</h2><div class="code"><div class="code-h"><span>The body of the file</span></div><pre style="font-family:var(--sans);font-size:13px;line-height:1.55">${esc(a.body)}</pre></div>
      <h2 class="sec">Used by <span class="n">${a.usedBy.length}</span></h2>
      ${a.usedBy.length ? `<div class="list">${a.usedBy.map((w) => `<a class="lrow" href="#workflow/${w}"><div><div class="nm">${esc(w)}</div><div class="ds">${esc(wfBy(w).description)}</div></div><div class="rt">workflow</div></a>`).join("")}</div>` : '<div class="muted">No workflow uses it. A run can still name it in a team.</div>'}`);
  }
  function renderSkills() {
    page("Skills", `${crumbs(["Build"], ["Skills"])}<h1 class="title">Skills</h1><p class="lede">An agent gets the skills its file lists, or all of them when it lists none.</p>
      <h2 class="sec">All <span class="n">${S.skills.length}</span></h2>
      <div class="list">${S.skills.map((s) => `<a class="lrow" href="#skill/${s.name}"><div style="min-width:0"><div class="nm">${esc(s.name)}</div><div class="ds">${esc(s.description)}</div></div><div class="rt">${s.usedBy.length ? "used by " + esc(s.usedBy.join(", ")) : "unused"}</div></a>`).join("")}</div>`);
  }
  function renderSkill(name) {
    const s = S.skills.find((x) => x.name === name);
    if (!s) return notFound();
    page(s.name, `${crumbs(["Build"], ["Skills", "#skills"], [s.name])}<div class="title-row"><div class="grow"><h1 class="title">${esc(s.name)}</h1><p class="lede">${esc(s.description)}</p></div>${editBtn("Edit")}</div>
      <h2 class="sec">Details</h2><dl class="facts"><dt>File</dt><dd class="mono">${esc(s.file)}</dd><dt>Used by</dt><dd>${s.usedBy.length ? s.usedBy.map((a) => `<a href="#agent/${a}">${esc(a)}</a>`).join(", ") : "no agent names it"}</dd></dl>`);
  }
  function renderMcps() {
    page("MCP servers", `${crumbs(["Build"], ["MCP servers"])}<h1 class="title">MCP servers</h1><p class="lede">The servers your agents can call, as Claude Code and Codex see them.</p>
      <h2 class="sec">All <span class="n">${S.mcp.length}</span></h2>
      <div class="list">${S.mcp.map((m) => `<a class="lrow" href="#mcp/${m.name}"><div style="min-width:0"><div class="nm">${esc(m.name)}</div><div class="ds mono">${esc(m.where)}</div></div><div class="rt">${m.tools} tools, ${esc(m.scope)}</div></a>`).join("")}</div>`);
  }
  function renderMcp(name) {
    const m = S.mcp.find((x) => x.name === name);
    if (!m) return notFound();
    const env = m.env ? Object.entries(m.env).map(([k, v]) => `<span class="mono">${esc(k)}=${esc(v)}</span>`).join("<br>") : "none";
    page(m.name, `${crumbs(["Build"], ["MCP servers", "#mcp"], [m.name])}<div class="title-row"><div class="grow"><h1 class="title">${esc(m.name)}</h1></div>${editBtn("Edit")}</div>
      <h2 class="sec">Details</h2><dl class="facts"><dt>Kind</dt><dd>${esc(m.kind)}</dd><dt>Address</dt><dd class="mono">${esc(m.where)}</dd><dt>Scope</dt><dd>${esc(m.scope)}</dd><dt>Tools</dt><dd>${m.tools}</dd><dt>Secrets</dt><dd>${env}</dd><dt>Used by</dt><dd>${m.usedBy.length ? m.usedBy.map((a) => `<a href="#agent/${a}">${esc(a)}</a>`).join(", ") : "no agent names it"}</dd></dl>`);
  }
  function notFound() { page("Not found", `<h1 class="title">Not found</h1><p class="lede"><a href="#home">Go home</a></p>`); }
  function mbar(title) { return `<div class="mbar"><a href="#home" aria-label="Back to the list">${IC.left}</a><span class="t">${esc(title)}</span></div>`; }

  // ---------- router ----------
  function parse() {
    const h = (location.hash || "#home").slice(1);
    const p = h.split("/");
    const build = { workflows: "workflows", workflow: "workflows", agents: "agents", agent: "agents", skills: "skills", skill: "skills", mcp: "mcp" }[p[0]];
    return { name: p[0] || "home", id: p[1], member: p[2], build };
  }
  function renderAll() {
    const r = parse();
    document.body.dataset.page = r.name;
    document.body.classList.toggle("at-list", r.name === "home");
    renderSide(r);
    switch (r.name) {
      case "run": renderRun(r); break;
      case "start": renderStart(); break;
      case "workflows": renderWorkflows(); break;
      case "workflow": renderWorkflow(r.id); break;
      case "agents": renderAgents(); break;
      case "agent": renderAgent(r.id); break;
      case "skills": renderSkills(); break;
      case "skill": renderSkill(r.id); break;
      case "mcp": r.id ? renderMcp(r.id) : renderMcps(); break;
      default: renderHome();
    }
    renderDrawer();
    renderOverlay();
    renderMock();
  }
  function onHash() {
    const r = parse();
    ui.toMenu = false;
    ui.overlay = null; ui.route = null;
    if (r.name === "run" && r.member) { ui.drawer = { run: r.id, member: r.member }; ui.joinMenu = true; }
    else { ui.drawer = null; ui.joinMenu = false; }
    renderAll();
    $("#main").focus && $("#main").scrollTo && $("#main").scrollTo(0, 0);
  }
  window.addEventListener("hashchange", onHash);

  // ---------- clicks ----------
  document.addEventListener("click", (e) => {
    const t = e.target;
    const r = parse();
    const run = r.name === "run" ? runById(r.id) : ui.drawer ? runById(ui.drawer.run) : null;

    // close menus when clicking outside them
    if (ui.joinMenu && !t.closest(".split")) { ui.joinMenu = false; const m = $("#joinmenu"); if (m) m.classList.remove("open"); }
    if (ui.toMenu && !t.closest(".to-pick")) { ui.toMenu = false; const m = $(".to-pick .menu"); if (m) m.classList.remove("open"); }

    const size = t.closest("[data-size]");
    if (size) { ui.startSize = size.dataset.size; renderStart(); return; }
    const unchain = t.closest("[data-unchain]");
    if (unchain) { ui.chain.splice(+unchain.dataset.unchain, 1); renderStart(); return; }
    const out = t.closest("[data-out]");
    if (out && run) { const i = +out.dataset.out; ui.outputs.has(i) ? ui.outputs.delete(i) : ui.outputs.add(i); const b = $("#runbody"); const top = b.scrollTop; $("#runbody").innerHTML = threadHTML(run); $("#runbody").scrollTop = top; return; }
    const toItem = t.closest("[data-to]");
    if (toItem && run) { ui.to[run.id] = toItem.dataset.to; ui.toMenu = false; const draft = $("#ta").value; $("#composer").innerHTML = composerHTML(run); $("#ta").value = draft; $("#ta").focus(); return; }
    const appItem = t.closest("[data-join-app]");
    if (appItem && run) { join(run, appItem.dataset.member, appItem.dataset.joinApp); return; }
    const routeEl = t.closest("[data-route]");
    if (routeEl) {
      ui.route = routeEl.dataset.route;
      if (ui.overlay) renderOverlay();
      else if (r.name === "workflow") { const w = wfBy(r.id); const team = runById(w.teamOf).team; $(".graph-box").innerHTML = graphSVG(team, null); $("#wffoot").innerHTML = routeInfo(team, null, ui.route); }
      return;
    }

    const act = t.closest("[data-act]");
    if (act && !act.disabled) {
      const a = act.dataset.act;
      if (a === "team" && run) { openOverlay(run.id); return; }
      if (a === "close-ov") { closeOverlay(); return; }
      if (a === "notes" && run) { openDrawer({ run: run.id, notes: true }); return; }
      if (a === "close-drawer") { closeDrawer(); return; }
      if (a === "join-menu") { ui.joinMenu = !ui.joinMenu; const m = act.parentElement.querySelector(".menu"); m.classList.toggle("open", ui.joinMenu); act.setAttribute("aria-expanded", ui.joinMenu); return; }
      if (a === "join" && run) { join(run, act.dataset.member); return; }
      if (a === "copy") {
        try { navigator.clipboard && navigator.clipboard.writeText(act.dataset.copy).catch(() => {}); } catch (err) { /* file:// may refuse */ }
        const l = act.querySelector(".cplabel"); if (l) { l.textContent = "Copied"; setTimeout(() => { l.textContent = "Copy command"; }, 1200); }
        return;
      }
      if (a === "message" && run) {
        ui.to[run.id] = act.dataset.member; ui.mode[run.id] = "message";
        closeDrawer();
        $("#composer").innerHTML = composerHTML(run);
        $("#ta").focus();
        return;
      }
      if (a === "to-menu") { ui.toMenu = !ui.toMenu; act.nextElementSibling.classList.toggle("open", ui.toMenu); act.setAttribute("aria-expanded", ui.toMenu); return; }
      if (a === "to-message" && run) { ui.mode[run.id] = "message"; if (!ui.to[run.id]) ui.to[run.id] = run.needs.from; $("#composer").innerHTML = composerHTML(run); $("#ta").focus(); return; }
      if (a === "to-answer" && run) { delete ui.mode[run.id]; $("#composer").innerHTML = composerHTML(run); $("#ta").focus(); return; }
      if (a === "send" && run) { send(run); return; }
      if (a === "send-answer" && run) { const v = $("#ta").value.trim(); if (!v) { $("#ta").focus(); return; } answer(run, v); refreshRun(run); renderSide(parse()); renderDrawer(); return; }
      if (a === "approve" && run) { approve(run); refreshRun(run); renderSide(parse()); return; }
      if (a === "send-back" && run) { const v = $("#ta").value.trim(); if (!v) { $("#ta").placeholder = "Write what to change, then Send back"; $("#ta").focus(); return; } sendBack(run, v); refreshRun(run); renderSide(parse()); return; }
      if (a === "home-answer") { const hr = runById(act.dataset.run); const v = $("#ta-" + hr.id).value.trim(); if (!v) { $("#ta-" + hr.id).focus(); return; } answer(hr, v); ui.homeDone[hr.id] = "You answered " + hr.thread[hr.thread.length - 1].to + ". It goes on."; renderAll(); return; }
      if (a === "home-approve") { const hr = runById(act.dataset.run); approve(hr); ui.homeDone[hr.id] = "You approved. writer goes on to post it."; renderAll(); return; }
      if (a === "home-sendback") { const hr = runById(act.dataset.run); const el = $("#ta-" + hr.id); const v = el.value.trim(); if (!v) { el.placeholder = "Write what to change, then Send back"; el.focus(); return; } sendBack(hr, v); ui.homeDone[hr.id] = "You sent it back to writer with your note."; renderAll(); return; }
      if (a === "stop" && run) { run.status = "stopped"; Object.values(membersOf(run)).forEach((m) => { if (m.state === "working" || m.state === "asking") m.state = "idle"; }); run.needs = null; run.thread.push({ kind: "sys", at: 0, text: "You stopped the run. The sessions are kept." }); ui.joined = null; delete ui.mode[run.id]; renderAll(); return; }
      if (a === "resume" && run) { run.status = "running"; const n = holderAfterResume(run); membersOf(run)[n].state = "working"; membersOf(run)[n].now = "going on where it stopped"; run.thread.push({ kind: "sys", at: 0, text: "You resumed the run." }); renderAll(); return; }
      if (a === "leave") { ui.joined = null; renderAll(); return; }
      if (a === "theme") { setTheme(act.dataset.theme); return; }
      if (a === "mock") { $("#mockctl").classList.toggle("open"); return; }
      if (a === "noop") return;
    }

    const mem = t.closest("[data-member]");
    if (mem && !mem.dataset.noopen) {
      const runId = mem.dataset.run || (run && run.id);
      const target = runById(runId);
      if (!target) return;
      const name = mem.dataset.member;
      if (!(membersOf(target)[name] || helperOf(target, name))) return;
      if (mem.dataset.run && r.name !== "run") { location.hash = `#run/${runId}/${name}`; return; }
      history.replaceState(null, "", `#run/${runId}/${name}`);
      openDrawer({ run: runId, member: name }, false);
      if (ui.overlay) renderOverlay();
      return;
    }
    const agentNode = t.closest("[data-agent]");
    if (agentNode && r.name === "workflow") { location.hash = "#agent/" + agentNode.dataset.agent; return; }
    if (t.id === "scrim") { closeDrawer(); }
  });
  function holderAfterResume(run) { const t = teamOf(run); return t ? t.start : memberOrder(run)[0]; }

  document.addEventListener("change", (e) => {
    if (e.target.id === "wf") { ui.startWorkflow = e.target.value; renderStart(); }
    if (e.target.id === "addag" && e.target.value) { ui.chain.push(e.target.value); renderStart(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (ui.joinMenu) { ui.joinMenu = false; const m = $("#joinmenu"); if (m) m.classList.remove("open"); return; }
      if (ui.toMenu) { ui.toMenu = false; const m = $(".to-pick .menu"); if (m) m.classList.remove("open"); return; }
      if (ui.drawer) { closeDrawer(); if (ui.overlay) renderOverlay(); return; }
      if (ui.route && ui.overlay) { ui.route = null; renderOverlay(); return; }
      if (ui.overlay) { closeOverlay(); return; }
      $("#mockctl").classList.remove("open");
    }
    if (e.key === "Enter" && !e.shiftKey && e.target.id === "ta") {
      e.preventDefault();
      const run = runById(parse().id);
      if (!run) return;
      const mode = composerMode(run);
      const btn = mode === "answer" ? '[data-act="send-answer"]' : mode === "message" ? '[data-act="send"]' : null;
      if (btn) $(btn).click();
    }
  });
  $("#ov").addEventListener("click", (e) => { if (e.target.id === "ov") closeOverlay(); });

  // ---------- mock control ----------
  function theme() { return document.documentElement.dataset.theme || "system"; }
  function setTheme(v) {
    if (v === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v;
    try { localStorage.setItem("c-chat-theme", v); } catch (err) { /* ignore */ }
    renderMock();
  }
  function renderMock() {
    const open = $("#mockctl").classList.contains("open");
    const links = [["#home", "home"], ["#run/r-7k2m", "run r-7k2m, question"], ["#run/r-7k2m/reviewer", "r-7k2m, reviewer + Join menu"], ["#run/r-3f9a", "run r-3f9a, running"], ["#run/r-2b7e", "run r-2b7e, approval"], ["#run/r-8c1d", "run r-8c1d, one session"], ["#run/r-9d4c", "run r-9d4c, finished"], ["#start", "start"], ["#workflow/implement-ticket", "workflow implement-ticket"], ["#agent/implementer", "agent implementer"], ["#skills", "skills"], ["#skill/writing-tests", "skill writing-tests"], ["#mcp", "mcp"], ["#mcp/linear", "mcp linear"]];
    const th = theme();
    $("#mockctl").innerHTML = `<div class="panel"><div class="hd">mock: proposal C, chat with the team</div>${links.map(([h, l]) => `<a href="${h}">${l}</a>`).join("")}
      <div class="hd">theme</div><div class="th">${["light", "dark", "system"].map((x) => `<button data-act="theme" data-theme="${x}" class="${x === th ? "on" : ""}">${x}</button>`).join("")}</div>
      ${ui.joined ? `<div class="hd">joined session</div><a href="javascript:void 0" data-act="leave">leave ${esc(ui.joined.member)}'s session</a>` : ""}
      <div class="hd">all proposals</div><a href="../index.html">../index.html</a></div><span class="pill" data-act="mock">mock ${open ? "close" : "screens"}</span>`;
    if (open) $("#mockctl").classList.add("open");
  }
  try { const saved = localStorage.getItem("c-chat-theme"); if (saved && saved !== "system") document.documentElement.dataset.theme = saved; } catch (err) { /* ignore */ }

  onHash();
})();
