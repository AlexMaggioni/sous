// Proposal a-rail: rail and list. A static mock: plain JavaScript, hash routes, sample data from
// window.SOUS. Nothing runs; sending a message or an answer only changes the data in memory.
(function () {
  "use strict";
  var S = window.SOUS;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  };

  // ---------- Icons ----------
  var sv = function (d, sw, vb) {
    return '<svg viewBox="0 0 ' + (vb || 20) + " " + (vb || 20) + '" fill="none" stroke="currentColor" stroke-width="' + (sw || 1.5) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  };
  var I = {
    home: sv('<path d="M3.5 9 10 3.5 16.5 9v7a.8.8 0 0 1-.8.8H12.3v-4.6H7.7v4.6H4.3a.8.8 0 0 1-.8-.8z"/>'),
    runs: sv('<circle cx="10" cy="10" r="7"/><path d="M8.5 7.2v5.6l4.3-2.8z"/>'),
    start: sv('<circle cx="10" cy="10" r="7"/><path d="M10 6.8v6.4M6.8 10h6.4"/>'),
    workflows: sv('<rect x="7.2" y="2.8" width="5.6" height="4.4" rx="1.2"/><rect x="2.8" y="12.8" width="5.6" height="4.4" rx="1.2"/><rect x="11.6" y="12.8" width="5.6" height="4.4" rx="1.2"/><path d="M10 7.2v2.8M5.6 12.8v-1.4a1.4 1.4 0 0 1 1.4-1.4h6a1.4 1.4 0 0 1 1.4 1.4v1.4"/>'),
    agents: sv('<rect x="4" y="6.2" width="12" height="9.8" rx="2.6"/><path d="M10 6.2V3.6"/><circle cx="10" cy="3.2" r=".6" fill="currentColor"/><path d="M7.6 10.6v.6M12.4 10.6v.6"/>'),
    skills: sv('<path d="M4.5 4.4A1.4 1.4 0 0 1 5.9 3h9.6v11.6H5.9a1.4 1.4 0 0 0-1.4 1.4z"/><path d="M4.5 16a1.4 1.4 0 0 0 1.4 1.4h9.6v-2.8"/><path d="M8 7h4.4"/>'),
    mcp: sv('<path d="M7.2 2.8v3.4M12.8 2.8v3.4"/><path d="M5 6.2h10v3a5 5 0 0 1-10 0z"/><path d="M10 14.2v3"/>'),
    menu: sv('<path d="M3.5 6h13M3.5 10h13M3.5 14h13"/>'),
    search: sv('<circle cx="8.8" cy="8.8" r="5"/><path d="m12.6 12.6 3.6 3.6"/>'),
    more: sv('<circle cx="5" cy="10" r=".9" fill="currentColor"/><circle cx="10" cy="10" r=".9" fill="currentColor"/><circle cx="15" cy="10" r=".9" fill="currentColor"/>'),
    x: sv('<path d="m5.5 5.5 9 9M14.5 5.5l-9 9"/>', 1.6),
    chevD: sv('<path d="m5.5 8 4.5 4.5L14.5 8"/>', 1.6),
    copy: sv('<rect x="7" y="7" width="9.5" height="9.5" rx="1.8"/><path d="M13 7V5.3a1.8 1.8 0 0 0-1.8-1.8H5.3a1.8 1.8 0 0 0-1.8 1.8v5.9A1.8 1.8 0 0 0 5.3 13H7"/>'),
    stop: sv('<rect x="5.5" y="5.5" width="9" height="9" rx="1.4"/>'),
    term: sv('<rect x="2.6" y="3.6" width="14.8" height="12.8" rx="2.4"/><path d="m6.2 8 2.4 2.1-2.4 2.1M10.6 12.6h3.2"/>'),
    branch: sv('<circle cx="6" cy="4.8" r="1.8"/><circle cx="6" cy="15.2" r="1.8"/><circle cx="14" cy="7.2" r="1.8"/><path d="M6 6.6v6.8M14 9c0 3-3 3.6-8 4.4"/>'),
    folder: sv('<path d="M2.8 5.4a1.4 1.4 0 0 1 1.4-1.4h3.4l1.8 2h6.4a1.4 1.4 0 0 1 1.4 1.4v7.8a1.4 1.4 0 0 1-1.4 1.4H4.2a1.4 1.4 0 0 1-1.4-1.4z"/>'),
    team: sv('<rect x="7" y="2.8" width="6" height="4" rx="1"/><rect x="7" y="13.2" width="6" height="4" rx="1"/><path d="M10 6.8v6.4"/>'),
    pause: sv('<path d="M7.5 5.5v9M12.5 5.5v9"/>', 1.8),
    check: sv('<path d="m4.5 10.5 3.6 3.6 7.4-7.9"/>', 1.7),
    warn: sv('<path d="M10 3.2 17.4 16H2.6z"/><path d="M10 8.2v3.6M10 13.8v.1"/>'),
    file: sv('<path d="M5 2.8h6.6l3.6 3.6v10.8H5z"/><path d="M11.4 2.8v3.8h3.8"/>'),
    send: sv('<path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9"/>', 1.7),
    helper: sv('<path d="M5 3v8a3 3 0 0 0 3 3h7"/><path d="m12.5 11.5 2.5 2.5-2.5 2.5"/>'),
  };

  // Status icons, 14px, by shape. Only the needs-you dot is filled.
  function st(kind) {
    var o = '<svg class="st ', c = '" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">';
    switch (kind) {
      case "running": case "working":
        return o + "st-run" + c + '<circle cx="7" cy="7" r="5.25" opacity=".28"/><path class="spin" d="M7 1.75A5.25 5.25 0 0 1 12.25 7"/></svg>';
      case "done": return o + "st-gray" + c + '<path d="m3.2 7.3 2.5 2.5 5.1-5.4"/></svg>';
      case "failed": return o + "st-fail" + c + '<path d="m4 4 6 6M10 4l-6 6"/></svg>';
      case "stopped": return o + "st-gray" + c + '<rect x="3.75" y="3.75" width="6.5" height="6.5" rx="1"/></svg>';
      case "interrupted": return o + "st-gray" + c + '<path d="M5 3.5v7M9 3.5v7"/></svg>';
      case "waiting": case "asking": return o + "st-needs" + c + '<circle cx="7" cy="7" r="4.25" fill="currentColor" stroke="none"/></svg>';
      case "idle": return o + "st-gray" + c + '<circle cx="7" cy="7" r="4.25"/></svg>';
      case "joined": return o + "st-gray" + c + '<rect x="2" y="3" width="10" height="8" rx="1.6"/><path d="m4.4 5.6 1.6 1.4-1.6 1.4"/></svg>';
      default: return o + "st-gray" + c + '<circle cx="7" cy="7" r="4.25" stroke-dasharray="2 2.2"/></svg>';
    }
  }

  // ---------- Small helpers ----------
  var runById = function (id) { return S.runs.find(function (r) { return r.id === id; }); };
  var wfByName = function (n) { return S.workflows.find(function (w) { return w.name === n; }); };
  var agentByName = function (n) { return S.agents.find(function (a) { return a.name === n; }); };
  function ago(m) {
    if (m == null) return "";
    if (m < 1) return "just now";
    if (m < 60) return m + "m ago";
    var h = Math.floor(m / 60), r = m % 60;
    return h + "h " + (r < 10 ? "0" : "") + r + "m ago";
  }
  function short(m) { return m < 60 ? m + "m" : Math.floor(m / 60) + "h"; }
  var STATUS = { running: "Running", waiting: "Waiting for you", done: "Done", failed: "Failed", stopped: "Stopped", interrupted: "Interrupted" };
  function kindOf(r) { return r.workflow ? r.workflow : r.single ? "session" : typeof r.team === "string" ? "team" : r.team && r.team.chain ? "team" : "session"; }
  function teamOf(r) { return r && typeof r.team === "object" ? r.team : null; }
  function needsCount() { return S.runs.filter(function (r) { return r.status === "waiting"; }).length; }
  function finished(r) { return ["done", "failed", "stopped", "interrupted"].indexOf(r.status) >= 0; }
  function litMember(r) {
    var ms = r.members || {};
    var keys = Object.keys(ms);
    for (var i = 0; i < keys.length; i++) if (ms[keys[i]].state === "asking" || ms[keys[i]].state === "working") return keys[i];
    return null;
  }
  function who(name, run, lower) {
    if (name === "person") return '<span class="who">' + (lower ? "you" : "You") + "</span>";
    if (name === "done") return '<span class="who">done</span>';
    var sel = state.sel && (state.sel.name === name || state.sel.helper === name) ? " sel" : "";
    var helper = run && (run.helpers || []).some(function (h) { return h.name === name; });
    return '<button class="who' + sel + '" data-' + (helper ? "helper" : "member") + '="' + esc(name) + '">' + esc(name) + "</button>";
  }
  function toast(t) {
    var el = document.createElement("div");
    el.className = "toast"; el.textContent = t; document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 1400);
  }
  function copy(text) {
    try { navigator.clipboard.writeText(text).catch(function () {}); } catch (e) {}
    toast("Copied " + text);
  }
  var isPhone = function () { return window.matchMedia("(max-width: 760px)").matches; };

  // ---------- State ----------
  var state = {
    page: null, id: null, sub: null, sel: null,
    renderedKey: null, joinOpen: false, menuOpen: null,
    joined: {}, lastApp: "paradev", to: {}, filter: "", size: "workflow",
    startAgents: ["implementer", "reviewer"], startWf: "implement-ticket",
    sheet: false, drawer: false, internal: false, openOut: {}, open: {},
  };

  // ---------- Routing ----------
  function parse() {
    var h = (location.hash || "#home").slice(1).split("/");
    var page = h[0] || "home";
    if (page === "runs") return { page: "run", id: (S.runs.find(function (r) { return r.status === "waiting"; }) || S.runs[0]).id };
    if (page === "workflows") return { page: "workflows" };
    return { page: page, id: h[1] ? decodeURIComponent(h[1]) : null, sub: h.slice(2).map(decodeURIComponent) };
  }
  function section(page) {
    return { home: "home", run: "runs", start: "start", workflows: "workflows", workflow: "workflows", agents: "agents", agent: "agents", skills: "skills", skill: "skills", mcp: "mcp" }[page] || "home";
  }
  function go(hash) { state.internal = true; if (location.hash === hash) route(); else location.hash = hash; }

  function selFromSub(sub, run) {
    if (!sub || !sub.length) return null;
    if (sub[0] === "route") return { route: +sub[1] };
    if (sub[0] === "helper") return { helper: sub[1] };
    return { name: sub[0] };
  }

  function route() {
    var r = parse();
    var wasInternal = state.internal; state.internal = false;
    state.menuOpen = null;
    state.drawer = false;
    var key = r.page + "/" + (r.id || "");
    var sameView = key === state.renderedKey;
    state.page = r.page; state.id = r.id; state.sub = r.sub;
    if (r.page === "run" || r.page === "workflow") {
      state.sel = selFromSub(r.sub);
      // Opening a member's address from outside the page (a link, a reload) also opens Join's menu.
      state.joinOpen = !!(state.sel && state.sel.name && !wasInternal && r.page === "run");
      state.sheet = !!state.sel;
    } else { state.sel = null; state.sheet = false; }
    if (sameView && (r.page === "run" || r.page === "workflow")) { renderSide(); bodyClasses(); return; }
    render();
  }

  // ---------- Render: shell ----------
  function render() {
    var sec = section(state.page);
    var hasList = ["runs", "workflows", "agents", "skills", "mcp"].indexOf(sec) >= 0;
    $("#app").classList.toggle("no-list", !hasList);
    $("#rail").innerHTML = railHTML(sec);
    $("#list").innerHTML = listHTML(sec);
    var main = $("#main");
    main.classList.remove("fixed");
    var p = state.page;
    if (p === "run") main.innerHTML = runPage();
    else if (p === "start") main.innerHTML = startPage();
    else if (p === "workflows") main.innerHTML = indexPage("workflows");
    else if (p === "workflow") main.innerHTML = workflowPage();
    else if (p === "agents") main.innerHTML = indexPage("agents");
    else if (p === "agent") main.innerHTML = agentPage();
    else if (p === "skills") main.innerHTML = indexPage("skills");
    else if (p === "skill") main.innerHTML = skillPage();
    else if (p === "mcp" && state.id) main.innerHTML = mcpPage();
    else if (p === "mcp") main.innerHTML = indexPage("mcp");
    else main.innerHTML = homePage();
    if (p === "run" || p === "workflow") { main.classList.add("fixed"); renderSide(); }
    if (p === "run") { var t = $("#thread"); if (t) t.scrollTop = t.scrollHeight; }
    else main.scrollTop = 0;
    state.renderedKey = p + "/" + (state.id || "");
    $("#menu-btn").innerHTML = I.menu;
    var titles = { home: "Home", runs: "Runs", start: "Start", workflows: "Workflows", agents: "Agents", skills: "Skills", mcp: "MCP servers" };
    $("#topbar-title").textContent = titles[sec];
    var n = needsCount();
    $("#topbar-needs").innerHTML = n ? st("waiting") + n + " need you" : "";
    bodyClasses();
    markTheme();
  }

  function bodyClasses() {
    document.body.classList.toggle("drawer", state.drawer);
    document.body.classList.toggle("sheet-open", state.sheet && (state.page === "run"));
  }

  function railHTML(sec) {
    var item = function (key, href, icon, label, badge) {
      return '<a class="rail-btn' + (sec === key ? " on" : "") + '" href="' + href + '" aria-label="' + label + '">' + icon +
        (badge ? '<span class="badge">' + badge + "</span>" : "") + '<span class="tip">' + label + "</span></a>";
    };
    var n = needsCount();
    return '<a class="logo" href="#home" aria-label="sous home">s</a>' +
      '<div class="rail-group"><div class="rail-label">Run</div>' +
      item("home", "#home", I.home, "Home") + item("runs", "#runs", I.runs, "Runs", n) + item("start", "#start", I.start, "Start a run") + "</div>" +
      '<div class="rail-group"><div class="rail-label">Build</div>' +
      item("workflows", "#workflows", I.workflows, "Workflows") + item("agents", "#agents", I.agents, "Agents") +
      item("skills", "#skills", I.skills, "Skills") + item("mcp", "#mcp", I.mcp, "MCP servers") + "</div>";
  }

  // ---------- The list column ----------
  function listHTML(sec) {
    if (sec === "home" || sec === "start") sec = "runs"; // the phone drawer shows the runs there
    var f = state.filter.toLowerCase();
    var match = function (s) { return !f || s.toLowerCase().indexOf(f) >= 0; };
    var head = function (title, count, ph) {
      return '<div class="list-head"><div class="list-title">' + title + ' <span class="count">' + count + "</span></div>" +
        '<label class="filter">' + I.search + '<input id="filter" placeholder="' + ph + '" value="' + esc(state.filter) + '"></label></div>';
    };
    if (sec === "runs") {
      var groups = [
        { name: "Needs you", cls: "needs", runs: S.runs.filter(function (r) { return r.status === "waiting"; }) },
        { name: "Running", runs: S.runs.filter(function (r) { return r.status === "running"; }) },
        { name: "Finished", runs: S.runs.filter(finished) },
      ];
      var body = groups.map(function (g) {
        var rs = g.runs.filter(function (r) { return match(r.title + " " + (r.workflow || "") + " " + r.project + " " + r.id); });
        if (!rs.length) return "";
        return '<div class="group-head ' + (g.cls ? "needs-h" : "") + '">' + g.name + ' <span class="count">' + rs.length + "</span></div>" +
          rs.map(function (r) {
            var on = state.page === "run" && state.id === r.id;
            return '<a class="row' + (on ? " on" : "") + '" href="#run/' + r.id + '" title="' + esc(r.title) + '">' + st(r.status) +
              '<span class="row-title">' + esc(r.title) + '</span><span class="row-meta">' + esc(kindOf(r)) + '</span><span class="row-age">' + short(r.ended || r.started) + "</span></a>";
          }).join("");
      }).join("");
      return head("Runs", S.runs.length, "Filter runs") + '<div class="list-body">' + (body || '<div class="list-empty">No run matches.</div>') + "</div>";
    }
    var rows, items, title, ph;
    if (sec === "workflows") {
      title = "Workflows"; ph = "Filter workflows"; items = S.workflows;
      rows = items.filter(function (w) { return match(w.name); }).map(function (w) {
        var on = state.page === "workflow" && state.id === w.name;
        var mark = w.check !== "ok" ? '<span class="row-age">warning</span>' : '<span class="row-age">' + esc(w.project || "home") + "</span>";
        return '<a class="row' + (on ? " on" : "") + '" href="#workflow/' + w.name + '"><span class="row-title">' + esc(w.name) + "</span>" + mark + "</a>";
      });
    } else if (sec === "agents") {
      title = "Agents"; ph = "Filter agents"; items = S.agents;
      rows = items.filter(function (a) { return match(a.name); }).map(function (a) {
        var on = state.page === "agent" && state.id === a.name;
        return '<a class="row' + (on ? " on" : "") + '" href="#agent/' + a.name + '"><span class="row-title">' + esc(a.name) + '</span><span class="row-age">' + (a.runsOn === "Codex" ? "Codex only" : "") + "</span></a>";
      });
    } else if (sec === "skills") {
      title = "Skills"; ph = "Filter skills"; items = S.skills;
      rows = items.filter(function (s) { return match(s.name); }).map(function (s) {
        var on = state.page === "skill" && state.id === s.name;
        return '<a class="row' + (on ? " on" : "") + '" href="#skill/' + s.name + '"><span class="row-title">' + esc(s.name) + "</span></a>";
      });
    } else {
      title = "MCP servers"; ph = "Filter servers"; items = S.mcp;
      rows = items.filter(function (m) { return match(m.name); }).map(function (m) {
        var on = state.page === "mcp" && state.id === m.name;
        return '<a class="row' + (on ? " on" : "") + '" href="#mcp/' + m.name + '"><span class="row-title">' + esc(m.name) + '</span><span class="row-age">' + m.kind + "</span></a>";
      });
    }
    return head(title, items.length, ph) + '<div class="list-body"><div style="height:6px"></div>' + (rows.join("") || '<div class="list-empty">Nothing matches.</div>') + "</div>";
  }

  // ---------- Home ----------
  function needsBlock(r, onHome) {
    var n = r.needs;
    if (!n) return "";
    var head = '<div class="needs-head">' + st("waiting") +
      (onHome ? '<a class="run-link" href="#run/' + r.id + '">' + esc(r.title) + "</a>" : "") +
      (n.kind === "question"
        ? (onHome ? "" : "<b>Question</b>") + ' <span>' + (onHome ? "" : "from ") + '<span class="who">' + esc(n.from) + "</span>" + (onHome ? " asks you" : "") + "</span>"
        : (onHome ? "" : "<b>Approval</b>") + ' <span>' + (onHome ? "" : "from ") + '<span class="who">' + esc(n.from) + "</span>" + (onHome ? " asks you to approve" : "") + "</span>") +
      "<time>" + ago(n.at) + "</time></div>";
    if (n.kind === "question") {
      return '<div class="needs" data-run="' + r.id + '">' + head + '<p class="needs-text">' + esc(n.text) + "</p>" +
        '<form class="answer" data-act="answer" data-run="' + r.id + '"><textarea rows="1" placeholder="Your answer to ' + esc(n.from) + '"></textarea>' +
        '<button class="btn primary" type="submit">Send answer</button></form></div>';
    }
    return '<div class="needs" data-run="' + r.id + '">' + head + '<div class="draft">' + esc(n.text) + "</div>" +
      '<form class="approve-row" data-act="approve" data-run="' + r.id + '"><button class="btn primary" type="submit" name="ok">Approve</button>' +
      '<input class="note-in" placeholder="What should change? Needed to send it back"><button class="btn sec" type="button" data-act="send-back" data-run="' + r.id + '">Send back</button></form></div>';
  }

  function homePage() {
    var waiting = S.runs.filter(function (r) { return r.status === "waiting"; });
    var running = S.runs.filter(function (r) { return r.status === "running"; });
    var fin = S.runs.filter(finished);
    var row = function (r, sub) {
      return '<a class="home-row" href="#run/' + r.id + '">' + st(r.status) + '<span class="title">' + esc(r.title) +
        '<span class="muted">' + esc(kindOf(r)) + '</span><span class="muted">' + esc(r.project) + '</span></span><span class="age">' +
        (r.ended ? "ended " + ago(r.ended) : "started " + ago(r.started)) + "</span>" + (sub ? '<span class="sub">' + sub + "</span>" : "") + "</a>";
    };
    return '<div class="page"><div class="page-head"><div class="grow"><h1>Home</h1>' +
      '<p class="lede">' + waiting.length + " runs need you, " + running.length + " are running.</p></div>" +
      '<a class="btn sec" href="#start">' + I.start + "Start a run</a></div>" +
      (waiting.length ? '<h2 class="needs-h">Needs you <span class="count">' + waiting.length + '</span></h2><div class="home-needs">' + waiting.map(function (r) { return needsBlock(r, true); }).join("") + "</div>" : "") +
      '<h2>Running <span class="count">' + running.length + '</span></h2><div class="home-rows">' +
      running.map(function (r) {
        var m = litMember(r), mm = m && r.members[m];
        return row(r, mm ? (r.single ? "" : esc(m) + " is ") + '<span class="now">' + esc(mm.now) + "</span>" : "");
      }).join("") + "</div>" +
      '<h2>Finished <span class="count">' + fin.length + '</span></h2><div class="home-rows">' +
      fin.map(function (r) { return row(r, esc(r.result || r.reason || "")); }).join("") + "</div></div>";
  }

  // ---------- Run page ----------
  function runPage() {
    var r = runById(state.id);
    if (!r) return '<div class="page"><h1>No such run</h1></div>';
    var team = teamOf(r);
    var running = r.status === "running" || r.status === "waiting";
    var joinedM = state.joined[r.id];
    var meta = '<div class="meta-line">' +
      '<span class="item">' + st(r.status) + '<span class="val">' + STATUS[r.status] + "</span></span>" +
      '<span class="item mono">' + r.id + "</span>" +
      (r.branch ? '<span class="item">' + I.branch.replace("<svg", '<svg class="ic"') + '<span class="mono val">' + esc(r.branch) + '</span><button class="icon-btn sm" data-copy="' + esc(r.branch) + '" aria-label="Copy branch name">' + I.copy + "</button></span>" : '<span class="item">No branch, it works in the project folder</span>') +
      (r.workflow ? '<span class="item"><a class="link" href="#workflow/' + r.workflow + '">' + r.workflow + "</a></span>" : '<span class="item">' + (r.single ? "One session" : "Team of " + Object.keys(team ? team.members : {}).join(", ")) + "</span>") +
      '<span class="item">' + esc(r.project) + "</span></div>";
    var actions = '<div class="run-actions">' +
      (!r.single ? '<button class="btn sec team-btn" data-act="team-sheet">' + I.team + "Team</button>" : '<button class="btn sec team-btn" data-act="team-sheet">Session</button>') +
      (running ? '<button class="btn quiet" data-act="stop">' + I.stop + "Stop</button>" : "") +
      (r.status === "stopped" || r.status === "failed" || r.status === "interrupted" ? '<button class="btn primary" data-act="resume">Resume</button>' : "") +
      '<button class="icon-btn" data-act="more" aria-label="More">' + I.more + "</button>" +
      '<div class="menu' + (state.menuOpen === "more" ? " open" : "") + '" id="more-menu">' +
      '<button class="menu-item" data-copy="' + r.id + '">Copy run id</button>' +
      (r.branch ? '<button class="menu-item" data-copy="' + esc(r.branch) + '">Copy branch name</button>' : "") +
      '<button class="menu-item" data-copy="' + esc(r.folder || "") + '">Copy folder path</button>' +
      '<div class="menu-sep"></div><button class="menu-item" data-act="discard">Discard run</button></div></div>';
    var joinedLine = joinedM ? '<div class="joined-line">' + I.term + "<span>You are in " + esc(joinedM) + "'s session. The run waits for you to leave it.</span></div>" : "";
    return '<div class="run-page"><div class="run-head"><div class="grow"><h1 title="' + esc(r.title) + '">' + esc(r.title) + "</h1>" + meta + joinedLine + "</div>" + actions + "</div>" +
      needsBlock(r, false) +
      '<div class="run-cols"><section class="thread-col"><div class="thread" id="thread">' + threadHTML(r) + "</div>" + composerHTML(r) + "</section>" +
      '<aside class="side-col" id="side"></aside></div></div>';
  }

  function gateHTML(c, key, failed) {
    var open = state.openOut[key];
    return '<div class="gate' + (failed ? " fail" : "") + '">' + st(failed ? "failed" : "done") + "<code>" + esc(c.run) + "</code>" +
      '<span class="verdict">' + (failed ? "failed" : "passed") + "</span>" + (c.took ? "<span>" + c.took + "</span>" : "") +
      '<button class="out-btn" data-out="' + key + '">' + (open ? "Hide output" : "Output") + "</button></div>" +
      (open ? '<pre class="out">' + esc(c.output) + "</pre>" : "");
  }

  function threadHTML(r) {
    var items = (r.thread || []).map(function (t, i) {
      var key = r.id + ":" + i;
      var time = "<time>" + ago(t.at) + "</time>";
      switch (t.kind) {
        case "brief":
          var full = state.open[key];
          return '<div class="msg"><div class="msg-head">' + who("person") + '<span class="to-word">to</span>' + who(t.to, r) + '<span class="tag">Brief</span>' + time + "</div>" +
            '<div class="msg-body">' + esc(full ? r.brief : t.text) + "</div>" +
            (r.brief && r.brief !== t.text ? '<button class="more" data-open="' + key + '">' + (full ? "Show less" : "Show the whole brief") + "</button>" : "") + "</div>";
        case "note":
          var first = t.text.split(" ")[0];
          return '<div class="line">' + st("done") + "<div>" + (r.members && r.members[first] ? who(first, r) + esc(t.text.slice(first.length)) : esc(t.text)) + " " + '<span class="muted">' + ago(t.at) + "</span></div></div>";
        case "helper":
          return '<div class="line">' + I.helper.replace("<svg", '<svg class="st"') + "<div>" + who(t.from, r) + " started a helper, " + who(t.to, r) + '. <span class="muted">' + ago(t.at) + '</span><div class="sub">' + esc(t.text) + "</div></div></div>";
        case "failed":
          return '<div class="msg"><div class="msg-head">' + who(t.from, r) + '<span class="to-word">tried to hand to</span>' + who(t.to, r) + time + "</div>" +
            '<div class="msg-body muted">The command on the route failed, so the handoff did not go through.</div>' + gateHTML({ run: t.run, output: t.output }, key, true) + "</div>";
        case "question":
          var pending = r.needs && r.needs.kind === "question";
          return '<div class="msg q"><div class="msg-head">' + who(t.from, r) + '<span class="to-word">asks</span>' + who("person", r, true) + time + "</div>" +
            '<div class="msg-body">' + esc(t.text) + "</div>" + (pending ? '<div class="wait-note">Waiting for your answer, above.</div>' : "") + "</div>";
        case "approval":
          var pend = r.needs && r.needs.kind === "approval";
          return '<div class="msg q"><div class="msg-head">' + who(t.from, r) + '<span class="to-word">asks</span>' + who("person", r, true) + '<span class="tag">Approval</span>' + time + "</div>" +
            '<div class="msg-body">' + esc(t.text) + "</div>" + (pend ? '<div class="wait-note">Waiting for you to approve or send it back, above.</div>' : "") + "</div>";
        case "stopped":
          return '<div class="line">' + st("stopped") + "<div>" + esc(t.text) + ' <span class="muted">' + ago(t.at) + "</span></div></div>";
        case "result":
          return '<div class="msg"><div class="msg-head">' + who(t.from, r) + '<span class="to-word">to</span>' + who("done") + '<span class="tag">Result</span>' + time + "</div>" +
            '<div class="msg-body">' + esc(t.text) + "</div>" + (t.command ? gateHTML(t.command, key) : "") + "</div>";
        default: // message, answer, person
          var tag = t.kind === "answer" ? '<span class="tag">Answer</span>' : t.kind === "approved" ? '<span class="tag">Approved</span>' : t.kind === "sentback" ? '<span class="tag">Sent back</span>' : "";
          return '<div class="msg"><div class="msg-head">' + who(t.from, r) + '<span class="to-word">to</span>' + who(t.to, r) + tag + time + "</div>" +
            '<div class="msg-body">' + esc(t.text) + "</div>" + (t.command ? gateHTML(t.command, key) : "") + "</div>";
      }
    });
    var m = litMember(r);
    if (m && r.members[m].state === "working") {
      items.push('<div class="live">' + st("running") + "<span>" + (r.single ? "" : who(m, r) + " is ") + '<span class="now">' + esc(r.members[m].now) + "</span></span></div>");
    }
    if (!items.length) items.push('<div class="muted">No messages yet.</div>');
    return '<div class="thread-inner">' + items.join("") + "</div>";
  }

  function composerHTML(r) {
    var team = teamOf(r);
    var names = r.single ? [] : team ? Object.keys(team.members).filter(function (n) { return !team.members[n].builtin; }) : [];
    var to = state.to[r.id] || litMember(r) || (team && team.start) || "agent";
    if (r.single) to = "agent";
    var toCtl = r.single ? '<span class="to-btn">To <b>the session</b></span>' :
      '<div class="to"><button type="button" class="to-btn" data-act="to-menu">To <b>' + esc(to) + "</b>" + I.chevD + "</button>" +
      '<div class="menu' + (state.menuOpen === "to" ? " open" : "") + '" id="to-menu"><div class="menu-label">Send to</div>' +
      names.map(function (n) {
        var ms = (r.members || {})[n] || {};
        return '<button class="menu-item" type="button" data-to="' + n + '">' + (n === to ? I.check.replace("<svg", '<svg class="check"') : '<span class="nocheck"></span>') +
          esc(n) + '<span class="end">' + esc(ms.state === "not started" ? "not started" : ms.state || "") + "</span></button>";
      }).join("") + "</div></div>";
    var ph = finished(r) ? "Write to " + (r.single ? "the session" : to) + ". It resumes the run." : "Write to " + (r.single ? "the session" : to);
    return '<form class="composer" id="composer" data-act="send"><div class="composer-box"><textarea rows="2" placeholder="' + esc(ph) + '"></textarea>' +
      '<div class="composer-bar">' + toCtl + '<span class="grow"></span><span class="hint">Cmd Enter sends</span><button class="btn sec sm" type="submit">Send</button></div></div></form>';
  }

  // ---------- The team graph, laid out top to bottom ----------
  function order(team) {
    var names = Object.keys(team.members), out = [], seen = {};
    var setup = names.filter(function (n) { return team.members[n].builtin; });
    var q = setup.concat([team.start]);
    while (q.length) {
      var n = q.shift();
      if (seen[n] || !team.members[n]) continue;
      seen[n] = 1; out.push(n);
      team.routes.forEach(function (rt) { if (rt.from === n) q.push(rt.to); });
    }
    names.forEach(function (n) { if (!seen[n]) out.push(n); });
    return out;
  }

  function graphSVG(team, run, sel) {
    var W = 328, NW = 140, NH = 28, P = 60, CX = 150, X0 = CX - NW / 2, X1 = CX + NW / 2, TOP = 10, PX = 244, PW = 76;
    var y = function (i) { return TOP + i * P; };
    var ord = order(team), row = {};
    ord.forEach(function (n, i) { row[n] = i; });
    var doneRow = ord.length;
    var members = (run && run.members) || {};
    var asking = Object.keys(members).filter(function (n) { return members[n].state === "asking"; })[0];
    var pRoute = team.routes.filter(function (r) { return r.to === "person"; })[0];
    var personRow = pRoute ? row[pRoute.from] : asking != null ? row[asking] : null;
    var H = y(doneRow) + NH + 10;
    var out = [], nodes = [];
    var head = function (x, yy, dir) {
      var d = dir === "down" ? "M" + (x - 4) + " " + (yy - 6) + "L" + x + " " + yy + "L" + (x + 4) + " " + (yy - 6) + "z"
        : dir === "right" ? "M" + (x - 6) + " " + (yy - 4) + "L" + x + " " + yy + "L" + (x - 6) + " " + (yy + 4) + "z"
        : "M" + (x + 6) + " " + (yy - 4) + "L" + x + " " + yy + "L" + (x + 6) + " " + (yy + 4) + "z";
      return '<path class="head" d="' + d + '"/>';
    };
    var badge = function (x, yy, n) {
      if (!n) return "";
      return '<g class="cnt"><rect x="' + (x - 8) + '" y="' + (yy - 8) + '" width="16" height="16" rx="4"/><text x="' + x + '" y="' + (yy + 4) + '">' + n + "</text></g>";
    };
    // Back routes, shortest span first, get the inner lanes on the left.
    var backs = team.routes.map(function (rt, i) { return { rt: rt, i: i }; }).filter(function (o) {
      return row[o.rt.to] != null && row[o.rt.from] != null && row[o.rt.to] < row[o.rt.from];
    }).sort(function (a, b) { return (row[a.rt.from] - row[a.rt.to]) - (row[b.rt.from] - row[b.rt.to]); });
    var lane = {}; backs.forEach(function (o, k) { lane[o.i] = k; });
    var intoCount = {}, intoK = {};
    backs.forEach(function (o) { intoCount[o.rt.to] = (intoCount[o.rt.to] || 0) + 1; });
    backs.forEach(function (o) { intoK[o.i] = (intoK[o.rt.to + "#"] = (intoK[o.rt.to + "#"] || 0) + 1) - 1; });
    var skipK = 0;
    team.routes.forEach(function (rt, i) {
      var n = run && run.taken ? run.taken[rt.from + ">" + rt.to] || 0 : 0;
      var cls = "route" + (sel && sel.route === i ? " sel" : "");
      var d, extra = "";
      var a = row[rt.from], b = rt.to === "done" ? doneRow : rt.to === "person" ? "p" : row[rt.to];
      if (a == null) return;
      if (b === "p") {
        var yy = y(a) + NH / 2;
        d = "M" + X1 + " " + yy + "H" + (PX - 1);
        extra = head(PX, yy, "right") + (rt.approval ? '<text class="cmd" x="' + (X1 + 4) + '" y="' + (yy + 30) + '">approval</text>' : "") + badge((X1 + PX) / 2, yy - 13, n);
      } else if (b === a + 1) {
        var y1 = y(a) + NH, y2 = y(b), mid = (y1 + y2) / 2;
        d = "M" + CX + " " + y1 + "V" + (y2 - 1);
        extra = head(CX, y2, "down") + badge(CX, mid, n) + (rt.run ? '<text class="cmd" x="' + (CX + 14) + '" y="' + (mid + 4) + '">' + esc(rt.run) + "</text>" : "");
      } else if (b < a) {
        var k = lane[i], x = X0 - 18 - k * 18;
        var ya = y(a) + NH / 2, yb = y(b) + NH / 2 + (intoCount[rt.to] > 1 ? (intoK[i] - (intoCount[rt.to] - 1) / 2) * 10 : 0);
        d = "M" + X0 + " " + ya + "H" + (x + 6) + "Q" + x + " " + ya + " " + x + " " + (ya - 6) + "V" + (yb + 6) + "Q" + x + " " + yb + " " + (x + 6) + " " + yb + "H" + (X0 - 1);
        extra = head(X0, yb, "right") + badge(x, (ya + yb) / 2, n) + (rt.run ? '<text class="cmd" x="' + (x - 12) + '" y="' + ((ya + yb) / 2 + 4) + '" text-anchor="end">' + esc(rt.run) + "</text>" : "");
      } else {
        var xs = X1 + 18 + skipK++ * 18, ys = y(a) + NH / 2 + 6, ye = y(b) + NH / 2;
        d = "M" + X1 + " " + ys + "H" + (xs - 6) + "Q" + xs + " " + ys + " " + xs + " " + (ys + 6) + "V" + (ye - 6) + "Q" + xs + " " + ye + " " + (xs - 6) + " " + ye + "H" + (X1 + 1);
        extra = head(X1, ye, "left") + badge(xs, (ys + ye) / 2, n);
      }
      out.push('<g class="' + cls + '" data-route="' + i + '"><path class="edge" d="' + d + '"/>' + extra + '<path class="hit" d="' + d + '"/></g>');
    });
    // The member who asked the person, with no route to the person: a dashed line.
    if (!pRoute && asking != null) {
      var ay = y(row[asking]) + NH / 2;
      out.push('<g><path class="edge dash" d="M' + X1 + " " + ay + "H" + (PX - 1) + '"/>' + head(PX, ay, "right") + "</g>");
    }
    var lit = run ? litMember(run) : null;
    var joined = run && state.joined[run.id];
    ord.forEach(function (n) {
      var m = members[n] || {};
      var s = run ? (joined === n ? "joined" : m.state || "not started") : null;
      var cls = "g-node" + (n === lit ? " lit" : "") + (sel && sel.name === n ? " sel" : "") + (s === "idle" ? " idle" : "") + (s === "not started" ? " unstarted" : "");
      var yy = y(row[n]);
      var icon = run ? '<svg x="' + (X0 + 10) + '" y="' + (yy + 7) + '" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" overflow="visible">' + st(s).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "") + "</svg>" : "";
      var tx = run ? X0 + 32 : X0 + 12;
      var stClass = s === "working" ? "st-run" : s === "asking" ? "st-needs" : s === "failed" ? "st-fail" : "st-gray";
      nodes.push('<g class="' + cls + '" data-member="' + esc(n) + '" role="button" tabindex="0" aria-label="' + esc(n) + '"><rect x="' + X0 + '" y="' + yy + '" width="' + NW + '" height="' + NH + '" rx="6"/>' +
        (run ? '<g class="' + stClass + '" style="color:var(--' + (s === "working" ? "run" : s === "asking" ? "needs" : s === "failed" ? "fail" : "icon-muted") + ')">' + icon + "</g>" : "") +
        '<text class="name" x="' + tx + '" y="' + (yy + 18.5) + '">' + esc(n) + "</text>" +
        (joined === n ? '<text class="you" x="' + (X1 - 10) + '" y="' + (yy + 18.5) + '" text-anchor="end">you</text>' : "") + "</g>");
    });
    // Ends: done, and the person.
    var dy = y(doneRow), doneLit = run && run.status === "done";
    nodes.push('<g class="g-end' + (doneLit ? " lit" : "") + '"><rect x="' + (CX - 36) + '" y="' + dy + '" width="72" height="' + NH + '" rx="6"/><text x="' + CX + '" y="' + (dy + 18) + '" text-anchor="middle">done</text></g>');
    if (personRow != null) {
      var py = y(personRow), pWait = run && run.status === "waiting";
      nodes.push('<g class="g-end' + (pWait ? " lit" : "") + '"><rect x="' + PX + '" y="' + py + '" width="' + PW + '" height="' + NH + '" rx="6"/>' +
        (pWait ? '<circle cx="' + (PX + 14) + '" cy="' + (py + NH / 2) + '" r="4.25" style="fill:var(--needs)"/>' : "") +
        '<text x="' + (PX + (pWait ? 44 : PW / 2)) + '" y="' + (py + 18) + '" text-anchor="middle">person</text></g>');
    }
    // Helpers sit beside the member that started them.
    ((run && run.helpers) || []).forEach(function (h) {
      var hy = y(row[h.startedBy]) + 2;
      out.push('<path class="edge dash" d="M' + X1 + " " + (hy + 12) + "H" + PX + '"/>');
      nodes.push('<g class="g-helper' + (sel && sel.helper === h.name ? " sel" : "") + '" data-helper="' + esc(h.name) + '" role="button" tabindex="0"><rect x="' + PX + '" y="' + hy + '" width="' + PW + '" height="24" rx="5"/>' +
        '<svg x="' + (PX + 7) + '" y="' + (hy + 5) + '" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" style="color:var(--' + (h.status === "running" ? "run" : "icon-muted") + ')">' + st(h.status).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "") + "</svg>" +
        '<text x="' + (PX + 26) + '" y="' + (hy + 16.5) + '">' + esc(h.name) + "</text></g>");
    });
    return '<svg class="graph" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Team graph">' + out.join("") + nodes.join("") + "</svg>";
  }

  // ---------- The right column: graph on top, facts or a panel below ----------
  function renderSide() {
    var side = $("#side");
    if (!side) return;
    if (state.page === "workflow") { side.innerHTML = wfSide(); return; }
    var r = runById(state.id);
    var team = teamOf(r);
    var top;
    if (r.single) {
      top = '<div class="graph-wrap"><div class="side-head">Session</div>' + memberPanel(r, "agent", true) + "</div>";
    } else if (team) {
      top = '<div class="graph-wrap"><div class="side-head"><span class="grow">Team</span><span class="muted">' + (team.chain ? "from agent names" : "") + "</span></div>" +
        '<div class="graph-box">' + graphSVG(team, r, state.sel) + "</div></div>";
    } else top = "";
    var lower;
    if (state.sel && state.sel.name && !r.single) lower = '<div class="panel">' + memberPanel(r, state.sel.name) + "</div>";
    else if (state.sel && state.sel.route != null && team) lower = '<div class="panel">' + routePanel(r, team, state.sel.route) + "</div>";
    else if (state.sel && state.sel.helper) lower = '<div class="panel">' + helperPanel(r, state.sel.helper) + "</div>";
    else lower = '<div class="panel facts">' + factsHTML(r) + "</div>";
    side.classList.toggle("only-panel", !!state.sel);
    side.innerHTML = '<div class="sheet-grip"></div>' + top + lower;
    // Keep the thread's names in step with the selection, without re-rendering the thread.
    $$("#thread .who").forEach(function (b) {
      var n = b.getAttribute("data-member") || b.getAttribute("data-helper");
      b.classList.toggle("sel", !!(state.sel && n && (state.sel.name === n || state.sel.helper === n)));
    });
  }

  function closeBtn() { return '<button class="icon-btn sm" data-act="close-panel" aria-label="Back to the run, Escape" title="Back to the run (Esc)">' + I.x + "</button>"; }

  function memberNow(r, name) {
    var m = (r.members || {})[name] || {};
    if (state.joined[r.id] === name) return { s: "joined", t: "You are in this session" };
    switch (m.state) {
      case "working": return { s: "working", t: m.now || "working" };
      case "asking": return { s: "asking", t: m.now ? m.now.charAt(0).toUpperCase() + m.now.slice(1) : "Asks you" };
      case "idle": return { s: "idle", t: "Waits for a handoff" };
      case "done": return { s: "done", t: "Done" };
      case "failed": return { s: "failed", t: "Its handoff failed" };
      case "stopped": return { s: "stopped", t: "Stopped" };
      default: return { s: "not started", t: "Not started. It starts when the work is handed to it." };
    }
  }

  function memberPanel(r, name, inline) {
    var team = teamOf(r);
    var tm = team && team.members[name] || {};
    var m = (r.members || {})[name] || {};
    var ag = agentByName(tm.agent || name);
    var cfg = r.single ? r.session || {} : { model: tm.model || (ag && ag.model), effort: tm.effort || (ag && ag.effort), runsOn: ag ? ag.runsOn : "Claude Code" };
    var now = memberNow(r, name);
    var joined = state.joined[r.id] === name;
    var canJoin = !tm.builtin && m.state !== "not started";
    var join = '<div class="split">' +
      '<button class="btn sec split-main" data-act="join" data-member="' + esc(name) + '"' + (canJoin ? "" : " disabled") + ">" + I.term + "Join in " + esc(state.lastApp) + "</button>" +
      '<button class="btn sec split-arrow" data-act="join-menu" aria-label="Open with"' + (canJoin ? "" : " disabled") + ">" + I.chevD + "</button>" +
      '<div class="menu' + (state.joinOpen ? " open" : "") + '" id="join-menu"><div class="menu-label">Open with</div>' +
      S.openWith.map(function (o) {
        return '<button class="menu-item" data-app="' + o.name + '" data-member="' + esc(name) + '">' + (o.name === state.lastApp ? I.check.replace("<svg", '<svg class="check"') : '<span class="nocheck"></span>') + esc(o.name) +
          (o.name === state.lastApp ? '<span class="end">used last</span>' : "") + "</button>";
      }).join("") +
      '<div class="menu-sep"></div><button class="menu-item two" data-copy="' + esc(S.joinCommand(r.id, r.single ? "agent" : name)) + '"><span>Copy command</span><code class="mono">' + esc(S.joinCommand(r.id, r.single ? "agent" : name)) + "</code></button></div></div>";
    var html = (inline ? "" : '<div class="panel-head">' + st(now.s) + '<span class="name">' + esc(name) + '</span><span class="grow"></span>' + closeBtn() + "</div>") +
      '<div class="panel-now">' + (inline ? st(now.s) : "") + "<span>" + esc(now.t) + "</span></div>" +
      '<div class="panel-actions"><button class="btn sec" data-act="message" data-member="' + esc(name) + '"' + (tm.builtin ? " disabled" : "") + ">Message</button>" + join + "</div>" +
      (joined ? '<div class="joined-box">' + I.term.replace("<svg", '<svg class="st"') + '<span>The member\'s turn is paused. The run goes on when you leave.</span><button class="btn sec sm" data-act="leave">I left the session</button></div>' : "") +
      (m.last ? "<h3>Last text it wrote</h3>" + '<div class="quote">' + esc(m.last) + "</div>" : "") +
      "<h3>Session</h3><dl class=\"kv\">" +
      (r.single ? "<dt>Agent</dt><dd>none, a plain session</dd>" : "<dt>Agent</dt><dd>" + (tm.builtin ? "built in" : ag ? '<a class="link" href="#agent/' + ag.name + '">' + esc(ag.name) + "</a>" : esc(tm.agent || name)) + "</dd>") +
      "<dt>Runs on</dt><dd>" + esc(cfg.runsOn || "Claude Code") + "</dd>" +
      (cfg.model ? "<dt>Model</dt><dd>" + esc(cfg.model) + "</dd>" : "") +
      (cfg.effort ? "<dt>Effort</dt><dd>" + esc(cfg.effort) + "</dd>" : "") +
      (tm.fresh ? "<dt>Sessions</dt><dd>a new one for each handoff</dd>" : "") + "</dl>" +
      "";
    return html;
  }

  function routePanel(r, team, i) {
    var rt = team.routes[i];
    var n = (r.taken || {})[rt.from + ">" + rt.to] || 0;
    var thread = r.thread || [];
    var last = null, fails = 0;
    thread.forEach(function (t) {
      if (t.from !== rt.from || t.to !== rt.to) return;
      if (t.kind === "failed") { fails++; last = { at: t.at, run: t.run, passed: false, output: t.output }; }
      else if (t.command) last = { at: t.at, run: t.command.run, passed: true, took: t.command.took, output: t.command.output };
    });
    return '<div class="panel-head"><span class="name">' + esc(rt.from) + ' <span class="muted" style="font-weight:400">to</span> ' + esc(rt.to) + '</span><span class="grow"></span>' + closeBtn() + "</div>" +
      '<div class="panel-now">' + (n ? "Taken " + n + (n === 1 ? " time" : " times") : "Not taken yet") + (fails ? ", refused " + fails + (fails === 1 ? " time" : " times") + " by its command" : "") + "</div>" +
      '<dl class="kv"><dt>Command</dt><dd>' + (rt.run ? '<code class="mono">' + esc(rt.run) + "</code>" : rt.approval ? "none" : "none, the handoff goes through as is") + "</dd>" +
      (rt.approval ? "<dt>Approval</dt><dd>You approve before it goes on</dd>" : "") + "</dl>" +
      (rt.run ? "<h3>Last output</h3>" + (last ? '<div class="gate' + (last.passed ? "" : " fail") + '" style="margin-top:0">' + st(last.passed ? "done" : "failed") +
        '<span class="verdict">' + (last.passed ? "passed" : "failed") + "</span>" + (last.took ? "<span>" + last.took + "</span>" : "") + "<span>" + ago(last.at) + '</span></div><pre class="out">' + esc(last.output) + "</pre>"
        : '<div class="muted">It has not run yet.</div>') : "");
  }

  function helperPanel(r, name) {
    var h = (r.helpers || []).filter(function (x) { return x.name === name; })[0];
    if (!h) return "";
    return '<div class="panel-head">' + st(h.status) + '<span class="name">' + esc(h.name) + '</span><span class="grow"></span>' + closeBtn() + "</div>" +
      '<div class="panel-now">A helper ' + esc(h.startedBy) + " started. " + (h.status === "done" ? "Done." : "Working.") + "</div>" +
      "<h3>Its result</h3>" + '<div class="quote">' + esc(h.result) + "</div>" +
      '<dl class="kv" style="margin-top:12px"><dt>Id</dt><dd class="mono">' + h.id + "</dd><dt>Started by</dt><dd>" + who(h.startedBy, r) + "</dd></dl>" +
      '<div class="panel-actions"><div class="split"><button class="btn sec split-main" data-act="join" data-member="' + esc(h.name) + '">' + I.term + "Join in " + esc(state.lastApp) + "</button>" +
      '<button class="btn sec split-arrow" data-act="join-menu" aria-label="Open with">' + I.chevD + '</button><div class="menu" id="join-menu"><div class="menu-label">Open with</div>' +
      S.openWith.map(function (o) { return '<button class="menu-item" data-app="' + o.name + '" data-member="' + esc(h.name) + '"><span class="nocheck"></span>' + o.name + "</button>"; }).join("") +
      '<div class="menu-sep"></div><button class="menu-item two" data-copy="sous join ' + h.id + '"><span>Copy command</span><code class="mono">sous join ' + h.id + "</code></button></div></div></div>";
  }

  function factsHTML(r) {
    var key = r.id + ":brief";
    var notes = (r.notes || "").split("\n").filter(Boolean).map(function (l) {
      var m = l.match(/^- (\w+): (.*)$/);
      return "<li>" + (m ? "<b>" + esc(m[1]) + "</b> " + esc(m[2]) : esc(l)) + "</li>";
    }).join("");
    return '<div class="side-head">About this run</div>' +
      (!r.single && teamOf(r) ? '<div class="hint">Click a member or an arrow to see it here. Escape comes back.</div>' : '<div class="hint"></div>') +
      '<dl class="kv">' +
      "<dt>Branch</dt><dd>" + (r.branch ? '<span class="copy-val"><span class="mono">' + esc(r.branch) + '</span><button class="icon-btn sm" data-copy="' + esc(r.branch) + '" aria-label="Copy branch name">' + I.copy + "</button></span>" : "none, it works in the project folder") + "</dd>" +
      (r.folder ? '<dt>Folder</dt><dd class="mono">' + esc(r.folder) + "</dd>" : "") +
      "<dt>Started</dt><dd>" + ago(r.started) + "</dd>" +
      (r.ended ? "<dt>Ended</dt><dd>" + ago(r.ended) + "</dd>" : "") +
      (r.inputs ? "<dt>Inputs</dt><dd>" + Object.keys(r.inputs).map(function (k) { return '<span class="muted">' + esc(k) + '</span> <span class="mono">' + esc(r.inputs[k]) + "</span>"; }).join("<br>") + "</dd>" : "") +
      (r.brief ? '<dt>Brief</dt><dd><div class="clamp' + (state.open[key] ? " open" : "") + '">' + esc(r.brief) + '</div><button class="toggle" data-open="' + key + '">' + (state.open[key] ? "Show less" : "Show all") + "</button></dd>" : "") +
      '<dt>Notes</dt><dd><div class="mono" style="margin-bottom:6px">' + esc(S.notesFile) + "</div>" + (notes ? '<ul class="notes">' + notes + "</ul>" : '<span class="muted">Empty so far</span>') + "</dd>" +
      (r.reason ? "<dt>Why</dt><dd>" + esc(r.reason) + "</dd>" : "") +
      "</dl>";
  }

  // ---------- Start ----------
  function startPage() {
    var wf = wfByName(state.startWf);
    var sz = state.size;
    var size = function (key, t, d, fields) {
      return '<div class="size' + (sz === key ? " on" : "") + '"><button class="size-pick" data-size="' + key + '"><span class="radio"></span><span><div class="t">' + t + '</div><div class="d">' + d + "</div></span></button>" +
        '<div class="size-fields">' + fields + "</div></div>";
    };
    var agentsOpts = S.agents.filter(function (a) { return state.startAgents.indexOf(a.name) < 0; }).map(function (a) { return "<option>" + a.name + "</option>"; }).join("");
    var cmd = sz === "prompt" ? 'sous run "Fix the failing date test"' : sz === "team" ? "sous run --team " + state.startAgents.join(",") + ' "..."' : "sous run " + wf.name + wf.inputs.filter(function (i) { return i.required; }).map(function (i) { return " --" + i.name + " ..."; }).join("");
    return '<div class="page"><div class="page-head"><div class="grow"><h1>Start a run</h1><p class="lede">A run works in the background on a branch of its own, sous/&lt;run&gt;.</p></div></div>' +
      '<div class="inline-field" style="margin-bottom:20px"><label for="proj">Project</label><select id="proj">' + S.projects.map(function (p) { return "<option" + (p === "billing-api" ? " selected" : "") + ">" + p + "</option>"; }).join("") + "</select></div>" +
      '<div class="sizes">' +
      size("prompt", "One session", "A prompt goes to one agent session in a new worktree.",
        '<div class="field"><label for="p1">Prompt</label><textarea id="p1" rows="4" placeholder="What should the session do?"></textarea></div>') +
      size("team", "A team of agents", "Agents you have, in order. Each hands to the next and the last hands to done. Any of them may also hand to another or ask you.",
        '<div class="field"><label>Agents, in order</label><div class="agent-chips">' + state.startAgents.map(function (a, i) {
          return '<span class="chip"><span class="order">' + (i + 1) + "</span>" + esc(a) + '<button data-rm-agent="' + a + '" aria-label="Remove ' + a + '">' + I.x + "</button></span>";
        }).join("") + (agentsOpts ? '<select id="add-agent" class="chip" style="border:0"><option value="">Add an agent</option>' + agentsOpts + "</select>" : "") + "</div></div>" +
        '<div class="field"><label for="p2">Prompt</label><textarea id="p2" rows="3" placeholder="The brief the first agent gets"></textarea></div>') +
      size("workflow", "A saved workflow", "A team with its routes and commands, from a file in .sous/workflows.",
        '<div class="field"><label for="wf">Workflow</label><select id="wf">' + S.workflows.map(function (w) { return "<option" + (w.name === wf.name ? " selected" : "") + ">" + w.name + "</option>"; }).join("") + '</select><span class="help">' + esc(wf.description) + "</span></div>" +
        wf.inputs.map(function (inp) {
          return '<div class="field"><label for="in-' + inp.name + '">' + esc(inp.name) + (inp.required ? "" : ' <span class="muted" style="font-weight:400">optional</span>') + '</label><input id="in-' + inp.name + '" value="' + esc(inp.default || "") + '" placeholder="' + esc(inp.description) + '"><span class="help">' + esc(inp.description) + "</span></div>";
        }).join("")) +
      "</div>" +
      '<div class="start-bar"><button class="btn primary" data-act="start">Start</button><span class="cmd-preview">From a terminal: <code class="mono">' + esc(cmd) + "</code></span></div></div>";
  }

  // ---------- Build pages ----------
  function indexPage(kind) {
    var rows, title, lede, newBtn = "";
    if (kind === "workflows") {
      title = "Workflows"; lede = "Teams with routes and commands, saved as files.";
      rows = S.workflows.map(function (w) { return '<tr><td><a href="#workflow/' + w.name + '">' + w.name + '</a></td><td class="muted">' + esc(w.description) + '</td><td class="muted">' + esc(w.project || "home") + "</td></tr>"; });
    } else if (kind === "agents") {
      title = "Agents"; lede = "Each agent is a unit: its instructions, model, effort, tools, skills and MCP servers.";
      newBtn = '<button class="btn sec" disabled title="Creating agents from the page comes later">New agent</button>';
      rows = S.agents.map(function (a) { return '<tr><td><a href="#agent/' + a.name + '">' + a.name + '</a></td><td class="muted">' + esc(a.description) + '</td><td class="muted">' + esc(a.runsOn) + "</td></tr>"; });
    } else if (kind === "skills") {
      title = "Skills"; lede = "Skills the agents can load.";
      rows = S.skills.map(function (s) { return '<tr><td><a href="#skill/' + s.name + '">' + s.name + '</a></td><td class="muted">' + esc(s.description) + '</td><td class="muted">' + (s.usedBy.length ? esc(s.usedBy.join(", ")) : "no agent") + "</td></tr>"; });
    } else {
      title = "MCP servers"; lede = "Servers that give agents more tools.";
      rows = S.mcp.map(function (m) { return '<tr><td><a href="#mcp/' + m.name + '">' + m.name + '</a></td><td class="muted">' + m.kind + ", " + m.tools + ' tools</td><td class="muted">' + esc(m.scope) + "</td></tr>"; });
    }
    return '<div class="page"><div class="page-head"><div class="grow"><h1>' + title + '</h1><p class="lede">' + lede + "</p></div>" + newBtn + '</div><table class="table"><tbody>' + rows.join("") + "</tbody></table></div>";
  }

  function workflowPage() {
    var w = wfByName(state.id);
    if (!w) return '<div class="page"><h1>No such workflow</h1></div>';
    var briefHTML = esc(w.brief || "").replace(/\{\{(\w+)\}\}/g, '<span class="var">{{$1}}</span>');
    var runs = w.lastRuns.map(runById).filter(Boolean);
    return '<div class="run-page wf-page"><div class="run-head"><div class="grow"><div class="crumbs"><a href="#workflows">Workflows</a><span>/</span><span>' + esc(w.project || "home") + "</span></div>" +
      "<h1>" + esc(w.name) + '</h1><p class="lede">' + esc(w.description) + "</p>" +
      '<div class="meta-line"><span class="item">' + I.file.replace("<svg", '<svg class="ic"') + '<span class="mono val">' + esc(w.file) + '</span><button class="icon-btn sm" data-copy="' + esc(w.file) + '" aria-label="Copy path">' + I.copy + "</button></span>" +
      '<span class="item">' + (w.place === "worktree" ? "Works in a worktree on sous/&lt;run&gt;" : "Works in the project folder") + "</span></div></div>" +
      '<div class="run-actions"><button class="btn quiet" disabled title="Editing from the page comes later">Edit</button></div></div>' +
      '<div class="run-cols"><div class="wf-left">' +
      '<section><h2>Brief</h2><p class="prose">' + briefHTML + "</p></section>" +
      "<section><h2>Last runs</h2>" + (runs.length ? '<div class="home-rows">' + runs.map(function (r) {
        return '<a class="home-row" href="#run/' + r.id + '">' + st(r.status) + '<span class="title">' + esc(r.title) + '</span><span class="age">' + (r.ended ? "ended " + ago(r.ended) : "started " + ago(r.started)) + "</span></a>";
      }).join("") + "</div>" : '<p class="muted">No run yet.</p>') + "</section>" +
      '<section><h2>Source file</h2><pre class="code">' + esc(w.source || "") + "</pre></section>" +
      '</div><aside class="side-col" id="side"></aside></div></div>';
  }

  function wfTeam(w) {
    if (w.team) return w.team;
    var r = runById(w.teamOf);
    return r && teamOf(r);
  }

  function wfSide() {
    var w = wfByName(state.id);
    var team = wfTeam(w);
    var top = team ? '<div class="graph-wrap"><div class="side-head">Team</div><div class="graph-box">' + graphSVG(team, null, state.sel) + "</div></div>" : "";
    var lower;
    if (state.sel && state.sel.name) {
      var tm = team.members[state.sel.name] || {};
      var ag = agentByName(tm.agent || state.sel.name);
      lower = '<div class="panel-head"><span class="name">' + esc(state.sel.name) + '</span><span class="grow"></span>' + closeBtn() + "</div>" +
        (tm.builtin ? '<div class="panel-now">Built in. It readies the worktree before the first member starts.</div>' :
          ag ? '<div class="panel-now">' + esc(ag.description) + '</div><dl class="kv"><dt>Agent</dt><dd><a class="link" href="#agent/' + ag.name + '">' + ag.name + "</a></dd><dt>Model</dt><dd>" + esc(tm.model || ag.model) + "</dd><dt>Effort</dt><dd>" + esc(tm.effort || ag.effort) + "</dd><dt>Skills</dt><dd>" + esc(Array.isArray(ag.skills) ? ag.skills.join(", ") : ag.skills) + "</dd>" + (tm.fresh ? "<dt>Sessions</dt><dd>a new one for each handoff</dd>" : "") + "</dl><h3>Instructions</h3>" + '<div class="quote">' + esc(ag.body) + "</div>"
            : '<div class="panel-now">No agent file has this name, so it runs as a plain session.</div>');
      lower = '<div class="panel">' + lower + "</div>";
    } else if (state.sel && state.sel.route != null) {
      var rt = team.routes[state.sel.route];
      lower = '<div class="panel"><div class="panel-head"><span class="name">' + esc(rt.from) + ' <span class="muted" style="font-weight:400">to</span> ' + esc(rt.to) + '</span><span class="grow"></span>' + closeBtn() + '</div><dl class="kv"><dt>Command</dt><dd>' + (rt.run ? '<code class="mono">' + esc(rt.run) + "</code>" : "none") + "</dd>" + (rt.approval ? "<dt>Approval</dt><dd>You approve before it goes on</dd>" : "") + "</dl></div>";
    } else {
      var ok = w.check === "ok";
      lower = '<div class="panel"><div class="side-head">Start it</div><form data-act="start" style="display:flex;flex-direction:column;gap:12px">' +
        w.inputs.map(function (inp) {
          return '<div class="field"><label for="wi-' + inp.name + '">' + esc(inp.name) + (inp.required ? "" : ' <span class="muted" style="font-weight:400">optional</span>') + '</label><input id="wi-' + inp.name + '" value="' + esc(inp.default || "") + '" placeholder="' + esc(inp.description) + '"></div>';
        }).join("") + '<div><button class="btn primary" type="submit">Start</button></div></form>' +
        '<h3 style="margin-top:24px">sous check</h3><div class="check">' + (ok ? st("done") + "<span>No problem found.</span>" : I.warn.replace("<svg", '<svg class="st st-gray"') + "<span>" + esc(w.check.replace(/^warning: /, "")) + "</span>") + "</div></div>";
    }
    return top + lower;
  }

  function agentPage() {
    var a = agentByName(state.id);
    if (!a) return '<div class="page"><h1>No such agent</h1></div>';
    var skills = Array.isArray(a.skills) ? '<div class="chips">' + a.skills.map(function (s) { return '<a class="chip" href="#skill/' + s + '">' + s + "</a>"; }).join("") + "</div>" : esc(a.skills);
    var mcp = a.mcp.length ? '<div class="chips">' + a.mcp.map(function (s) { return '<a class="chip" href="#mcp/' + s + '">' + s + "</a>"; }).join("") + "</div>" : '<span class="muted">none</span>';
    return '<div class="page"><div class="page-head"><div class="grow"><div class="crumbs"><a href="#agents">Agents</a></div><h1>' + esc(a.name) + '</h1><p class="lede">' + esc(a.description) + "</p>" +
      '<div class="meta-line"><span class="item">' + I.file.replace("<svg", '<svg class="ic"') + '<span class="mono val">' + esc(a.file) + '</span><button class="icon-btn sm" data-copy="' + esc(a.file) + '" aria-label="Copy path">' + I.copy + "</button></span></div></div>" +
      '<button class="btn quiet" disabled title="Editing from the page comes later">Edit</button></div>' +
      '<dl class="kv"><dt>Runs on</dt><dd>' + esc(a.runsOn) + "</dd><dt>Model</dt><dd>" + esc(a.model) + "</dd><dt>Effort</dt><dd>" + esc(a.effort) + "</dd>" +
      "<dt>Tools</dt><dd>" + esc(a.tools) + "</dd><dt>Skills</dt><dd>" + skills + "</dd><dt>MCP servers</dt><dd>" + mcp + "</dd></dl>" +
      '<h2>Instructions</h2><div class="box"><div class="box-head"><span class="mono grow">' + esc(a.file.split("/").pop()) + '</span></div><div class="box-body"><p class="prose">' + esc(a.body) + "</p></div></div>" +
      "<h2>Used by</h2>" + (a.usedBy.length ? '<div class="chips">' + a.usedBy.map(function (w) { return '<a class="chip" href="#workflow/' + w + '">' + w + "</a>"; }).join("") + "</div>" : '<p class="muted">No workflow uses it yet. A team from agent names or a session can still use it.</p>') + "</div>";
  }

  function skillPage() {
    var s = S.skills.filter(function (x) { return x.name === state.id; })[0];
    if (!s) return '<div class="page"><h1>No such skill</h1></div>';
    var all = S.agents.filter(function (a) { return !Array.isArray(a.skills); }).map(function (a) { return a.name; });
    return '<div class="page"><div class="page-head"><div class="grow"><div class="crumbs"><a href="#skills">Skills</a></div><h1>' + esc(s.name) + '</h1><p class="lede">' + esc(s.description) + "</p></div></div>" +
      '<dl class="kv"><dt>File</dt><dd><span class="copy-val"><span class="mono">' + esc(s.file) + '</span><button class="icon-btn sm" data-copy="' + esc(s.file) + '" aria-label="Copy path">' + I.copy + "</button></span></dd>" +
      "<dt>Used by</dt><dd>" + (s.usedBy.length ? '<div class="chips">' + s.usedBy.map(function (a) { return '<a class="chip" href="#agent/' + a + '">' + a + "</a>"; }).join("") + "</div>" : '<span class="muted">no agent lists it</span>') + "</dd>" +
      (all.length ? '<dt>Also</dt><dd class="muted">every agent that lists no skills: ' + all.map(function (a) { return '<a class="link" href="#agent/' + a + '">' + a + "</a>"; }).join(", ") + "</dd>" : "") + "</dl></div>";
  }

  function mcpPage() {
    var m = S.mcp.filter(function (x) { return x.name === state.id; })[0];
    if (!m) return '<div class="page"><h1>No such server</h1></div>';
    var env = m.env ? Object.keys(m.env).map(function (k) { return '<span class="mono">' + esc(k) + " " + esc(m.env[k]) + "</span>"; }).join("<br>") : '<span class="muted">none</span>';
    return '<div class="page"><div class="page-head"><div class="grow"><div class="crumbs"><a href="#mcp">MCP servers</a></div><h1>' + esc(m.name) + "</h1></div></div>" +
      '<dl class="kv"><dt>Kind</dt><dd>' + esc(m.kind) + '</dd><dt>Address</dt><dd><span class="mono">' + esc(m.where) + "</span></dd><dt>Scope</dt><dd>" + esc(m.scope) + "</dd>" +
      "<dt>Tools</dt><dd>" + m.tools + "</dd><dt>Secrets</dt><dd>" + env + "</dd>" +
      "<dt>Used by</dt><dd>" + (m.usedBy.length ? '<div class="chips">' + m.usedBy.map(function (a) { return '<a class="chip" href="#agent/' + a + '">' + a + "</a>"; }).join("") + "</div>" : '<span class="muted">no agent lists it</span>') + "</dd></dl></div>";
  }

  // ---------- Actions ----------
  function rerenderRun(keepScroll) {
    var t = $("#thread"), top = t ? t.scrollTop : 0;
    state.renderedKey = null; render();
    if (keepScroll && $("#thread")) $("#thread").scrollTop = top;
  }
  function closeMenus() {
    var any = state.menuOpen || state.joinOpen;
    state.menuOpen = null; state.joinOpen = false;
    $$(".menu.open").forEach(function (m) { m.classList.remove("open"); });
    return any;
  }
  function closePanel() {
    if (state.page === "run") go("#run/" + state.id);
    else if (state.page === "workflow") go("#workflow/" + state.id);
  }

  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-act],[data-member],[data-helper],[data-route],[data-copy],[data-to],[data-app],[data-out],[data-open],[data-size],[data-rm-agent],[data-theme-set]");
    var inMenu = e.target.closest(".menu, [data-act=join-menu], [data-act=more], [data-act=to-menu]");
    if (!inMenu && (state.menuOpen || state.joinOpen)) closeMenus();
    if (!t) return;
    var act = t.getAttribute("data-act");
    if (t.hasAttribute("data-theme-set")) { setTheme(t.getAttribute("data-theme-set")); return; }
    if (t.hasAttribute("data-copy")) { copy(t.getAttribute("data-copy")); closeMenus(); return; }
    if (t.hasAttribute("data-app")) {
      state.lastApp = t.getAttribute("data-app");
      S.openWith.forEach(function (o) { o.last = o.name === state.lastApp; });
      doJoin(t.getAttribute("data-member")); return;
    }
    if (t.hasAttribute("data-to")) { state.to[state.id] = t.getAttribute("data-to"); state.menuOpen = null; refreshComposer(); $("#composer textarea").focus(); return; }
    if (t.hasAttribute("data-out")) { var k = t.getAttribute("data-out"); state.openOut[k] = !state.openOut[k]; refreshThread(); return; }
    if (t.hasAttribute("data-open")) {
      var k2 = t.getAttribute("data-open"); state.open[k2] = !state.open[k2];
      if (/:brief$/.test(k2)) renderSide(); else refreshThread(); return;
    }
    if (t.hasAttribute("data-size")) { state.size = t.getAttribute("data-size"); render(); return; }
    if (t.hasAttribute("data-rm-agent")) { var n = t.getAttribute("data-rm-agent"); state.startAgents = state.startAgents.filter(function (a) { return a !== n; }); render(); return; }
    switch (act) {
      case "drawer": state.drawer = !state.drawer; bodyClasses(); return;
      case "scrim": state.drawer = false; if (state.sel) closePanel(); else { state.sheet = false; bodyClasses(); } return;
      case "mock": $("#mock").classList.toggle("open"); return;
      case "team-sheet": state.sheet = true; bodyClasses(); return;
      case "more": e.stopPropagation(); var o = state.menuOpen === "more"; closeMenus(); if (!o) { state.menuOpen = "more"; $("#more-menu").classList.add("open"); } return;
      case "to-menu": var o2 = state.menuOpen === "to"; closeMenus(); if (!o2) { state.menuOpen = "to"; $("#to-menu").classList.add("open"); } return;
      case "join-menu": var o3 = state.joinOpen; closeMenus(); if (!o3) { state.joinOpen = true; $("#join-menu").classList.add("open"); } return;
      case "join": doJoin(t.getAttribute("data-member")); return;
      case "leave": delete state.joined[state.id]; rerenderRun(true); toast("You left the session. The run goes on."); return;
      case "message":
        state.to[state.id] = t.getAttribute("data-member");
        if (isPhone()) { state.sheet = false; state.internal = true; location.hash = "#run/" + state.id; }
        refreshComposer(); var ta = $("#composer textarea"); if (ta) ta.focus(); return;
      case "close-panel": closePanel(); return;
      case "stop": var r = runById(state.id); r.status = "stopped"; r.needs = null; r.ended = 0; Object.keys(r.members || {}).forEach(function (k) { if (r.members[k].state === "working" || r.members[k].state === "asking") r.members[k].state = "stopped"; });
        (r.thread = r.thread || []).push({ kind: "stopped", at: 0, text: "You stopped the run." }); rerenderRun(); return;
      case "resume": toast("Resumed. The mock does not run anything."); return;
      case "discard": closeMenus(); toast("The mock keeps the run."); return;
      case "start": toast("Started. The mock opens a running run."); go("#run/r-3f9a"); return;
      case "send-back":
        var f = t.closest("form"), note = $(".note-in", f);
        if (!note.value.trim()) { note.focus(); note.placeholder = "Write what should change first"; return; }
        resolveApproval(t.getAttribute("data-run"), false, note.value.trim()); return;
    }
    if (t.hasAttribute("data-member") && (state.page === "run" || state.page === "workflow")) {
      var nm = t.getAttribute("data-member");
      if (nm === "done" || nm === "person") return;
      go("#" + state.page + "/" + state.id + "/" + encodeURIComponent(nm)); return;
    }
    if (t.hasAttribute("data-helper")) { go("#run/" + state.id + "/helper/" + encodeURIComponent(t.getAttribute("data-helper"))); return; }
    if (t.hasAttribute("data-route")) { go("#" + state.page + "/" + state.id + "/route/" + t.getAttribute("data-route")); return; }
  });

  document.addEventListener("submit", function (e) {
    e.preventDefault();
    var f = e.target, act = f.getAttribute("data-act");
    if (act === "send") {
      var ta = $("textarea", f), text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      var r = runById(state.id);
      var to = r.single ? "agent" : state.to[r.id] || litMember(r) || teamOf(r).start;
      r.thread.push({ kind: "message", from: "person", to: to, at: 0, text: text });
      ta.value = ""; refreshThread(true);
    } else if (act === "answer") {
      var text2 = $("textarea", f).value.trim();
      if (!text2) { $("textarea", f).focus(); return; }
      var r2 = runById(f.getAttribute("data-run")), from = r2.needs.from;
      r2.thread.push({ kind: "answer", from: "person", to: from, at: 0, text: text2 });
      r2.needs = null; r2.status = "running";
      r2.members[from].state = "working"; r2.members[from].now = "reading your answer";
      if (state.page === "home") render(); else rerenderRun();
      toast("Sent to " + from);
    } else if (act === "approve") {
      resolveApproval(f.getAttribute("data-run"), true);
    } else if (act === "start") {
      toast("Started. The mock opens a running run."); go("#run/r-3f9a");
    }
  });

  function resolveApproval(id, ok, note) {
    var r = runById(id), from = r.needs.from;
    r.thread.push(ok ? { kind: "approved", from: "person", to: from, at: 0, text: "Approved." } : { kind: "sentback", from: "person", to: from, at: 0, text: note });
    r.needs = null; r.status = "running";
    r.members[from].state = "working"; r.members[from].now = ok ? "posting the notes to #releases" : "reading what you sent back";
    if (ok) r.taken["writer>person"] = 1;
    if (state.page === "home") render(); else rerenderRun();
    toast(ok ? "Approved" : "Sent back to " + from);
  }

  function doJoin(name) {
    closeMenus();
    state.joined[state.id] = name;
    toast("Opened " + name + "'s session in " + state.lastApp);
    var t = $("#thread"), top = t ? t.scrollTop : 0;
    state.renderedKey = null; render();
    if ($("#thread")) $("#thread").scrollTop = top;
  }

  function refreshThread(toBottom) {
    var t = $("#thread"); if (!t) return;
    var top = t.scrollTop;
    t.innerHTML = threadHTML(runById(state.id));
    t.scrollTop = toBottom ? t.scrollHeight : top;
    if (toBottom && isPhone()) window.scrollTo(0, document.body.scrollHeight);
  }
  function refreshComposer() {
    var c = $("#composer"); if (!c) return;
    var val = $("textarea", c).value;
    c.outerHTML = composerHTML(runById(state.id));
    $("#composer textarea").value = val;
  }

  document.addEventListener("input", function (e) {
    if (e.target.id === "filter") {
      state.filter = e.target.value;
      var pos = e.target.selectionStart;
      $("#list").innerHTML = listHTML(section(state.page));
      var f = $("#filter"); f.focus(); f.setSelectionRange(pos, pos);
    }
  });
  document.addEventListener("change", function (e) {
    if (e.target.id === "wf") { state.startWf = e.target.value; render(); }
    if (e.target.id === "add-agent" && e.target.value) { state.startAgents.push(e.target.value); render(); }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (closeMenus()) return;
      if (state.drawer) { state.drawer = false; bodyClasses(); return; }
      if (state.sel) { closePanel(); return; }
      if (state.sheet) { state.sheet = false; bodyClasses(); return; }
      if ($("#mock").classList.contains("open")) $("#mock").classList.remove("open");
      return;
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.target.closest("#composer")) {
      e.preventDefault(); $("#composer").requestSubmit();
    }
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("g[data-member], g[data-helper]")) {
      e.preventDefault(); e.target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
  });

  // ---------- Theme (mock control) ----------
  function setTheme(t) {
    var root = document.documentElement;
    if (t === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", t);
    try { if (t === "system") localStorage.removeItem("a-rail-theme"); else localStorage.setItem("a-rail-theme", t); } catch (e) {}
    markTheme();
  }
  function markTheme() {
    var cur = document.documentElement.getAttribute("data-theme") || "system";
    $$("[data-theme-set]").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-theme-set") === cur); });
  }

  window.addEventListener("hashchange", route);
  route();
})();
