// The pages sous2 serve shows, as HTML made from the run files at each read: the home page with the
// runs in three groups, a run's page with its thread, its team and a box to answer in, and a
// member's transcript. The page's script reads its page again each second and swaps each part
// marked data-live whose HTML changed, so each such part has an id it is found by. The box sits
// outside those parts, so a refresh never touches what the person types.

import { teamGraph } from "./graph.js";
import type { HomePaths } from "./home.js";
import { helpersOf, topRuns } from "./helpers.js";
import { escapeHtml, markdown, plain } from "./markdown.js";
import { needsYou, openQuestions, shownStatus, type Shown } from "./show.js";
import {
  alive,
  readMembers,
  readMessages,
  readRecord,
  readThread,
  readTranscript,
  runPaths,
  type CommandResult,
  type FailedCommand,
  type MemberState,
  type Message,
  type RunPaths,
  type RunRecord,
  type ThreadItem,
  type TranscriptLine,
} from "./store.js";
import { DONE, PERSON } from "./workflow.js";

type Home = Pick<HomePaths, "runs">;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A time as the page shows it: the hour and minute today, else the day too. */
function clock(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hour = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.toDateString() === new Date().toDateString() ? hour : `${MONTHS[date.getMonth()]} ${date.getDate()}, ${hour}`;
}

const time = (iso: string) => `<time datetime="${escapeHtml(iso)}">${clock(iso)}</time>`;

/** How long a command took: milliseconds under a second, then seconds, then minutes. */
function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** The text on one line, cut to `width` characters. */
function flat(text: string, width: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > width ? `${line.slice(0, width - 3)}...` : line;
}

/** What a member wrote, on one line of at most `width` characters, its Markdown marks out. */
const gist = (text: string, width: number) => flat(plain(text), width);

const isMessage = (item: ThreadItem): item is Message => "seq" in item;
const isFailed = (item: ThreadItem): item is FailedCommand => "command" in item && !("seq" in item);

/** How each status looks: the color of its badge. */
const TONE: Record<Shown, string> = { running: "run", waiting: "needs", done: "done", failed: "fail", stopped: "pause", interrupted: "fail" };
const badge = (status: Shown) => `<span class="badge ${TONE[status]}">${status}</span>`;

/** A run's name: its workflow's name, or the first line of its brief. */
const titleOf = (record: RunRecord) => record.workflow?.name ?? flat(record.brief.split("\n").find((line) => line.trim()) ?? record.id, 80);

/** The address of a run's page, and of a member's transcript. */
const runHref = (id: string) => `/runs/${encodeURIComponent(id)}`;
const memberHref = (id: string, member: string) => `${runHref(id)}/members/${encodeURIComponent(member)}`;

