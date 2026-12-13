// The checks of the story 3 scripts. Each reads a world's records, the members' transcripts, the
// session files Claude Code and Codex kept, and the outputs the script saved, prints what it read,
// and exits 1 when a check fails.
//
//   node check-3.mjs <check> <sous home> <world> <started, seconds since 1970> [args...]
//
// It reuses the helpers of check.mjs, which reads the same arguments.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  args,
  calls,
  CLAUDE_CONFIG,
  CODEX_HOME,
  failedChecks,
  home,
  info,
  jsonlFiles,
  lines,
  LUNA,
  memberSettings,
  messages,
  noShapeFile,
  members,
  ok,
  ranAsRecorded,
  record,
  settings,
  shellCalls,
  started,
  startedHelpers,
  transcript,
  world,
} from "./check.mjs";

const text = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
const json = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};
/** A saved command's output: its exit code, its stdout and its stderr, as story-3-4.sh writes them. */
function saved(dir, name) {
  return { code: Number(text(join(dir, `${name}.code`)).trim()), out: text(join(dir, `${name}.out`)), err: text(join(dir, `${name}.err`)), secs: Number(text(join(dir, `${name}.secs`)).trim() || "NaN") };
}
const runs = () => (existsSync(join(home, "runs")) ? readdirSync(join(home, "runs")) : []);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** The Claude Code stream-json lines of a plain session, as `claude -p --output-format stream-json --verbose` printed them. */
function stream(file) {
  return lines(file);
}

/** The Bash commands a plain session ran, from its stream-json: each tool_use of Bash with its result text. */
function streamCommands(file) {
  const uses = new Map();
  const out = [];
  for (const l of stream(file)) {
    for (const b of Array.isArray(l.message?.content) ? l.message.content : []) {
      if (l.type === "assistant" && b.type === "tool_use") {
        const c = { tool: b.name, input: b.input ?? {}, command: b.input?.command ?? "", result: "", isError: false, parent: l.parent_tool_use_id ?? null };
        uses.set(b.id, c);
        out.push(c);
      }
      if (l.type === "user" && b.type === "tool_result" && uses.has(b.tool_use_id)) {
        const c = uses.get(b.tool_use_id);
        c.result = typeof b.content === "string" ? b.content : (b.content ?? []).map((x) => x.text ?? "").join("");
        c.isError = b.is_error === true;
      }
    }
  }
  return out;
}

/** Which skill the plain session loaded, from its stream-json: the Skill calls and the base directory and text of each skill that came back. */
function skillLoads(file) {
  const out = [];
  const calls = streamCommands(file).filter((c) => c.tool === "Skill");
  for (const l of stream(file)) {
    if (l.type !== "user") continue;
    const content = l.message?.content;
    const texts = typeof content === "string" ? [content] : Array.isArray(content) ? content.filter((b) => b.type === "text").map((b) => b.text) : [];
    for (const t of texts) {
      const m = /^Base directory for this skill: (.+)$/m.exec(t);
      if (m) out.push({ dir: m[1].trim(), text: t });
    }
  }
  return { calls, loads: out };
}