/** The whole page around the parts. status and run go on <main>, where the script reads them. */
function shell(title: string, body: string, main: { status?: Shown; run?: string } = {}): string {
  const status = main.status ? ` data-status="${main.status}"` : "";
  const run = main.run ? ` data-run="${escapeHtml(main.run)}"` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/page.css">
<script src="/page.js" defer></script>
</head>
<body>
<header class="bar"><a class="home" href="/">sous2</a></header>
<main id="live"${status}${run}>
${body}
</main>
</body>
</html>
`;
}

/** A page that says a run or a member is not there. */
export function missingPage(what: string): string {
  return shell("Not found", `<section class="empty"><p>${escapeHtml(what)}</p><p><a href="/">All runs</a></p></section>`);
}

// The home page.

/** What a run's row says after its name: the question it asks, its result, why it stopped, or its brief. */
function rowWhat(run: RunPaths, record: RunRecord, status: Shown): string {
  const open = openQuestions(run).at(-1);
  if (open) return `<strong>${escapeHtml(open.from)}</strong> ${open.approval ? "waits for your approval" : "asks"}: ${escapeHtml(gist(open.text, 160))}`;
  if (status === "done") return escapeHtml(gist(record.result ?? "", 160));
  if (status === "failed" || status === "stopped") return escapeHtml(gist(record.reason ?? "", 160));
  if (status === "interrupted") return "Its worker ended without saying how the run ended.";
  if (record.limit) return `${escapeHtml(record.limit.member)} waits for the usage limit until ${time(record.limit.until)}`;
  return escapeHtml(gist(record.brief, 160));
}

/** A run's row on the home page, with its helpers' rows under it. name: the helper's name in its starter's run. */
function row(run: RunPaths, name?: string): string {
  const record = readRecord(run)!;
  const status = shownStatus(record);
  const title = name === undefined ? escapeHtml(titleOf(record)) : `<span class="muted">helper</span> ${escapeHtml(name)}`;
  const helpers = helpersOf(run)
    .map(({ run: child, helper }) => row(child, helper.name))
    .join("\n");
  return `<li class="run" id="run-${escapeHtml(record.id)}"><a href="${runHref(record.id)}"><span class="line"><span class="title">${title}</span> ${badge(status)} <span class="when">${time(record.createdAt)}</span></span> <span class="what">${rowWhat(run, record, status)}</span></a>${helpers ? `\n<ul class="runs helpers">\n${helpers}\n</ul>` : ""}</li>`;
}

/** The group a run and its helpers go in: needs the person, runs, or finished. */
function groupOf(run: RunPaths): "needs" | "running" | "finished" {
  const tree = (one: RunPaths): RunPaths[] => [one, ...helpersOf(one).flatMap(({ run: child }) => tree(child))];
  if (tree(run).some(needsYou)) return "needs";
  return shownStatus(readRecord(run)!) === "running" ? "running" : "finished";
}

const GROUPS = { needs: "Needs you", running: "Running", finished: "Finished" } as const;

/** The home page: what needs the person, what runs and what finished, each newest first. */
export function homePage(home: Home): string {
  const rows: Record<keyof typeof GROUPS, string[]> = { needs: [], running: [], finished: [] };
  for (const run of topRuns(home)) rows[groupOf(run)].push(row(run));
  const groups = (Object.keys(GROUPS) as Array<keyof typeof GROUPS>)
    .filter((group) => rows[group].length)
    .map((group) => `<section class="group ${group}" id="${group}">\n<h2>${GROUPS[group]}</h2>\n<ul class="runs">\n${rows[group].join("\n")}\n</ul>\n</section>`);
  const body = groups.length ? groups.join("\n") : '<p class="empty">No runs yet. Start one with <code>sous2 run</code>.</p>';
  return shell("sous2", `<h1 class="page-title">Runs</h1>\n<div id="groups" data-live>\n${body}\n</div>`);
}

// A run's page.

/** The top of a run's page: its name, status, result or reason, folder and branch, and Stop or Resume. */
function head(run: RunPaths, record: RunRecord, status: Shown): string {
  const said = status === "done" ? record.result : status === "failed" || status === "stopped" ? record.reason : undefined;
  const parent = record.parent ? `<a href="${runHref(record.parent.run)}">${escapeHtml(record.parent.run)}</a> / ` : "";
  const facts = [
    ["run", `<code>${escapeHtml(record.id)}</code>`],
    ...(record.parent ? [["helper", `${escapeHtml(record.parent.name)}, started by ${escapeHtml(record.parent.member)}`]] : []),
    ["folder", `<code>${escapeHtml(record.folder)}</code>`],
    ...(record.branch ? [["branch", `<code>${escapeHtml(record.branch)}</code>`]] : []),
    ["started", time(record.createdAt)],
    ...(record.endedAt && status !== "running" ? [["ended", time(record.endedAt)]] : []),
  ];
  // A run that waits for the person needs an answer, not a resume, though it may be stopped.
  const button = status === "running" || status === "waiting" ? '<button type="button" data-act="stop">Stop</button>' : status !== "done" ? '<button type="button" data-act="resume">Resume</button>' : "";
  const limit = status === "running" && record.limit ? `<p class="said">${escapeHtml(record.limit.member)} waits for the usage limit until ${time(record.limit.until)}.</p>` : "";
  const interrupted = status === "interrupted" ? `<p class="said">Its worker ended without saying how the run ended. Its worker.log may say why: <code>${escapeHtml(run.workerLog)}</code></p>` : "";
  return `<section id="head" class="head" data-live>
<p class="crumbs"><a href="/">Runs</a> / ${parent}${escapeHtml(record.id)}</p>
<div class="title-line"><h1>${escapeHtml(titleOf(record))}</h1>${badge(status)}<span class="actions">${button}</span></div>
${said ? `<p class="said">${escapeHtml(gist(said, 400))}</p>` : ""}${limit}${interrupted}
<dl class="facts">${facts.map(([name, value]) => `<div><dt>${name}</dt> <dd>${value}</dd></div>`).join("")}</dl>
</section>`;
}

/** A route's command as one line, its output a click away. id keeps it open across refreshes. */
function check(result: CommandResult, passed: boolean, id: string): string {
  const how = passed ? "passed" : `failed with exit code ${result.code}`;
  const output = result.output.trim() ? escapeHtml(result.output.replace(/\s+$/, "")) : '<span class="muted">It printed nothing.</span>';
  return `<li class="check ${passed ? "passed" : "failed"}"><details id="${id}"><summary><span class="how">${how}, ${duration(result.ms)}</span> <code title="${escapeHtml(result.run)}">${escapeHtml(flat(result.run, 200))}</code></summary><pre>${output}</pre></details></li>`;
}

/** Who a message is from or to, linked to the member's transcript, or to the helper's run. */
function nameLink(record: RunRecord, name: string, helpers: Map<string, string>): string {
  if (Object.hasOwn(record.team.members, name)) return `<a href="${memberHref(record.id, name)}">${escapeHtml(name)}</a>`;
  const helper = helpers.get(name);
  return helper ? `<a href="${runHref(helper)}">${escapeHtml(name)}</a>` : `<span>${escapeHtml(name)}</span>`;
}

/**
 * The thread: each message with its Markdown, and under a handoff the route's commands that ran for
 * it. A command that failed shows under the next handoff on the same route, once one went through,
 * and on a line of its own until then.
 */
function thread(run: RunPaths, record: RunRecord): string {
  const items = readThread(run);
  const helpers = new Map((record.helpers ?? []).map((helper) => [helper.name, helper.id]));
  const under = new Map<number, number[]>();
  const placed = new Set<number>();
  items.forEach((item, at) => {
    if (!isFailed(item)) return;
    const next = items.findIndex((other, later) => later > at && isMessage(other) && other.from === item.from && other.to === item.to);
    if (next < 0) return;
    under.set(next, [...(under.get(next) ?? []), at]);
    placed.add(at);
  });
  const who = (from: string, to: string) => `<span class="who">${nameLink(record, from, helpers)} to ${nameLink(record, to, helpers)}</span>`;
  const parts = items.flatMap((item, at): string[] => {
    if ("note" in item) return [`<p class="aside" id="i${at}">sous2: ${escapeHtml(item.note)} ${time(item.at)}</p>`];
    if ("nobody" in item) return [`<p class="aside" id="i${at}">${escapeHtml(item.from)} asked the person, and nobody answers in a hands-off run: ${escapeHtml(gist(item.nobody, 300))} ${time(item.at)}</p>`];
    if (isFailed(item)) {
      if (placed.has(at)) return [];
      return [`<article class="msg lone" id="i${at}">\n<header>${who(item.from, item.to)} ${time(item.at)}</header>\n<ul class="checks">${check(item.command, false, `check-${at}`)}</ul>\n</article>`];
    }
    const tags = [item.brief ? "brief" : "", item.approval ? "for approval" : "", item.steered ? "mid-turn" : ""].filter(Boolean).map((tag) => `<span class="tag">${tag}</span>`);
    const checks = [...(under.get(at) ?? []).map((failed) => check((items[failed] as FailedCommand).command, false, `check-${failed}`)), ...(item.command ? [check(item.command, true, `check-${at}`)] : [])];
    const kind = item.to === PERSON ? " to-person" : item.to === DONE ? " to-done" : item.from === PERSON ? " from-person" : "";
    return [
      `<article class="msg${kind}" id="m${item.seq}">\n<header>${[who(item.from, item.to), ...tags, time(item.at)].join(" ")}</header>\n<div class="md">${markdown(item.text)}</div>${checks.length ? `\n<ul class="checks">${checks.join("")}</ul>` : ""}\n</article>`,
    ];
  });
  return parts.join("\n");
}

/** What a tool call does, in a few words: the tool's name and the input that says the most. */
function toolSummary(line: TranscriptLine): { tool: string; what: string } {
  const tool = (line.toolName ?? "tool").replace(/^mcp__[^_]+__/, "");
  let input: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(line.text) as unknown;
    if (parsed && typeof parsed === "object") input = parsed as Record<string, unknown>;
  } catch {
    return { tool, what: flat(line.text, 120) };
  }
  // A handoff says to whom and what, and a start names the helper and its task.
  const pair = (a: string, b: string) => (typeof input[a] === "string" && typeof input[b] === "string" ? `${input[a]}: ${input[b]}` : undefined);
  const said = pair("to", "message") ?? pair("name", "prompt") ?? input.message;
  if (typeof said === "string") return { tool, what: gist(said, 120) };
  for (const key of ["command", "file_path", "path", "pattern", "url", "query", "description", "to", "name", "prompt"]) {
    if (typeof input[key] === "string") return { tool, what: flat(input[key], 120) };
  }
  return { tool, what: "" };
}

/** The line under a member whose turn runs: its latest tool call or text in this turn. */
function liveLine(run: RunPaths, record: RunRecord, name: string, state: MemberState): string {
  const latest = readTranscript(run, name, 64 * 1024)
    .filter((line) => line.turn === state.turn && line.role !== "user" && (line.kind === "toolCall" || line.kind === "text") && line.text.trim())
    .at(-1);
  let what = '<span class="muted">starts its turn</span>';
  if (latest?.kind === "toolCall") {
    const { tool, what: input } = toolSummary(latest);
    what = `<span class="tool">${escapeHtml(tool)}</span> <code>${escapeHtml(input)}</code>`;
  } else if (latest) what = `<span class="said">${escapeHtml(gist(latest.text, 160))}</span>`;
  return `<div class="live" id="live-${escapeHtml(name)}"><span class="pulse"></span><a href="${memberHref(record.id, name)}">${escapeHtml(name)}</a> ${what}</div>`;
}

/** The lines under the thread: each member at work, each that waits for its helpers, and each the person holds. */
function liveLines(run: RunPaths, record: RunRecord, status: Shown): string {
  if (status !== "running") return "";
  return Object.entries(readMembers(run))
    .flatMap(([name, state]) => {
      if (state.hold && alive(state.hold.pid)) return [`<div class="live held" id="live-${escapeHtml(name)}"><a href="${memberHref(record.id, name)}">${escapeHtml(name)}</a> is open in your terminal, from <code>sous2 join</code></div>`];
      if (state.running) return [liveLine(run, record, name, state)];
      if (state.waits) return [`<div class="live waits" id="live-${escapeHtml(name)}"><a href="${memberHref(record.id, name)}">${escapeHtml(name)}</a> waits for its helpers</div>`];
      return [];
    })
    .join("\n");
}

/** The questions to the person, each with what answers it: Approve and Send back, or Answer. */
function asks(run: RunPaths): string {
  return openQuestions(run)
    .map((open) => {
      const member = escapeHtml(open.from);
      const buttons = open.approval
        ? `<button type="button" class="primary" data-act="approve" data-member="${member}">Approve</button><button type="button" data-act="send-back" data-member="${member}">Send back</button>`
        : `<button type="button" class="primary" data-act="answer" data-member="${member}">Answer</button>`;
      return `<div class="ask" id="ask-${member}">\n<p class="ask-head"><a href="#m${open.seq}">${member}</a> ${open.approval ? "waits for your approval" : "waits for you"}</p>\n<p class="ask-text">${escapeHtml(gist(open.text, 600))}</p>\n<div class="ask-actions">${buttons}</div>\n</div>`;
    })
    .join("\n");
}

/** The members that hold the work: those at work, and the person while a member waits for an answer. Else those whose work goes on next. */
function litOf(run: RunPaths, record: RunRecord, status: Shown): Set<string> {
  if (status === "done") return new Set();
  const members = readMembers(run);
  const lit = new Set(status === "running" ? Object.keys(members).filter((name) => members[name]!.running) : []);
  if (openQuestions(run).length) lit.add(PERSON);
  if (lit.size) return lit;
  const unread = new Set(readMessages(run).filter((m) => !m.read).map((m) => m.to));
  return new Set(Object.keys(record.team.members).filter((name) => members[name]?.goOn || members[name]?.waits || unread.has(name)));
}

/** How many turns a member has had, the one that runs now counted. */
function turnCount(state: MemberState): string {
  const turns = Math.max(state.turn ?? 0, state.turns ?? 0);
  return `${turns} ${turns === 1 ? "turn" : "turns"}`;
}

/** The side of a run's page: the team as a graph, and each member with its transcript and its helpers. */
function side(run: RunPaths, record: RunRecord, status: Shown): string {
  const states = readMembers(run);
  const graph = teamGraph(record.team, { lit: litOf(run, record, status), asking: openQuestions(run).map((open) => open.from), href: (name) => memberHref(record.id, name) });
  const helpers = helpersOf(run);
  const members = Object.keys(record.team.members).map((name) => {
    const state = states[name] ?? {};
    const agent = record.agents[name];
    const about = [agent ? (agent.file ? `${agent.program}, ${agent.file.split("/").at(-1)}` : agent.program) : "", turnCount(state)].filter(Boolean).join(", ");
    const own = helpers
      .filter(({ helper }) => helper.member === name)
      .map(({ run: child, helper }) => `<li class="helper"><a href="${runHref(child.id)}">${escapeHtml(helper.name)}</a> ${badge(shownStatus(readRecord(child)!))}</li>`);
    const folder = state.folder && state.folder !== record.folder ? `<span class="where"><code>${escapeHtml(state.branch ?? state.folder)}</code></span>` : "";
    return `<li class="member${state.running && status === "running" ? " working" : ""}" id="member-${escapeHtml(name)}"><a href="${memberHref(record.id, name)}">${escapeHtml(name)}</a> <span class="about">${escapeHtml(about)}</span>${folder}${own.length ? `\n<ul class="helpers">${own.join("")}</ul>` : ""}</li>`;
  });
  return `<aside id="side" class="side" data-live>\n<h2>Team</h2>\n${graph}\n<ul id="members" class="members">\n${members.join("\n")}\n</ul>\n</aside>`;
}

/** The box: it tells a member, and with no member named it answers the one that asks, else the one at work. */
function box(record: RunRecord): string {
  const options = Object.keys(record.team.members)
    .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
    .join("");
  return `<form id="box" class="box" autocomplete="off">
<textarea name="text" rows="3" placeholder="Answer, or tell a member something. Ctrl or Cmd and Enter sends."></textarea>
<div class="box-row"><label>To <select name="member"><option value="">the one that asks or works</option>${options}</select></label><p id="note" class="note" role="status"></p><button type="submit" class="primary">Send</button></div>
</form>`;
}

/** A run's page, or undefined when there is no such run. */
export function runPage(home: Home, id: string): string | undefined {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record) return undefined;
  const status = shownStatus(record);
  const body = `${head(run, record, status)}
<div class="columns">
<div class="main-column">
<section id="thread" class="thread" data-live>
${thread(run, record)}
${liveLines(run, record, status)}
</section>
<div id="asks" class="asks" data-live>
${asks(run)}
</div>
${box(record)}
</div>
${side(run, record, status)}
</div>`;
  return shell(`${titleOf(record)} · sous2`, body, { status, run: record.id });
}

// A member's transcript.

/**
 * One line of a transcript: a prompt, a text, a tool call and its input, a tool's result, or an
 * error. Its id is its place in the transcript, which only grows, so a refresh of the page finds
 * the same line by it.
 */
function transcriptLine(line: TranscriptLine, at: number): string {
  const sub = line.subagent ? '<span class="tag">subagent</span> ' : "";
  const id = `line-${at}`;
  if (line.kind === "toolCall") {
    const { tool, what } = toolSummary(line);
    let input = line.text;
    try {
      input = JSON.stringify(JSON.parse(line.text), null, 2);
    } catch {
      // The input is not JSON, so it shows as it came.
    }
    return `<details class="line call" id="${id}"><summary>${sub}<span class="tool">${escapeHtml(tool)}</span> <code>${escapeHtml(what)}</code></summary><pre>${escapeHtml(cut(input, 4000))}</pre></details>`;
  }
  if (line.kind === "toolResult") {
    const lines = line.text.split("\n").length;
    return `<details class="line result${line.isError ? " error" : ""}" id="${id}"><summary>${sub}${line.isError ? "error" : "result"}, ${lines} ${lines === 1 ? "line" : "lines"}</summary><pre>${escapeHtml(cut(line.text, 4000))}</pre></details>`;
  }
  if (line.kind === "error") return `<p class="line error" id="${id}">${sub}${escapeHtml(line.text)}</p>`;
  return `<div class="line ${line.role === "user" ? "prompt" : "text"}" id="${id}">${sub}<div class="md">${markdown(line.text)}</div></div>`;
}

/** The text cut to `width` characters, its lines kept. */
function cut(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, width)}\n...` : text;
}

/** A member's transcript, turn by turn, or undefined when there is no such run or member. */
export function transcriptPage(home: Home, id: string, member: string): string | undefined {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record || !Object.hasOwn(record.team.members, member)) return undefined;
  const status = shownStatus(record);
  const turns = new Map<number | undefined, string[]>();
  readTranscript(run, member).forEach((line, at) => turns.set(line.turn, [...(turns.get(line.turn) ?? []), transcriptLine(line, at)]));
  const heading = (turn: number | undefined) => (turn === undefined ? '<h2 class="turn" id="turn-before">Before turns were counted</h2>' : `<h2 class="turn" id="turn-${turn}">Turn ${turn}</h2>`);
  const body = [...turns].map(([turn, lines]) => `${heading(turn)}\n${lines.join("\n")}`).join("\n");
  const state = readMembers(run)[member];
  const now = state?.running && status === "running" ? `\n${liveLine(run, record, member, state)}` : "";
  return shell(
    `${member} · ${titleOf(record)} · sous2`,
    `<section class="head">
<p class="crumbs"><a href="/">Runs</a> / <a href="${runHref(record.id)}">${escapeHtml(titleOf(record))}</a> / ${escapeHtml(member)}</p>
<div class="title-line"><h1>${escapeHtml(member)}</h1></div>
</section>
<section id="transcript" class="transcript" data-live>
${body || '<p class="empty">No turn yet.</p>'}${now}
</section>`,
    { status, run: record.id },
  );
}