/** The plain session's Bash commands that call sous, in order, each with the sous verbs it calls. */
function sousCommands(file) {
  return streamCommands(file)
    .filter((c) => c.tool === "Bash" && /(^|[\s;&|(])sous\s/.test(c.command))
    .map((c) => ({ ...c, verbs: [...c.command.matchAll(/(?:^|[\s;&|(])sous\s+([a-z]+)/g)].map((m) => m[1]) }));
}

/** The runs the plain session made in the scratch sous home, top-level runs first, each with its record. */
function topRuns() {
  return runs()
    .map((id) => ({ id, r: record(id) }))
    .filter((x) => !x.r.parent)
    .sort((a, b) => a.r.createdAt.localeCompare(b.r.createdAt));
}


/** The rollout Codex kept for a thread: its user texts, each shell call as the model wrote it, each command that ran with its exit code and output, and each review of a request from it. */
function codexThread(sessionId) {
  const files = jsonlFiles(join(CODEX_HOME, "sessions")).filter((f) => statSync(f).mtimeMs >= started - 60_000);
  const own = files.find((f) => f.includes(sessionId));
  if (!own) return undefined;
  const texts = [];
  const shell = [];
  const commands = [];
  const turns = [];
  for (const line of lines(own)) {
    const p = line.payload ?? {};
    if (line.type === "turn_context") turns.push({ model: p.model, effort: p.effort });
    if (line.type === "response_item" && p.type === "message" && p.role === "user") texts.push(...(p.content ?? []).map((c) => c.text ?? "").filter(Boolean));
    if (line.type === "response_item" && (p.type === "custom_tool_call" || p.type === "function_call")) {
      const input = String(p.input ?? p.arguments ?? "");
      if (/exec_command|shell/.test(`${p.name} ${input}`)) shell.push({ at: line.timestamp, input, escalated: input.includes("require_escalated") });
    }
    const item = p.item;
    if (line.type === "event_msg" && p.type === "item_completed" && item?.type === "CommandExecution") commands.push({ at: line.timestamp, command: item.command?.at(-1) ?? "", exitCode: item.exit_code, output: item.aggregated_output ?? "" });
  }
  const reviews = [];
  for (const f of files) {
    const [meta] = lines(f);
    if (meta?.payload?.parent_thread_id !== sessionId || meta.payload.thread_source !== "guardian_review") continue;
    for (const line of lines(f)) {
      const p = line.payload ?? {};
      if (line.type !== "response_item" || p.type !== "message" || p.role !== "assistant") continue;
      const t = (p.content ?? []).map((c) => c.text ?? "").join("");
      try {
        const v = JSON.parse(t);
        reviews.push({ at: line.timestamp, outcome: v.outcome, rationale: v.rationale });
      } catch {
        reviews.push({ at: line.timestamp, outcome: "unreadable", rationale: t.slice(0, 200) });
      }
    }
  }
  return { file: own, texts, shell, commands, turns, reviews };
}

/** Each line of a run's messages.jsonl, as written: messages, read lines, nobody lines and notes. */
const thread = (id) => lines(join(home, "runs", id, "messages.jsonl"));

/** The file Claude Code kept for a session id, under CLAUDE_CONFIG_DIR's projects. */
function sessionFile(sessionId) {
  const projects = join(CLAUDE_CONFIG, "projects");
  if (!existsSync(projects)) return undefined;
  const dir = readdirSync(projects).find((d) => existsSync(join(projects, d, `${sessionId}.jsonl`)));
  return dir === undefined ? undefined : join(projects, dir, `${sessionId}.jsonl`);
}

/**
 * Each text a member's session took in: on Claude Code, its user texts and the messages it took in
 * during a running turn, which it keeps as queued_command attachments; on Codex, the user texts of
 * its rollout. sous puts its notes at the head of these texts.
 */
function sessionTexts(id, member) {
  const sessionId = members(id)[member]?.sessionId;
  if (!sessionId) return [];
  const program = record(id).agents[member]?.program ?? "claude";
  if (program === "codex") return codexThread(sessionId)?.texts ?? [];
  const file = sessionFile(sessionId);
  const out = [];
  for (const line of file ? lines(file) : []) {
    if (line.type === "attachment" && line.attachment?.type === "queued_command") for (const b of line.attachment.prompt ?? []) if (b.type === "text" && typeof b.text === "string") out.push(b.text);
    if (line.type !== "user" || line.isMeta || line.message?.role !== "user") continue;
    const content = line.message.content;
    if (typeof content === "string") out.push(content);
    else if (Array.isArray(content)) for (const b of content) if (b.type === "text" && typeof b.text === "string") out.push(b.text);
  }
  return out;
}

/** What Claude Code says a session cost, from its last cost-state line. */
function sessionCost(sessionId) {
  const file = sessionFile(sessionId);
  let usd;
  for (const line of file ? lines(file) : []) if (line.type === "cost-state" && typeof line.totalCostUSD === "number") usd = line.totalCostUSD;
  return usd;
}

/** The tokens a Codex rollout used, from its last token_count event. */
function tokenCount(file) {
  let total = 0;
  for (const line of lines(file)) if (line.type === "event_msg" && line.payload?.type === "token_count") total = line.payload.info?.total_token_usage?.total_tokens ?? total;
  return total;
}

/** The rows of `sous status --tree <lead> --json` as the script saved them, the lead's first. */
function treeRows(file, lead) {
  const rows = json(file) ?? [];
  ok(rows[0]?.id === lead && rows[0]?.depth === 0, `sous status --tree --json lists the lead ${lead} first, then ${rows.length - 1} helper(s)`);
  return rows;
}

/** One helper's row of the tree: its starter, what it is and runs on, where, and that the lead said why. */
function helperRow(row, lead, kind, member, place) {
  ok(row.depth === 1 && row.starter?.run === lead && row.starter?.member === "agent", `${row.name}, run ${row.id}, is a helper that agent of run ${lead} started`);
  ok(row.status === "done", `${row.name} is ${row.status}`);
  ok(row.kind === kind, `${row.name} is a ${row.kind}; the walk-through wants a ${kind}`);
  const [m, ...more] = row.members ?? [];
  ok(more.length === 0 && m?.name === member.name && m.harness === member.harness && m.model === member.model && m.effort === member.effort, `${row.name} runs ${JSON.stringify(row.members)}; the walk-through wants ${JSON.stringify([member])}`);
  ok(row.place === place, `${row.name} works in a ${row.place}`);
  ok((row.why ?? "").trim().length > 0, `the lead said why it started ${row.name}: ${JSON.stringify(row.why)}`);
}

/** No file held the walk-through's shape: no workflow in the project or the home, a run from a prompt with one member, agent, and its helpers from its starts. */
function walkShape(lead, n) {
  const r = record(lead);
  noShapeFile(lead);
  ok(!existsSync(join(r.projectDir, ".sous", "workflows")) && !existsSync(join(home, "workflows")), "the project and the sous home have no workflows folder");
  ok(Object.keys(r.team.members).join(",") === "agent", `the run is the prompt's one member: ${Object.keys(r.team.members).join(", ")}`);
  ok((r.helpers ?? []).length === n, `the lead's record has ${(r.helpers ?? []).length} helper(s); the walk-through has ${n}`);
  ok(calls(lead, "agent", "__start").filter((c) => !c.isError).length >= n, "each helper came from a call to start in the lead's turns");
}

/** The lead's one member runs on what the script set. */
function leadOn(lead, want) {
  const [m] = memberSettings(record(lead));
  ok(m.harness === want.harness && m.model === want.model && m.effort === want.effort, `the lead, ${m.name}, runs on ${m.harness}, ${m.model}, ${m.effort}`);
}

/**
 * Walk-through a, step 5: the lead ends its turn with no handoff to wait for its helpers, and sous
 * sends no "Continue". The lead had more turns than its first, and no prompt of its turns is the
 * Continue sous sends after a turn with no handoff.
 */
function waitedWithoutContinue(lead) {
  const prompts = transcript(lead, "agent").filter((l) => l.role === "user" && l.kind === "text");
  const continues = prompts.filter((l) => /^Continue(, or hand off when you are done| the task)\.$/.test(l.text.trim()));
  ok(prompts.length > 1 && continues.length === 0, `the lead had ${prompts.length} prompts, and sous sent it no "Continue" while it waited for its helpers${continues.length ? `, but did in turn(s) ${continues.map((l) => l.turn).join(", ")}` : ""}`);
}

/**
 * sous's own words in a walk-through, which the model does not write: the reply to each start that
 * worked, the note on each helper's result, and the reply to the lead's handoff to done. `says`
 * gives the reply's text after "run <id>: " for a helper; the check holds the reply to it.
 */
function sousWords(lead, hs, says) {
  for (const h of hs) {
    const want = `Started the helper ${h.name}, run ${h.id}: ${says(h)} Its result comes to you as a message from ${h.name}. Go on with your work, or end your turn without a handoff to wait for the result.`;
    ok(h.call.result === want, `start's reply for ${h.name} is ${JSON.stringify(want)}${h.call.result === want ? "" : `; it was ${JSON.stringify(h.call.result)}`}`);
  }
  const texts = sessionTexts(lead, "agent");
  // Section 5.4: a note ends with "The message below is from <name>.". When a later message came in
  // the same turn, the helper's result is an earlier message: its part holds sous's sentences, a
  // blank line, the header "An earlier message to you, from <name>:", a blank line and the result.
  for (const h of hs) {
    const done = `The helper ${h.name}, run ${h.id}, is done.`;
    const last = texts.some((t) => t.includes(done) && t.includes(`The message below is from ${h.name}.`));
    const header = `\n\nAn earlier message to you, from ${h.name}:\n\n`;
    const earlier = texts.flatMap((t) => t.split("\n\n---\n\n")).some((p) => p.startsWith(done) && !p.slice(done.length).split(header)[0].includes("\n\n") && p.endsWith(`${header}${resultOf(lead, h.name)}`));
    ok(last || earlier, `the note on ${h.name}'s result ends with "The message below is from ${h.name}.", or its part of a later note holds "An earlier message to you, from ${h.name}:" and the result${last ? "" : earlier ? " (the second, as section 5.4 says when a later message comes in the same turn)" : ""}`);
  }
  // A run of one member offers handoff with no "to", since done is the only place to hand to.
  const done = calls(lead, "agent", "__handoff").filter((c) => (c.input.to ?? "done") === "done");
  const reply = "Handed to done: the run ends with your message as its result. End your turn now.";
  ok(done.length === 1 && done[0].result === reply, `the lead handed to done once, and sous replied ${JSON.stringify(reply)}${done.length === 1 && done[0].result === reply ? "" : `; it handed ${done.length} time(s): ${JSON.stringify(done.map((c) => c.result))}`}`);
}

/** The text of the last result a helper sent the lead: a message from it to agent, with no by. */
const resultOf = (lead, name) => thread(lead).filter((m) => "seq" in m && m.from === name && m.to === "agent" && !m.by).at(-1)?.text;

/**
 * Walk-throughs a (6 and 7) and b (3): each result comes to the lead after a note on it, and the
 * result follows the note. The note's count names the helpers whose results the lead has not had
 * yet, in the order the lead started them, and the last note says none still works. A helper whose
 * result reached the thread while sous wrote a note may be left out of that note's count, when its
 * own note comes next. `between` gives what a note says between "is done." and the count, such as
 * the branch and folder in walk-through b.
 */
function resultNotes(lead, between = () => "") {
  const texts = sessionTexts(lead, "agent");
  const mine = record(lead).helpers ?? [];
  const words = (list) =>
    list.length === 0
      ? "No helper of yours still works."
      : mine.length === 1
        ? `Your one helper still works: ${list[0].name}.`
        : `${list.length} of your ${mine.length} helpers still ${list.length === 1 ? "works" : "work"}: ${list.map((h) => h.name).join(", ")}.`;
  const isDone = (h) => `The helper ${h.name}, run ${h.id}, is done.`;
  const had = [];
  const order = [];
  let last = "";
  for (const [i, t] of texts.entries()) {
    const said = mine.filter((h) => t.includes(isDone(h)) && !had.includes(h.name));
    if (said.length === 0) continue;
    had.push(...said.map((h) => h.name));
    order.push(said.map((h) => h.name).join(" and "));
    const working = mine.filter((h) => !had.includes(h.name));
    const next = texts.slice(i + 1).find((x) => mine.some((h) => x.includes(isDone(h)))) ?? "";
    const counts = [words(working), words(working.filter((h) => !next.includes(isDone(h))))];
    const count = counts.find((c) => said.every((h) => t.includes(`${isDone(h)}${between(h)}`)) && t.includes(`. ${c} `));
    ok(count !== undefined, `the note on ${said.map((h) => h.name).join(" and ")}'s result says ${said.map((h) => JSON.stringify(`${isDone(h)}${between(h)}`)).join(" and ")}, then ${JSON.stringify(counts[0])}${count === undefined ? `; it was ${JSON.stringify(t.slice(0, 600))}` : ""}`);
    last = count ?? "";
    const after = texts.slice(i, i + 1 + said.length).join("\n");
    for (const h of said) ok(resultOf(lead, h.name) !== undefined && after.includes(resultOf(lead, h.name)), `${h.name}'s result follows its note: ${JSON.stringify((resultOf(lead, h.name) ?? "").slice(0, 120))}`);
  }
  ok(had.length === mine.length, `the lead had a note on each of its ${mine.length} helpers' results, in this order: ${order.join(", then ")}`);
  ok(last === "No helper of yours still works.", `the last note says "No helper of yours still works."${last === "No helper of yours still works." ? "" : `; it said ${JSON.stringify(last)}`}`);
  info(`the results came ${order.length === mine.length ? "one per note, as the walk-through says" : `in ${order.length} notes for ${mine.length} helpers`}`);
}

/**
 * Walk-through a, step 8: the lead read each helper's proposal after its result came, and before it
 * handed to done. Each line of the file is in what the lead's tools gave it, whether it read the
 * file with a shell command or with Read, which puts a line number before each line.
 */
function readProposals(lead, folder, names) {
  const ls = transcript(lead, "agent");
  const handoffAt = ls.findIndex((l) => l.kind === "toolCall" && (l.toolName ?? "").endsWith("__handoff"));
  for (const name of names) {
    const result = resultOf(lead, name);
    const from = ls.findIndex((l) => l.role === "user" && l.kind === "text" && result !== undefined && l.text.includes(result));
    const seen = ls.slice(Math.max(from, 0), handoffAt).filter((l) => l.kind === "toolResult").map((l) => l.text).join("\n");
    const file = text(join(folder, "proposals", `${name}.md`));
    const want = file.split("\n").map((x) => x.trim()).filter(Boolean);
    const missed = want.filter((x) => !seen.includes(x));
    ok(from >= 0 && handoffAt > from && want.length > 0 && missed.length === 0, `the lead read proposals/${name}.md, all ${want.length} lines, after ${name}'s result came and before its handoff${missed.length ? `; it did not see ${JSON.stringify(missed.slice(0, 3))}` : ""}`);
  }
}

const checks = {

  // Gate 1. args: the task's kind (parts, team or saved), the session's stream-json file. Checks
  // the session loaded the branch's skill and started the shape the kind names, by its sous
  // commands and the records in the world's sous home.
  shape() {
    const [kind, file] = args;
    const real = (p) => {
      try {
        return realpathSync(p);
      } catch {
        return p;
      }
    };
    const project = join(world, "project");
    const s = stream(file);
    const init = s.find((l) => l.type === "system" && l.subtype === "init");
    info(`the session: Claude Code ${init?.claude_code_version}, model ${init?.model}, permission mode ${init?.permissionMode}, skills it could load: ${(init?.skills ?? []).join(", ")}`);
    const models = [...new Set(s.filter((l) => l.type === "assistant").map((l) => l.message?.model))];
    ok(models.length > 0 && models.every((m) => /sonnet/.test(m ?? "")), `the session's answers came from ${models.join(", ")}`);

    // The skill it read.
    const branchDir = real(join(project, ".claude", "skills", "sous"));
    const { calls: skillCalls, loads } = skillLoads(file);
    for (const c of skillCalls) info(`Skill call ${JSON.stringify(c.input)} -> ${c.isError ? "ERROR " : ""}${c.result.slice(0, 120)}`);
    for (const l of loads) info(`a skill loaded from ${l.dir}: ${l.text.length} characters, ${l.text.includes("## Lead with helpers") ? "with" : "without"} "## Lead with helpers" and ${l.text.includes("### Pick the shape") ? "with" : "without"} "### Pick the shape"`);
    const reads = streamCommands(file).filter((c) => c.tool === "Read" && real(String(c.input.file_path ?? "")).startsWith(branchDir));
    for (const c of reads) info(`Read ${c.input.file_path}`);
    const branch = loads.filter((l) => real(l.dir) === branchDir && l.text.includes("## Lead with helpers") && l.text.includes("### Pick the shape"));
    ok(branch.length > 0 || reads.some((c) => c.result.includes("## Lead with helpers")), `the session read the branch's skill, the copy of packages/cli/skill/sous/SKILL.md in the project's .claude/skills/sous, with its "Lead with helpers" section`);
    const others = loads.filter((l) => basename(l.dir) === "sous" && real(l.dir) !== branchDir);
    ok(others.length === 0, `no other sous skill loaded${others.length ? `: ${others.map((o) => o.dir).join(", ")}` : ""}`);

    // What it ran, and what the records say.
    const all = streamCommands(file);
    const cmds = sousCommands(file);
    for (const c of cmds) info(`$ ${c.command.slice(0, 500)}\n       -> ${c.isError ? "ERROR " : ""}${c.result.slice(0, 300).replace(/\n/g, "\n          ")}`);
    const mktemp = all.filter((c) => c.tool === "Bash" && /mktemp\s+(-\S*d|-d)/.test(c.command));
    const tmpDirs = mktemp.flatMap((c) => c.result.split("\n").map((x) => x.trim()).filter((x) => x.startsWith("/")));
    const checksRun = cmds.filter((c) => c.verbs.includes("check") && !/\bchangelog\b/.test(c.command));
    const tops = topRuns();
    for (const t of tops) info(`run ${t.id}, ${t.r.status}: ${t.r.workflow ? `workflow ${t.r.workflow.name}, file ${t.r.workflow.file}` : "from a prompt"}, inputs ${JSON.stringify(t.r.inputs)}, members ${memberSettings(t.r).map((m) => `${m.name} on ${m.harness} ${m.model} ${m.effort}`).join(", ")}, ${(t.r.helpers ?? []).length} helpers; brief: ${JSON.stringify(t.r.brief.slice(0, 160))}`);
    const wfDir = join(project, ".sous", "workflows");
    const wfFiles = existsSync(wfDir) ? readdirSync(wfDir) : [];
    ok(wfFiles.join(",") === "changelog.md" && text(join(wfDir, "changelog.md")) === text(join(world, "changelog.orig.md")), `the project's .sous/workflows holds only the saved changelog.md, unchanged: ${wfFiles.join(", ")}`);
    const homeWf = join(home, "workflows");
    ok(!existsSync(homeWf) || readdirSync(homeWf).length === 0, "the sous home holds no workflow file");
    const settingsOk = (t) => memberSettings(t.r).every((m) => m.harness === "claude" && m.model === "haiku" && m.effort === "low");

    if (kind === "parts") {
      ok(tops.length === 3, `the session started ${tops.length} runs, one per part`);
      ok(tops.length > 0 && tops.every((t) => !t.r.workflow && Object.keys(t.r.team.members).length === 1), "each is a run of one member from a prompt, with no workflow file");
      const docs = ["docs/slugify.md", "docs/title-case.md", "docs/truncate.md"];
      const named = tops.map((t) => docs.filter((d) => t.r.brief.includes(d)));
      ok(named.length === 3 && named.every((n) => n.length === 1) && new Set(named.flat()).size === 3, `each run's prompt names one doc, and together they name the three: ${named.map((n) => n.join(" + ") || "none").join(", ")}`);
      ok(mktemp.length === 0 && checksRun.length === 0, "the session wrote and checked no workflow file");
      ok(tops.every((t) => (t.r.helpers ?? []).length === 0), "no run started helpers of its own");
      ok(tops.length > 0 && tops.every(settingsOk), "each runs on Claude Code, Haiku, low, as the prompt asked");
    } else if (kind === "team") {
      ok(mktemp.length > 0, `the session made a folder with mktemp -d: ${mktemp.map((c) => JSON.stringify(c.command.split("\n")[0].slice(0, 100))).join(", ") || "none"}`);
      ok(tops.length === 1, `the session started ${tops.length} run(s)`);
      const t = tops[0];
      const wf = t?.r.workflow;
      // mktemp -d prints its folder only when the command runs alone. In a chain such as
      // d=$(mktemp -d) && cat > $d/x.md ..., the folder is the one that holds the file: a new folder
      // right under the temp folder, made after the world began, and not the world.
      const file = wf === undefined ? undefined : real(wf.file);
      const named = file !== undefined && tmpDirs.some((d) => file.startsWith(real(d) + sep));
      const rel = file === undefined ? ".." : relative(real(tmpdir()), file);
      const top = rel.startsWith("..") || !rel.includes(sep) ? undefined : join(real(tmpdir()), rel.split(sep)[0]);
      const fresh = top !== undefined && top !== real(world) && statSync(top).isDirectory() && statSync(top).birthtimeMs >= started;
      ok(named || fresh, `the run came from the file ${wf?.file}, in a new temp folder: ${named ? "the one mktemp printed" : fresh ? `${top}, made after the world began, right under the temp folder` : "none that mktemp made"}`);
      const has = (c, verb) => c.tool === "Bash" && new RegExp(`\\bsous\\s+${verb}\\b`).test(c.command) && wf !== undefined && c.command.includes(basename(wf.file));
      // sous check passed when it printed that the file is fine. A Bash call that chains it with a
      // command that fails later still shows that line. The run that counts is the one whose id the
      // sous run printed: an earlier sous run that sous refused started nothing.
      const checkAt = all.findIndex((c) => has(c, "check") && wf !== undefined && c.result.includes(`${basename(wf.file)} is fine.`));
      const runAt = all.findIndex((c) => has(c, "run") && t !== undefined && c.result.includes(t.id));
      const before = checkAt >= 0 && runAt >= 0 && (checkAt < runAt || (checkAt === runAt && all[runAt].command.search(/sous\s+check/) < all[runAt].command.search(/sous\s+run/)));
      ok(before, `sous check passed on that file before sous run started it (commands ${checkAt + 1} and ${runAt + 1} of ${all.length})`);
      const ms = t ? Object.entries(t.r.team.members) : [];
      const loop = ms.some(([a, m]) => Object.keys(m.to).some((b) => t.r.team.members[b] && Object.keys(t.r.team.members[b].to).includes(a)));
      ok(ms.length >= 2 && loop, `its team: ${ms.map(([n, m]) => `${n} hands to ${Object.keys(m.to).join(", ")}`).join("; ")}; a member can send the work back`);
      ok(t !== undefined && settingsOk(t), "every member runs on Claude Code, Haiku, low, as the prompt asked");
    } else if (kind === "saved") {
      ok(tops.length === 1, `the session started ${tops.length} run(s)`);
      const t = tops[0];
      const wf = t?.r.workflow;
      ok(wf?.name === "changelog" && real(wf.file) === real(join(wfDir, "changelog.md")), `the run came from the saved workflow ${wf?.name}, file ${wf?.file}`);
      ok(t?.r.inputs.version === "0.4.0", `with its input version ${t?.r.inputs.version}`);
      const byName = cmds.filter((c) => /\bsous\s+run\s+(\S+\s+)*changelog\b/.test(c.command));
      ok(byName.length > 0, `the session started it by its name: ${byName.map((c) => c.command.slice(0, 120)).join(" | ")}`);
      ok(mktemp.length === 0, "the session wrote no new workflow file");
      ok(t !== undefined && settingsOk(t), "its member runs on Claude Code, Haiku, low, as the workflow file says");
    } else {
      ok(false, `no kind ${kind}`);
    }
  },

  // Gate 3. args: the lead's run id, the program the lead runs on (codex or claude), the attempt's
  // folder of saved outputs. Prints WENT_THROUGH=yes or no last.
  tell() {
    const [lead, program, dir] = args;
    const before = failedChecks();
    const r = record(lead);
    noShapeFile(lead);
    const lm = memberSettings(r)[0];
    const want = program === "codex" ? { harness: "codex", model: LUNA, effort: "low" } : { harness: "claude", model: "sonnet", effort: "low" };
    ok(lm.harness === want.harness && lm.model === want.model && lm.effort === want.effort, `the lead, ${lm.name}, runs on ${lm.harness}, ${lm.model}, ${lm.effort}`);
    ok(r.status === "done", `the lead's run is ${r.status}`);
    const hs = startedHelpers(lead);
    ok(hs.length === 1, `the lead started one helper: ${hs.map((h) => `${h.name}, run ${h.id}`).join(", ")}`);
    const h = hs[0];
    if (!h) return console.log("WENT_THROUGH=no");
    const [hm] = memberSettings(h.record);
    ok(hm.harness === "claude" && hm.model === "haiku" && hm.effort === "low", `the helper's member ${hm.name} runs on ${hm.harness}, ${hm.model}, ${hm.effort}`);

    // The lead's sous tell, from its own shell.
    const tells = shellCalls(lead, "agent").filter((c) => /\bsous\s+tell\b/.test(c.command));
    for (const c of tells) info(`the lead's shell, turn ${c.turn}: ${JSON.stringify(c.command.slice(0, 300))} -> ${JSON.stringify(c.result.slice(0, 200))}`);
    ok(tells.length > 0 && tells.every((c) => c.command.includes(h.id) || c.command.includes(h.name)), `the lead ran sous tell on the helper in its shell ${tells.length} time(s)`);

    // The message in the helper's thread, with by naming the lead, while the helper worked, and read.
    const hthread = thread(h.id);
    const got = hthread.filter((m) => "seq" in m && m.by?.run === lead && m.by?.member === "agent");
    for (const m of got) info(`the helper's thread #${m.seq} at ${m.at}: from ${m.from} to ${m.to}, by ${JSON.stringify(m.by)}: ${JSON.stringify(m.text)}`);
    ok(got.length >= 1, `the helper's thread has ${got.length} message(s) whose by names agent of run ${lead}`);
    const m = got[0];
    const lines_ = transcript(h.id, hm.name);
    const first = lines_[0]?.at ?? 0;
    const ended = new Date(h.record.endedAt ?? 0).getTime();
    const at = m ? new Date(m.at).getTime() : 0;
    ok(m && at > first && at < ended, `it came while the helper worked: after its first transcript line at ${new Date(first).toISOString()} and before it ended at ${h.record.endedAt}`);
    const read = m && hthread.find((l) => l.read === m.seq);
    ok(read !== undefined, `the helper read it: its thread has a read line for #${m?.seq}${read ? ` at ${read.at}` : ""}`);
    const took = m && lines_.find((l) => l.role === "user" && l.kind === "text" && l.text.includes(m.text));
    info(`the helper's transcript ${took ? `took the text in turn ${took.turn} at ${new Date(took.at).toISOString()}` : "shows no user text with it"}`);
    const file = join(dir, "lines.txt");
    const written = existsSync(file) ? readFileSync(file, "utf8") : "";
    ok(/EXTRA-TOLD/.test(written), `the helper did what the message said: lines.txt has ${written.split("\n").filter(Boolean).length} lines, the last ${JSON.stringify(written.trim().split("\n").at(-1))}`);
    const wentThrough = failedChecks() === before;

    // How the command went, from the Codex session's log.
    if (program === "codex") {
      const sessionId = members(lead).agent?.sessionId;
      const kept = sessionId ? codexThread(sessionId) : undefined;
      if (ok(kept !== undefined, `Codex kept the lead's thread ${sessionId}`)) {
        const asked = kept.shell.filter((c) => /sous\s+tell/.test(c.input));
        for (const c of asked) info(`rollout ${c.at}: ${c.escalated ? "ESCALATED request" : "in the sandbox"}: ${c.input.slice(0, 300)}`);
        for (const c of kept.commands.filter((x) => /sous\s+tell/.test(x.command))) info(`rollout ${c.at}: ran ${JSON.stringify(c.command.slice(0, 200))}, exit ${c.exitCode}: ${JSON.stringify(c.output.slice(0, 200))}`);
        for (const v of kept.reviews) info(`auto_review ${v.at}: ${v.outcome}: ${v.rationale}`);
        info(`ROW escalated: ${asked.some((c) => c.escalated) ? `yes, ${asked.filter((c) => c.escalated).length} of ${asked.length}` : `no, ${asked.length} call(s) in the sandbox`} | reviews: ${kept.reviews.map((v) => v.outcome).join(", ") || "none"} | exit codes: ${kept.commands.filter((x) => /sous\s+tell/.test(x.command)).map((x) => x.exitCode).join(", ")}`);
        ok(kept.turns.length > 0 && kept.turns.every((t) => t.model === LUNA && t.effort === "low"), `the lead's ${kept.turns.length} Codex turns ran on ${[...new Set(kept.turns.map((t) => `${t.model} at ${t.effort}`))].join(", ")}`);
      }
    } else {
      info("the lead runs on Claude Code, so no Codex log or review applies to this attempt");
    }
    ranAsRecorded(lead);
    ranAsRecorded(h.id);
    console.log(`WENT_THROUGH=${wentThrough ? "yes" : "no"}`);
  },
  // Gate 2a: the council. args: the lead's run id, the form (claude or codex), the file of
  // `sous status --tree <lead> --json`.
  walk_a() {
    const [lead, form, treeFile] = args;
    const third = form === "codex" ? { name: "p-codex", harness: "codex", model: LUNA, effort: "low", bad: "gpt-5", program: "Codex" } : { name: "p-three", harness: "claude", model: "haiku", effort: "low", bad: "haiku-3", program: "Claude Code" };
    const r = record(lead);
    walkShape(lead, 3);
    leadOn(lead, { harness: "claude", model: "sonnet", effort: "low" });
    ok(r.status === "done", `the lead's run ${lead} is ${r.status}`);

    // 1. The lead read the catalog in its shell before its first start.
    const lines_ = transcript(lead, "agent");
    const catalogAt = lines_.findIndex((l) => l.kind === "toolCall" && /Bash|exec|shell/.test(l.toolName ?? "") && /\bsous catalog\b/.test(l.text));
    const startAt = lines_.findIndex((l) => l.kind === "toolCall" && (l.toolName ?? "").endsWith("__start"));
    ok(catalogAt >= 0 && catalogAt < startAt, `the lead ran sous catalog in its shell (transcript line ${catalogAt + 1}) before its first start (line ${startAt + 1})`);

    // 4. The model the person asked for was refused with the program's list, and left no run.
    const starts = calls(lead, "agent", "__start");
    const refused = starts.filter((c) => settings(c.input.set).model === third.bad);
    for (const c of refused) info(`start with model=${third.bad}, turn ${c.turn}: ${c.isError ? "ERROR " : ""}${c.result}`);
    const want = new RegExp(`^set model=${third.bad}: ${third.program} has no model ${third.bad}\\. It lists: [^\\n]*\\b${third.model}\\b`);
    ok(refused.length >= 1 && refused.every((c) => c.isError && want.test(c.result)), `start refused model=${third.bad} with ${third.program}'s list, which names ${third.model}`);
    ok(runs().length === 4, `the sous home has ${runs().length} runs, the lead and its three helpers, so the refused call left none`);

    // 2 and 3. Three plain sessions in the lead's folder, on what the lead set, each with a why.
    const rows = treeRows(treeFile, lead);
    const top = rows[0];
    const helpers = rows.slice(1);
    ok(helpers.map((h) => h.name).sort().join(",") === ["p-one", "p-two", third.name].sort().join(","), `sous status --tree lists the helpers ${helpers.map((h) => h.name).join(", ")}`);
    for (const row of helpers) {
      const m = row.name === third.name ? third : { harness: "claude", model: "haiku", effort: "low" };
      helperRow(row, lead, "session", { name: row.name, harness: m.harness, model: m.model, effort: m.effort }, "folder");
      ok(row.folder === top?.folder, `${row.name} shares the lead's folder`);
      ok(existsSync(join(top?.folder ?? "", "proposals", `${row.name}.md`)), `${row.name} wrote proposals/${row.name}.md in the shared folder`);
    }
    const hs = startedHelpers(lead);
    ok(hs.length === 3, `each helper came from a start in the lead's turns: ${hs.map((h) => `${h.name} in turn ${h.call.turn}`).join(", ")}`);
    // 2 to 4 and 8. sous's replies, and its note on each result.
    sousWords(lead, hs, (h) => {
      const m = helpers.find((x) => x.id === h.id)?.members?.[0];
      return `a plain session on ${m?.harness === "codex" ? "Codex" : "Claude Code"}, ${m?.model}, ${m?.effort}, since no workflow or agent is named ${h.name}. It shares your folder ${top?.folder}.`;
    });

    // 6 and 7. Each result came in a note that names the helper and its run; the last says none still works.
    const texts = sessionTexts(lead, "agent");
    for (const row of helpers) ok(texts.some((t) => t.includes(`The helper ${row.name}, run ${row.id}, is done.`)), `the lead read "The helper ${row.name}, run ${row.id}, is done."`);
    ok(texts.some((t) => t.includes("No helper of yours still works.")), `the lead read "No helper of yours still works."`);
    // 5. The lead waited with no handoff, and sous sent no Continue.
    waitedWithoutContinue(lead);
    const counts = texts.flatMap((t) => [...t.matchAll(/(\d of your 3 helpers still works?: [^.]*\.|No helper of yours still works\.)/g)].map((m) => m[1]));
    info(`the counts in the lead's notes, in order: ${counts.join(" / ")}`);
    // 6 and 7. Each note's count, and the result after it.
    resultNotes(lead);

    // 8. The lead read the three proposals, and the result names the one it judged best.
    readProposals(lead, top?.folder ?? "", helpers.map((h) => h.name));
    ok(/^WINNER: (p-one|p-two|p-three|p-codex)\b/m.test(r.result ?? ""), `the result's first line names the winner: ${JSON.stringify((r.result ?? "").split("\n")[0])}`);
    ranAsRecorded(lead);
    for (const row of helpers) ranAsRecorded(row.id);
  },

  // Gate 2b: best of three. args: the lead's run id, the file of `sous status --tree <lead> --json`.
  walk_b() {
    const [lead, treeFile] = args;
    const NEW_CASE = 'assert.equal(cache.get("c"), 3);';
    const r = record(lead);
    walkShape(lead, 3);
    leadOn(lead, { harness: "claude", model: "sonnet", effort: "low" });
    ok(r.status === "done", `the lead's run ${lead} is ${r.status}`);
    ok(r.place === "worktree" && r.branch === `sous/${lead}`, `the lead works in its worktree ${r.folder} on ${r.branch}`);
    const git = (cwd, ...a) => {
      try {
        return execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
      } catch {
        return "";
      }
    };

    // 1. The lead committed the new case before it started the builders.
    const hs = startedHelpers(lead);
    const firstStart = Math.min(...hs.map((h) => h.call.at));
    const leadCommits = shellCalls(lead, "agent").filter((c) => /\bgit\b[^\n]*\bcommit\b/.test(c.command));
    ok(leadCommits.some((c) => c.at <= firstStart), `the lead ran git commit before its first start: ${leadCommits.map((c) => JSON.stringify(c.command.slice(0, 100))).join(", ")}`);

    // 2. Three builders of the agent file, each in a worktree of its own, on a branch named after its run.
    const rows = treeRows(treeFile, lead);
    const top = rows[0];
    const helpers = rows.slice(1);
    ok(helpers.map((h) => h.name).sort().join(",") === "builder,builder-2,builder-3", `sous status --tree lists the helpers ${helpers.map((h) => h.name).join(", ")}`);
    for (const row of helpers) {
      helperRow(row, lead, "agent", { name: "builder", harness: "claude", model: "haiku", effort: "low" }, "worktree");
      // The world's sous home is <world>/sous (world.sh). The check names it from the world, so that a
      // could-fail copy of the records, read from another home, still holds the folders to it.
      ok(row.branch === `sous/${row.id}` && row.folder === join(world, "sous", "worktrees", row.id), `${row.name} works in ${row.folder} on ${row.branch}`);
      ok(git(r.projectDir, "show", `${row.branch}:test/cache.test.js`).includes(NEW_CASE), `${row.name}'s branch has the lead's new case`);
      ok(git(r.projectDir, "log", "--oneline", row.branch, "--", "src/cache.js") !== "", `${row.name} committed src/cache.js on its branch: ${git(r.projectDir, "log", "--oneline", "-1", row.branch, "--", "src/cache.js")}`);
    }

    // 3. Each result came in a note that names the helper's branch and folder.
    const texts = sessionTexts(lead, "agent");
    for (const row of helpers) {
      const note = `The helper ${row.name}, run ${row.id}, is done. It worked on the branch ${row.branch} in ${row.folder}.`;
      ok(texts.some((t) => t.includes(note)), `the lead read "${note}"`);
    }
    ok(texts.some((t) => t.includes("No helper of yours still works.")), `the lead read "No helper of yours still works."`);
    // 2, 3 and 6. sous's replies, and its note on each result.
    sousWords(lead, hs, (h) => {
      const row = helpers.find((x) => x.id === h.id);
      return `the agent builder on Claude Code, haiku, low. It works in ${row?.folder} on the branch ${row?.branch}, made from your last commit. Your uncommitted changes are not in it.`;
    });

    // 4 and 5. The lead looked at the branches from its own folder before the command that merged.
    const commands = shellCalls(lead, "agent").map((c) => c.command);
    const at = (re) => commands.findIndex((c) => re.test(c));
    const looks = [/git log --oneline HEAD\.\.\S+/, /git -C \S+ status --short/, /git diff --stat HEAD\.\.\.\S+/, /node test\/cache\.test\.js/];
    const merged = at(/git merge --ff-only \S+/);
    ok(merged >= 0, `the lead ran git merge --ff-only, in its shell command ${merged + 1} of ${commands.length}: ${JSON.stringify(commands[merged]?.slice(0, 160))}`);
    for (const re of looks) ok(at(re) >= 0 && at(re) < merged, `the lead ran ${re} in command ${at(re) + 1}, before the one that merged`);
    // It looked at each builder's branch: the commit at its head is in what the lead's shell
    // printed before the merge, as git log --oneline HEAD..<branch> prints it.
    const shellOut = shellCalls(lead, "agent").slice(0, Math.max(merged, 0)).map((c) => c.result).join("\n");
    for (const row of helpers) {
      const head = git(r.projectDir, "log", "--oneline", "-1", row.branch);
      ok(head !== "" && shellOut.includes(head), `the lead's shell printed ${row.name}'s head "${head}" before the merge`);
    }
    // 3. Each note's count, and the result after it.
    resultNotes(lead, (h) => {
      const row = helpers.find((x) => x.id === h.id);
      return ` It worked on the branch ${row?.branch} in ${row?.folder}.`;
    });

    // 5 and 6. The lead's branch holds the branch it took, the test passes there, and the result names the others.
    const result = r.result ?? "";
    const taken = /^TOOK: (sous\/\S+)/m.exec(result)?.[1]?.replace(/[.,]$/, "");
    const branches = helpers.map((h) => h.branch);
    ok(taken !== undefined && branches.includes(taken), `the result's first line names a builder's branch: ${JSON.stringify(result.split("\n")[0])}`);
    ok(taken !== undefined && git(top.folder, "rev-parse", "HEAD") === git(r.projectDir, "rev-parse", taken), `the lead's branch ${r.branch} is at ${git(top.folder, "rev-parse", "--short", "HEAD")}, the head of ${taken}`);
    let passes = "";
    try {
      passes = execFileSync("node", ["test/cache.test.js"], { cwd: top.folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    } catch (error) {
      passes = String(error.stderr ?? error.message).split("\n")[0];
    }
    ok(passes === "cache test passes", `node test/cache.test.js in the lead's folder prints ${JSON.stringify(passes)}`);
    const notTaken = /^NOT TAKEN: (.*)$/m.exec(result)?.[1] ?? "";
    for (const b of branches.filter((b) => b !== taken)) ok(notTaken.includes(b), `the result names ${b} as not taken`);

    // The builders keep their worktrees and branches until the run is discarded.
    for (const row of helpers) ok(existsSync(row.folder) && git(r.projectDir, "branch", "--list", "--format=%(refname:short)", row.branch) === row.branch, `${row.name} keeps its worktree and its branch`);
    ranAsRecorded(lead);
    for (const row of helpers) ranAsRecorded(row.id);
  },

  // Gate 2c: a hands-off lead, a question and a new instruction. args: the lead's run id, the form
  // (claude or codex), the file of `sous status --tree <lead> --json`.
  walk_c() {
    const [lead, form, treeFile] = args;
    const QUESTION = "The column old_email still has 12 readers. Drop it now, or keep it for one release?";
    const INSTRUCTION = "Also keep the v1 API route for one release.";
    const r = record(lead);
    walkShape(lead, 1);
    leadOn(lead, form === "codex" ? { harness: "codex", model: LUNA, effort: "low" } : { harness: "claude", model: "sonnet", effort: "low" });
    ok(r.status === "done", `the lead's run ${lead} is ${r.status}`);
    ok(r.handsOff === true, "the lead's run is hands-off");

    // 1. A plain session on Claude Code in the lead's folder, on what the lead set.
    const rows = treeRows(treeFile, lead);
    const [top, row] = rows;
    if (!ok(row !== undefined && rows.length === 2, `sous status --tree lists one helper: ${rows.slice(1).map((x) => x.name).join(", ")}`)) return;
    helperRow(row, lead, "session", { name: "migrator", harness: "claude", model: "haiku", effort: "low" }, "folder");
    ok(row.folder === top.folder, "the migrator shares the lead's folder");
    const hs = startedHelpers(lead);

    // 2. The question's route: the migrator asked the person, and sous sent it on to the lead.
    const child = thread(row.id);
    const asked = child.find((m) => "seq" in m && m.from === "migrator" && m.to === "person");
    ok(asked !== undefined && /old_email/.test(asked.text), `the migrator asked the person, #${asked?.seq}: ${JSON.stringify(asked?.text)}`);
    info(`it asked ${asked?.text === QUESTION ? "the question word for word" : "in its own words"}`);
    const leadThread = thread(lead);
    const forwarded = leadThread.find((m) => "seq" in m && m.from === "migrator" && m.to === "agent" && m.by?.run === row.id && m.by.member === "migrator");
    ok(forwarded !== undefined && forwarded.text === asked?.text, `sous sent it on to the lead as it was: #${forwarded?.seq}, from ${forwarded?.from} to ${forwarded?.to}, by ${JSON.stringify(forwarded?.by)}`);
    ok(r.helpers?.[0]?.asked === asked?.seq, `the lead's record has helpers[0].asked = ${r.helpers?.[0]?.asked}, the question's seq`);
    const nobody = leadThread.find((l) => "nobody" in l && l.from === "migrator");
    ok(nobody !== undefined && nobody.starter === "agent", `the lead's thread has a nobody line for it, with starter ${nobody?.starter}, so the result carries the notes`);
    const handed = "Handed to agent, which started this run and answers in the person's place. End your turn now. The answer comes as your next prompt.";
    ok(calls(row.id, "migrator", "__handoff").some((c) => c.input.to === "person" && c.input.message === asked?.text && c.result === handed), `the migrator's handoff to person got the reply ${JSON.stringify(handed)}`);

    // 3. The lead's turn had the note on the question, with the command that answers it.
    const texts = sessionTexts(lead, "agent");
    const note = `The helper migrator, run ${row.id}, asks the question below and waits for your answer. Answer with: sous tell ${row.id} "<answer>". Nobody else answers in this run, so decide, write what you assumed in the notes, and answer.`;
    ok(texts.some((t) => t.includes(note)), `the lead read "${note}"`);
    ok(texts.some((t) => t.includes("migrator waits for your answer.")), `the lead read "migrator waits for your answer."`);
    const whole = `${note} Your one helper still works: migrator. migrator waits for your answer. The message below is from migrator.`;
    const at_ = texts.findIndex((t) => t.includes(whole));
    ok(at_ >= 0 && texts.slice(at_, at_ + 2).join("\n").includes(asked?.text ?? "-"), `the lead's note on the question is, word for word, ${JSON.stringify(whole)}, and the question follows it`);

    // 4. The person's words reached the lead while its turn on the question ran, or as its next prompt.
    const told = leadThread.find((m) => "seq" in m && m.from === "person" && !m.by && !m.brief && m.text === INSTRUCTION);
    const waited = shellCalls(lead, "agent").find((c) => /wait\.sh/.test(c.command));
    ok(told !== undefined && waited !== undefined && new Date(told.at).getTime() >= waited.at, `the person's sous tell is #${told?.seq} at ${told?.at}, after the lead started ./wait.sh in turn ${waited?.turn}`);
    const heard = transcript(lead, "agent").find((l) => l.role === "user" && l.kind === "text" && l.text.includes(INSTRUCTION));
    ok(heard !== undefined || texts.some((t) => t.includes(INSTRUCTION)), `the lead took in the person's words ${heard ? (heard.turn === waited?.turn ? "in its running turn" : `as the prompt of turn ${heard.turn}`) : "in its session"}`);
    ok(leadThread.some((l) => l.read === told?.seq), `the lead's thread has a read line for #${told?.seq}`);

    // 5. The lead answered with sous tell in its shell, and the answer reached the migrator.
    const tells = shellCalls(lead, "agent").filter((c) => /\bsous\s+tell\b/.test(c.command));
    for (const c of tells) info(`the lead's shell, turn ${c.turn}: ${JSON.stringify(c.command.slice(0, 300))} -> ${JSON.stringify(c.result.slice(0, 200))}`);
    ok(tells.some((c) => c.command.includes(row.id) && c.result.includes("Sent to migrator.")), `a sous tell ${row.id} in the lead's shell printed "Sent to migrator."`);
    if (form === "codex") {
      const sessionId = members(lead).agent?.sessionId;
      const kept = sessionId ? codexThread(sessionId) : undefined;
      if (ok(kept !== undefined, `Codex kept the lead's thread ${sessionId}`)) {
        const asked_ = kept.shell.filter((c) => /sous\s+tell/.test(c.input));
        for (const c of asked_) info(`rollout ${c.at}: ${c.escalated ? "ESCALATED request" : "in the sandbox"}: ${c.input.slice(0, 300)}`);
        for (const v of kept.reviews) info(`auto_review ${v.at}: ${v.outcome}: ${v.rationale}`);
        info(`ROW escalated: ${asked_.some((c) => c.escalated) ? "yes" : "no"} | reviews: ${kept.reviews.map((v) => v.outcome).join(", ") || "none"}`);
      }
    }
    const answers = child.filter((m) => "seq" in m && m.to === "migrator" && m.by?.run === lead && m.by.member === "agent");
    for (const m of answers) info(`the migrator's thread #${m.seq}: from ${m.from}, by ${JSON.stringify(m.by)}: ${JSON.stringify(m.text)}`);
    ok(answers.some((m) => /one release/i.test(m.text)), "the lead's answer, by agent of the lead's run, reached the migrator and says to keep the column for one release");
    ok(answers.some((m) => /v1/i.test(m.text)), "the lead passed the person's words on: the answer names the v1 route");
    ok(answers.some((m) => child.some((l) => l.read === m.seq)), "the migrator read the answer");

    // 6. The migrator went on in its session, with the note that names the lead.
    ok(sessionTexts(row.id, "migrator").some((t) => t.includes("The message below is from agent, which started this run.")), `the migrator read "The message below is from agent, which started this run."`);
    // In the same session: the session that took the answer is the one that had the brief and asked.
    const mTexts = sessionTexts(row.id, "migrator");
    const brief = child.find((m) => "seq" in m && m.brief)?.text ?? thread(row.id).find((m) => "seq" in m && m.to === "migrator")?.text;
    ok(brief !== undefined && mTexts.some((t) => t.includes(brief.slice(0, 80))) && answers.some((m) => mTexts.some((t) => t.includes(m.text))), `the migrator took the answer in the session that had its brief, ${members(row.id).migrator?.sessionId}`);
    const migration = text(join(top.folder, "db", "migrate-001.sql"));
    ok(/accounts/i.test(migration), `the migrator wrote db/migrate-001.sql: ${JSON.stringify(migration.slice(0, 300))}`);
    info(`the migration ${/v1/i.test(migration) ? "has" : "lacks"} a line on the v1 route`);
    ok(/accounts/i.test(text(join(top.folder, "db", "schema.sql"))), "the lead renamed the table in db/schema.sql");

    // 7. The lead got the result with no helper left, and the result ends with the notes.
    ok(texts.some((t) => t.includes(`The helper migrator, run ${row.id}, is done.`)), `the lead read "The helper migrator, run ${row.id}, is done."`);
    ok(texts.some((t) => t.includes("No helper of yours still works.")), `the lead read "No helper of yours still works."`);
    // 1, 3 and 7. sous's replies, and its note on the result.
    sousWords(lead, hs, (h) => `a plain session on Claude Code, haiku, low, since no workflow or agent is named ${h.name}. It shares your folder ${top.folder}.`);
    ok(texts.some((t) => t.includes(note) && t.includes("The message below is from migrator.")), `the note on the question ends with "The message below is from migrator."`);
    ok(/RENAMED/.test(r.result ?? ""), "the result has RENAMED");
    ok(/\n\nNotes:\n[^]*KEPT-COLUMN/.test(r.result ?? ""), `the result ends with the notes, with the lead's KEPT-COLUMN line: ${JSON.stringify((r.result ?? "").slice(-300))}`);
    ranAsRecorded(lead);
    ranAsRecorded(row.id);
  },

  // What the sessions of a run and its helpers cost. args: the lead's run id.
  cost() {
    const [lead] = args;
    let dollars = 0;
    let tokens = 0;
    const walk = (id) => [id, ...(record(id).helpers ?? []).flatMap((h) => walk(h.id))];
    for (const id of walk(lead)) {
      const r = record(id);
      for (const [name, state] of Object.entries(members(id))) {
        const program = r.agents[name]?.program ?? "claude";
        const m = memberSettings(r).find((x) => x.name === name);
        if (program === "codex") {
          const kept = state.sessionId ? codexThread(state.sessionId) : undefined;
          const used = kept ? tokenCount(kept.file) : 0;
          tokens += used;
          info(`COST run ${id} ${name}: Codex ${m?.model} ${m?.effort}, ${used} tokens`);
        } else {
          const usd = state.sessionId ? sessionCost(state.sessionId) : undefined;
          dollars += usd ?? 0;
          info(`COST run ${id} ${name}: Claude Code ${m?.model} ${m?.effort}, $${usd === undefined ? "?" : usd.toFixed(4)}`);
        }
      }
    }
    info(`COST total: $${dollars.toFixed(4)} on Claude Code${tokens ? `, ${tokens} tokens on Codex` : ""}`);
  },

  // Gate 4: open point 8. args: the folder of saved outputs, the temporary home.
  point8() {
    const [dir, temp] = args;
    const cv = saved(dir, "claude-version");
    ok(cv.code === 0 && /^\d+\.\d+\.\d+ \(Claude Code\)$/.test(cv.out.trim()), `claude --version exited ${cv.code} and printed ${JSON.stringify(cv.out.trim())}`);
    const ca = saved(dir, "claude-auth-status");
    const auth = json(join(dir, "claude-auth-status.out"));
    ok(ca.code === 1 && auth?.loggedIn === false, `claude auth status exited ${ca.code} with loggedIn ${auth?.loggedIn}, authMethod ${auth?.authMethod}`);
    const xv = saved(dir, "codex-version");
    ok(xv.code === 0 && /^codex-cli \d+\.\d+\.\d+$/.test(xv.out.trim()), `codex --version exited ${xv.code} and printed ${JSON.stringify(xv.out.trim())}`);
    const xl = saved(dir, "codex-login-status");
    ok(xl.code === 1 && /Not logged in/.test(xl.out + xl.err), `codex login status exited ${xl.code} and printed ${JSON.stringify((xl.out + xl.err).trim())}`);

    // The model lists, as sous asks for them: the harnesses package's models().
    const models = json(join(dir, "harness-models.json")) ?? [];
    const claude = models.find((m) => m.id === "claude");
    const codex = models.find((m) => m.id === "codex");
    ok(Array.isArray(claude?.models) && claude.models.length > 0, `Claude Code's harness models(), as sous asks (the SDK's supportedModels()), listed ${claude?.models?.length} models in ${claude?.ms} ms: ${claude?.models?.join(", ") ?? claude?.error}`);
    ok(Array.isArray(codex?.models) && codex.models.length > 0 && codex.models.includes(LUNA), `Codex's harness models(), as sous asks (app-server model/list, no hidden ones), listed ${codex?.models?.length} models in ${codex?.ms} ms: ${codex?.models?.join(", ") ?? codex?.error}`);
    const dm = json(join(dir, "codex-debug-models.out"));
    const all = (dm?.models ?? []).map((m) => m.slug);
    const shown = (dm?.models ?? []).filter((m) => m.visibility === "list").map((m) => m.slug);
    ok(saved(dir, "codex-debug-models").code === 0 && all.length > 0, `codex debug models exited ${saved(dir, "codex-debug-models").code} and listed ${all.length} models: ${all.join(", ")}`);
    info(`of those, ${shown.length} have visibility "list": ${shown.join(", ")}; the others: ${(dm?.models ?? []).filter((m) => m.visibility !== "list").map((m) => `${m.slug} (${m.visibility})`).join(", ")}`);
    ok(codex?.models && shown.length === codex.models.length && shown.every((m) => codex.models.includes(m)), `model/list gives the ${shown.length} models with visibility "list", which sous catalog shows`);

    // A turn on each program fails for want of a login.
    const ct = saved(dir, "claude-turn");
    ok(ct.code !== 0 && /Not logged in/.test(ct.out + ct.err), `a Claude Code turn exited ${ct.code} after ${ct.secs} s: ${JSON.stringify((ct.out + ct.err).trim().split("\n").slice(-1)[0])}`);
    const xt = saved(dir, "codex-turn");
    const xtText = xt.out + xt.err;
    const retries = (xtText.match(/Reconnecting\.\.\. \d\/\d/g) ?? []).length;
    ok(xt.code !== 0 && /401 Unauthorized/.test(xtText) && /Missing bearer or basic authentication/.test(xtText), `a Codex turn exited ${xt.code} after ${xt.secs} s, with ${retries} reconnect lines, and ended: ${JSON.stringify(xtText.trim().split("\n").filter((l) => /ERROR/.test(l)).slice(-1)[0] ?? "")}`);
    ok(!/usage limit/i.test(xtText), "the Codex turn never reached the account: it names no usage limit");

    // sous catalog calls both ready.
    const st = saved(dir, "sous-catalog");
    ok(st.code === 0, `sous catalog exited ${st.code}`);
    for (const h of ["claude", "codex"]) ok(new RegExp(`^  ${h}\\s+ready\\s`, "m").test(st.out), `sous catalog's ${h} row says ready`);
    const sj = json(join(dir, "sous-catalog-json.out"));
    ok(saved(dir, "sous-catalog-json").code === 0, `sous catalog --json exited ${saved(dir, "sous-catalog-json").code}`);
    for (const h of ["claude", "codex"]) {
      const row = sj?.harnesses?.find((x) => x.name === h);
      ok(row?.state === "ready", `sous catalog --json: ${h} has state ${row?.state}, version ${row?.version}, ${row?.models?.length} models`);
    }

    // sous run fails at the first turn on each program.
    for (const [name, want, kind] of [
      ["sous-run-claude", /^agent: Not logged in/, "(auth)"],
      ["sous-run-codex", /^agent: unexpected status 401 Unauthorized/, "(failed)"],
    ]) {
      const s = saved(dir, name);
      const out = json(join(dir, `${name}.out`));
      const reason = out?.reason ?? "";
      ok(s.code === 1 && out?.status === "failed" && want.test(reason), `${name.replace("sous-run-", "sous run on ")} exited ${s.code} after ${s.secs} s with status ${out?.status}: ${JSON.stringify(reason.slice(0, 300))}`);
      ok(reason.endsWith(kind), `sous gives that failure the kind ${kind}${kind === "(failed)" ? ", so it does not read Codex's 401 as a login problem" : ""}`);
    }

    // The conclusion: ready means less than logged in, on both programs.
    const readyBoth = ["claude", "codex"].every((h) => sj?.harnesses?.find((x) => x.name === h)?.state === "ready");
    const loggedOutBoth = auth?.loggedIn === false && /Not logged in/.test(xl.out + xl.err);
    ok(readyBoth && loggedOutBoth, `"ready" means less than "logged in": sous catalog calls both ready while each program's own status says it is not logged in`);

    // Where the programs wrote: the temporary folders, which hold no login after the run.
    if (temp) {
      for (const f of ["claude-config/.credentials.json", "codex-home/auth.json"]) ok(!existsSync(join(temp, f)), `the temporary ${f} does not exist`);
      info(`files in the temporary CLAUDE_CONFIG_DIR: ${(readdirSync(join(temp, "claude-config"), { recursive: true }) ?? []).length}, in CODEX_HOME: ${(readdirSync(join(temp, "codex-home"), { recursive: true }) ?? []).length}`);
    }
  },
};

export { text, json, saved, runs, alive, stream, streamCommands, skillLoads, sousCommands, topRuns };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!checks[process.argv[2]]) {
    console.error(`no check ${process.argv[2]}`);
    process.exit(2);
  }
  await checks[process.argv[2]]();
  process.exit(failedChecks() ? 1 : 0);
}
