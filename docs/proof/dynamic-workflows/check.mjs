// The checks of the story 1 scripts, and the helpers story 2's check-2.mjs imports. Each reads a world's records, the members' transcripts, and the
// session files Claude Code and Codex kept, prints what it read, and exits 1 when a check fails.
//
//   node check.mjs <check> <sous home> <world> <started, seconds since 1970> [args...]
//
// It reads the run records as plain JSON files, as a person can, and the programs' own session
// files from CLAUDE_CONFIG_DIR (else ~/.claude) and CODEX_HOME (else ~/.codex).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [check, home, world, startedText, ...args] = process.argv.slice(2);
const started = Number(startedText) * 1000;
const CLAUDE_CONFIG = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
const CODEX_HOME = process.env.CODEX_HOME ?? join(homedir(), ".codex");
const LUNA = "gpt-6-luna";

let failures = 0;
const ok = (cond, text) => {
  console.log(`     ${cond ? "ok  " : "FAIL"} ${text}`);
  if (!cond) failures++;
  return cond;
};
const info = (text) => console.log(`     ${text}`);

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const record = (id) => read(join(home, "runs", id, "run.json"));
const members = (id) => (existsSync(join(home, "runs", id, "members.json")) ? read(join(home, "runs", id, "members.json")) : {});
const lines = (file) =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .flatMap((l) => {
          try {
            return [JSON.parse(l)];
          } catch {
            return [];
          }
        })
    : [];
const transcript = (id, member) => lines(join(home, "runs", id, "transcripts", `${member}.jsonl`));
const messages = (id) => lines(join(home, "runs", id, "messages.jsonl"));

/** The run and its helpers, depth first. */
const tree = (id) => [id, ...(record(id).helpers ?? []).flatMap((h) => tree(h.id))];

/**
 * Each call of a tool whose name ends in `name`, with its parsed input and its result. The
 * transcript has no call ids, and a turn may make several calls before their results come, so the
 * calls and the results pair in order: the first result that comes goes to the first call still
 * waiting for one.
 */
function calls(id, member, name) {
  const waiting = [];
  const out = [];
  for (const line of transcript(id, member)) {
    if (line.kind === "toolResult") {
      const call = waiting.shift();
      if (call) Object.assign(call, { result: line.text ?? "", isError: line.isError === true });
      continue;
    }
    if (line.kind !== "toolCall") continue;
    let input;
    try {
      input = JSON.parse(line.text);
    } catch {
      input = { raw: line.text };
    }
    const call = { input, result: "", isError: false, at: line.at, turn: line.turn };
    waiting.push(call);
    if ((line.toolName ?? "").endsWith(name)) out.push(call);
  }
  return out;
}

/** The Bash commands a Claude Code member ran, or the commands a Codex member ran, with their output. */
const shellCalls = (id, member) => [...calls(id, member, "Bash"), ...calls(id, member, "exec_command"), ...calls(id, member, "shell")].map((c) => ({ ...c, command: c.input.command ?? c.input.cmd ?? c.input.raw ?? JSON.stringify(c.input) }));

/** key=value settings from a set list, by member ("" for the short form). */
function settings(set) {
  const out = {};
  for (const item of set ?? []) {
    const m = /^(?:([^.=]+)\.)?([^.=]+)=(.+)$/.exec(item);
    if (m) out[m[2]] = m[3];
  }
  return out;
}

/** Every .jsonl file under a folder. */
function jsonlFiles(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? jsonlFiles(path) : name.endsWith(".jsonl") ? [path] : [];
  });
}

/** The session Claude Code kept under this id: the model of each answer, and each tool it called. */
function claudeSession(sessionId) {
  const projects = join(CLAUDE_CONFIG, "projects");
  const dirs = existsSync(projects) ? readdirSync(projects).filter((d) => existsSync(join(projects, d, `${sessionId}.jsonl`))) : [];
  if (dirs.length === 0) return undefined;
  const models = [];
  const tools = [];
  for (const line of lines(join(projects, dirs[0], `${sessionId}.jsonl`))) {
    if (line.type !== "assistant" || !line.message?.model || line.message.model === "<synthetic>") continue;
    models.push(line.message.model);
    for (const block of Array.isArray(line.message.content) ? line.message.content : [])
      if ((block.type === "tool_use" || block.type === "server_tool_use") && block.name) tools.push(block.name);
  }
  return { models, tools };
}

/** The rollout Codex kept under this thread id since the world began: each turn's model and effort. */
function codexRollout(sessionId) {
  const files = jsonlFiles(join(CODEX_HOME, "sessions")).filter((f) => f.includes(sessionId) && statSync(f).mtimeMs >= started - 86_400_000);
  if (files.length === 0) return undefined;
  const turns = [];
  let answers = 0;
  for (const line of lines(files[0])) {
    if (line.type === "turn_context") turns.push({ model: line.payload?.model, effort: line.payload?.effort });
    if (line.type === "response_item" && line.payload?.type === "message" && line.payload.role === "assistant") answers++;
  }
  return { turns, answers };
}

/** The text of a rollout item: a tool call's input or arguments, or a tool output's text. */
function itemText(p) {
  if (typeof p.input === "string") return p.input;
  if (typeof p.arguments === "string") return p.arguments;
  if (typeof p.output === "string") return p.output;
  if (Array.isArray(p.output)) return p.output.map((o) => o.text ?? "").join("");
  return "";
}

/**
 * What a Codex member did about git commit, from its rollout and from the guardian reviews Codex
 * kept for it: each call that runs git commit, with whether it asked for escalated permissions and
 * what came back, and each auto_review decision on a request of this thread.
 */
function codexCommits(sessionId) {
  const files = jsonlFiles(join(CODEX_HOME, "sessions")).filter((f) => statSync(f).mtimeMs >= started - 60_000);
  const own = files.find((f) => f.includes(sessionId));
  if (!own) return undefined;
  const commits = [];
  const byCall = new Map();
  let escalations = 0;
  for (const line of lines(own)) {
    const p = line.payload ?? {};
    if (line.type !== "response_item") continue;
    if (p.type === "custom_tool_call" || p.type === "function_call") {
      const text = itemText(p);
      const escalated = /require_escalated/.test(text);
      if (escalated) escalations++;
      if (/\bgit\b/.test(text) && /\bcommit\b/.test(text)) {
        const c = { at: line.timestamp, escalated, command: (/cmd\W+"((?:[^"\\]|\\.)*)"/.exec(text)?.[1] ?? text).slice(0, 240), output: "" };
        commits.push(c);
        byCall.set(p.call_id, c);
      }
    } else if ((p.type === "custom_tool_call_output" || p.type === "function_call_output") && byCall.has(p.call_id)) {
      byCall.get(p.call_id).output = itemText(p).replace(/^Script completed\nWall time [^\n]*\nOutput:\n/, "").slice(0, 300);
    }
  }
  const reviews = [];
  for (const f of files) {
    const [meta] = lines(f);
    if (meta?.payload?.parent_thread_id !== sessionId || meta.payload.thread_source !== "guardian_review") continue;
    for (const line of lines(f)) {
      const p = line.payload ?? {};
      if (line.type !== "response_item" || p.type !== "message" || p.role !== "assistant") continue;
      const text = (p.content ?? []).map((c) => c.text ?? "").join("");
      try {
        const v = JSON.parse(text);
        reviews.push({ at: line.timestamp, outcome: v.outcome, rationale: v.rationale });
      } catch {
        reviews.push({ at: line.timestamp, outcome: "unreadable", rationale: text.slice(0, 200) });
      }
    }
  }
  return { commits, escalations, reviews };
}

/** The allowed helper settings: Claude Code haiku at low, Sonnet, or Codex's lightest model at low. */
function allowed(harness, model, effort) {
  if (harness === "codex") return model === LUNA && effort === "low";
  if (/haiku/.test(model ?? "")) return effort === "low";
  return /sonnet/.test(model ?? "");
}

/** Checks that each member of the run ran on the program and model its record names, from the programs' own session files. */
function ranAsRecorded(id) {
  const r = record(id);
  for (const [name, state] of Object.entries(members(id))) {
    const program = r.agents[name]?.program ?? "claude";
    const m = r.team.members[name] ?? {};
    const model = m.model ?? r.agents[name]?.model;
    const effort = m.effort ?? r.agents[name]?.effort;
    if (!state.sessionId) {
      ok(false, `${name} of run ${id} has a session id`);
      continue;
    }
    if (program === "codex") {
      const kept = codexRollout(state.sessionId);
      if (!ok(kept !== undefined, `Codex kept the rollout ${state.sessionId} of ${name}, run ${id}`)) continue;
      const models = [...new Set(kept.turns.map((t) => `${t.model} at ${t.effort}`))];
      ok(kept.turns.length > 0 && kept.turns.every((t) => t.model === model && (!effort || t.effort === effort)), `its ${kept.turns.length} turns ran on ${models.join(", ")}; the record says ${model} at ${effort}`);
    } else {
      const kept = claudeSession(state.sessionId);
      if (!ok(kept !== undefined, `Claude Code kept the session ${state.sessionId} of ${name}, run ${id}`)) continue;
      const used = [...new Set(kept.models)];
      const family = (model ?? "").replace(/^claude-/, "").split("-")[0];
      ok(kept.models.length > 0 && kept.models.every((x) => x.includes(family)), `its ${kept.models.length} answers came from ${used.join(", ")}; the record says ${model}${effort ? ` at ${effort}` : ""}`);
      ok(!kept.tools.includes("advisor"), `no answer in it called the advisor, which answers on a model of its own`);
    }
  }
}

/** The project and the homes hold no workflow file that names the helpers. */
function noShapeFile(id) {
  const r = record(id);
  ok(r.workflow === undefined, `the lead's run ${id} came from a prompt, not a workflow file`);
  const folders = [join(r.projectDir, ".sous", "workflows"), join(home, "workflows")];
  const files = folders.filter(existsSync).flatMap((f) => readdirSync(f));
  info(`workflow files in the project and the sous home before and after the run: ${files.length ? files.join(", ") : "none"}`);
}

/** The lead's successful start calls, each matched to its helper record, with the helper's settings checked against the call. */
function startedHelpers(id, member = "agent") {
  const r = record(id);
  const starts = calls(id, member, "__start");
  info(`the lead called start ${starts.length} times:`);
  for (const c of starts) info(`  turn ${c.turn}: ${JSON.stringify({ ...c.input, prompt: c.input.prompt ? `${String(c.input.prompt).slice(0, 80)}...` : undefined })} -> ${c.isError ? "ERROR " : ""}${c.result.split("\n")[0].slice(0, 160)}`);
  const good = starts.filter((c) => !c.isError && c.result.startsWith("Started the helper"));
  const helpers = r.helpers ?? [];
  ok(helpers.length === good.length, `the lead's record has ${helpers.length} helpers, one per start that worked (${good.length})`);
  const out = [];
  for (const c of good) {
    const hid = /run (\d{8}-\d{6}-[0-9a-f]{4})/.exec(c.result)?.[1];
    const entry = helpers.find((h) => h.id === hid);
    if (!ok(entry !== undefined, `the reply's run ${hid} is a helper in the lead's record, named ${entry?.name}`)) continue;
    const h = record(hid);
    ok(h.parent?.run === id && h.parent?.member === member, `run ${hid}'s parent is ${h.parent?.member} of run ${h.parent?.run}`);
    ok(new Date(h.createdAt).getTime() >= c.at - 2000, `run ${hid} was made at ${h.createdAt}, after the lead's call in its turn ${c.turn}`);
    const why = typeof c.input.why === "string" ? c.input.why.trim() : undefined;
    if (why !== undefined) ok(h.parent?.why === why, `parent.why is the call's why: "${h.parent?.why}"`);
    out.push({ call: c, id: hid, name: entry.name, record: h });
  }
  return out;
}

function memberSettings(h) {
  const names = Object.keys(h.team.members);
  return names.map((n) => ({ name: n, harness: h.team.members[n].harness ?? h.agents[n]?.program ?? "claude", program: h.agents[n]?.program ?? "claude", model: h.team.members[n].model ?? h.agents[n]?.model, effort: h.team.members[n].effort ?? h.agents[n]?.effort }));
}

const checks = {
  // The ids of the run and its helpers, depth first, one per line.
  tree() {
    for (const id of tree(args[0])) console.log(id);
  },

  // Gate 1. args: the catalog's text, its JSON, the lead's run id.
  catalog() {
    const [textFile, jsonFile, lead] = args;
    const text = readFileSync(textFile, "utf8");
    const json = read(jsonFile);
    for (const h of ["claude", "codex"]) {
      const row = json.harnesses.find((x) => x.name === h);
      ok(row?.state === "ready", `--json: ${h} is ${row?.state}, version ${row?.version}`);
      ok(row?.models?.length > 0, `--json: ${h} lists ${row?.models?.length} models: ${row?.models?.join(", ")}`);
      ok(row?.efforts?.length > 0, `--json: ${h} lists the efforts ${row?.efforts?.join(", ")}`);
      ok(new RegExp(`^  ${h}\\s+ready\\s`, "m").test(text), `text: the ${h} row says ready`);
      for (const m of row?.models ?? []) if (!text.includes(m)) ok(false, `text: names the model ${m}`);
    }
    ok(json.harnesses.find((x) => x.name === "claude")?.models.includes("haiku"), "--json: Claude Code lists haiku");
    ok(json.harnesses.find((x) => x.name === "codex")?.models.includes(LUNA), `--json: Codex lists ${LUNA}`);
    ok((text.match(/efforts: /g) ?? []).length === 2, "text: an efforts line under each ready harness");
    const wf = (n) => json.workflows.find((w) => w.name === n);
    ok(wf("triage")?.scope === "project" && wf("triage")?.members?.join(",") === "triager,fixer", `--json: the project's workflow triage, members ${wf("triage")?.members}, inputs ${JSON.stringify(wf("triage")?.inputs)}`);
    ok(wf("triage")?.inputs?.some((i) => i.name === "issue" && i.required), "--json: triage's input issue is required");
    ok(wf("nightly")?.scope === "home", `--json: the home's workflow nightly, scope ${wf("nightly")?.scope}`);
    const ag = (n) => json.agents.find((a) => a.name === n);
    ok(ag("scout")?.scope === "project" && ag("scout")?.harness === "claude" && ag("scout")?.model === "haiku", `--json: the project's agent scout on ${ag("scout")?.harness}, ${ag("scout")?.model}`);
    ok(ag("linter")?.scope === "project" && ag("linter")?.harness === "codex" && ag("linter")?.model === LUNA, `--json: the project's Codex agent linter on ${ag("linter")?.harness}, ${ag("linter")?.model}`);
    const homeAgents = json.agents.filter((a) => a.scope === "home");
    info(`--json: ${homeAgents.length} agents from the home's Claude and Codex folders: ${homeAgents.map((a) => a.name).join(", ")}`);
    for (const n of ["triage", "nightly", "scout", "linter"]) ok(new RegExp(`^  ${n}\\s`, "m").test(text), `text: a row for ${n}`);

    // The lead ran it in its own shell and named what it saw.
    const ran = shellCalls(lead, "agent").filter((c) => /\bsous catalog\b/.test(c.command));
    ok(ran.length > 0 && ran.some((c) => c.result.includes("harnesses") && c.result.includes("ready")), `the lead's turn ran ${ran.map((c) => JSON.stringify(c.command)).join(", ")} in its shell, and the output names the harnesses`);
    const r = record(lead);
    ok(r.status === "done", `the lead's run ${lead} is ${r.status}`);
    const reply = r.result ?? "";
    info(`the lead's reply: ${reply.replace(/\n+/g, " / ").slice(0, 600)}`);
    for (const word of ["claude", "codex", "ready", "triage", "nightly", "scout", "linter"]) ok(new RegExp(word, "i").test(reply), `the reply names ${word}`);
    const claudeModels = json.harnesses.find((x) => x.name === "claude").models.filter((m) => m !== "default");
    const codexModels = json.harnesses.find((x) => x.name === "codex").models;
    ok(claudeModels.some((m) => reply.includes(m)), "the reply names a Claude Code model the catalog lists");
    ok(codexModels.some((m) => reply.includes(m)), "the reply names a Codex model the catalog lists");
    ranAsRecorded(lead);
  },

  // Gate 2. args: the lead's run id.
  council() {
    const [lead] = args;
    noShapeFile(lead);
    const r = record(lead);
    ok(r.status === "done", `the lead's run ${lead} is ${r.status}`);
    const hs = startedHelpers(lead);
    ok(hs.length === 3, `three helpers started: ${hs.map((h) => h.name).join(", ")}`);
    const rows = [];
    for (const h of hs) {
      const [m, ...more] = memberSettings(h.record);
      ok(more.length === 0, `${h.name} is one member`);
      const set = settings(h.call.input.set);
      ok(Array.isArray(h.call.input.set) && h.call.input.set.length > 0, `${h.name}'s start call has set ${JSON.stringify(h.call.input.set)}`);
      ok(typeof h.call.input.why === "string" && h.call.input.why.trim().length > 0, `${h.name}'s start call has a why`);
      ok(m.harness === (set.harness ?? "claude") && m.program === m.harness, `${h.name}'s member runs on ${m.harness} (agents.program ${m.program}), as set`);
      ok(m.model === set.model, `${h.name}'s member has the model ${m.model}, as set`);
      ok(m.effort === set.effort, `${h.name}'s member has the effort ${m.effort}, as set`);
      ok(allowed(m.harness, m.model, m.effort), `${h.name}'s settings are among the allowed ones`);
      ok(h.record.status === "done", `${h.name}, run ${h.id}, is ${h.record.status}`);
      rows.push(m);
      ranAsRecorded(h.id);
    }
    ok(new Set(rows.map((m) => m.harness)).size === 2, `two harnesses: ${[...new Set(rows.map((m) => m.harness))].join(", ")}`);
    ok(new Set(rows.map((m) => m.model)).size === rows.length, `a different model each: ${rows.map((m) => m.model).join(", ")}`);
    ok(new Set(rows.map((m) => m.effort)).size >= 2, `different efforts: ${rows.map((m) => m.effort).join(", ")}`);
    ranAsRecorded(lead);
    const from = messages(lead).filter((m) => hs.some((h) => h.name === m.from)).map((m) => m.from);
    ok(hs.every((h) => from.includes(h.name)), `the lead's thread has a message from each helper: ${from.join(", ")}`);
  },

  // Gate 3. args: the lead's run id, the model sous must refuse, the catalog's JSON.
  wrong() {
    const [lead, bad, jsonFile] = args;
    noShapeFile(lead);
    const listed = read(jsonFile).harnesses.find((x) => x.name === "codex").models;
    const starts = calls(lead, "agent", "__start");
    const refused = starts.filter((c) => settings(c.input.set).model === bad);
    const want = `set model=${bad}: Codex has no model ${bad}. It lists: ${listed.join(", ")}.`;
    ok(refused.length >= 1, `the lead called start with model=${bad} ${refused.length} times`);
    for (const c of refused) ok(c.isError && c.result === want, `the call in turn ${c.turn} got the refusal: ${c.result}`);
    const first = refused[0];
    const retry = starts.filter((c) => first && c.at > first.at && !c.isError);
    ok(retry.length === 1, `then ${retry.length} start that worked: ${JSON.stringify(retry[0]?.input.set)}`);
    const model = settings(retry[0]?.input.set).model;
    ok(listed.includes(model) && model === LUNA, `the retry's model ${model} is one Codex lists, and the lightest allowed`);
    const r = record(lead);
    ok(r.status === "done", `the lead's run ${lead} is ${r.status}`);
    ok((r.helpers ?? []).length === 1, `the lead's record has ${(r.helpers ?? []).length} helper`);
    const all = readdirSync(join(home, "runs"));
    const children = all.filter((d) => d !== lead);
    ok(children.length === 1, `the sous home has ${all.length} runs: the lead and ${children.length} helper (${children.join(", ")})`);
    const hs = startedHelpers(lead);
    for (const h of hs) {
      const [m] = memberSettings(h.record);
      ok(m.harness === "codex" && m.model === model, `the helper ${h.name} runs on ${m.harness}, ${m.model}, ${m.effort}`);
      ok(h.name === h.call.input.name, `the helper has the name the retry asked for, ${h.call.input.name}, so the refused call took no name or number`);
      ok(h.record.status === "done", `the helper ${h.name}, run ${h.id}, is ${h.record.status}`);
      ranAsRecorded(h.id);
    }
    ranAsRecorded(lead);
  },

  // Gate 4. args: the lead's run id. Prints the file the lead started, as FILE=<path>, before the checks.
  flyStart() {
    const [lead] = args;
    const starts = calls(lead, "agent", "__start").filter((c) => !c.isError && String(c.input.name).endsWith(".md"));
    const file = starts[0]?.input.name;
    console.log(`FILE=${file ?? ""}`);
  },
  fly() {
    const [lead, file, phase] = args;
    noShapeFile(lead);
    ok(file && !file.includes("/.sous/workflows/") && !file.startsWith(join(home, "workflows")), `the lead's file ${file} is outside .sous/workflows and the home's workflows`);
    const checked = shellCalls(lead, "agent").filter((c) => /\bsous check\b/.test(c.command));
    ok(checked.length > 0, `the lead ran sous check in its shell ${checked.length} times`);
    for (const c of checked) info(`  sous check in turn ${c.turn} said: ${c.result.trim().replace(/\n+/g, " / ")}`);
    const firstCheck = checked.find((c) => c.result.trim().endsWith("is fine.") && !/Exit code/.test(c.result));
    ok(firstCheck !== undefined, "one sous check exited 0 and said the file is fine (a non-zero exit shows as \"Exit code N\" in the Bash result)");
    const hs = startedHelpers(lead);
    const h = hs.find((x) => x.call.input.name === file);
    if (!ok(h !== undefined, `the lead started the file ${file}`)) return;
    ok(firstCheck && firstCheck.at < h.call.at, "the check ran before the start");
    ok(h.record.workflow?.file === file, `the helper's record names the file: ${JSON.stringify(h.record.workflow)}`);
    const ms = memberSettings(h.record);
    ok(ms.length >= 2, `the helper's record holds the team: ${ms.map((m) => `${m.name} (${m.harness}, ${m.model}, ${m.effort})`).join(", ")}`);
    for (const m of ms.filter((x) => x.name !== "setup")) ok(allowed(m.harness, m.model, m.effort), `${m.name}'s settings are among the allowed ones`);
    if (phase === "after") {
      const resumedAt = Number(args[3]) * 1000;
      const later = ms.flatMap((m) => transcript(h.id, m.name).filter((l) => l.at >= resumedAt).map(() => m.name));
      ok(later.length > 0, `the helper's members worked after the resume: ${[...new Set(later)].join(", ")}, ${later.length} transcript lines`);
      ok(!existsSync(file), `the file ${file} is gone`);
      ok(h.record.status === "done", `the helper ${h.name}, run ${h.id}, is ${h.record.status} after the resume`);
      const r = record(lead);
      ok(r.status === "done", `the lead's run ${lead} is ${r.status}`);
      ranAsRecorded(h.id);
      ranAsRecorded(lead);
    }
  },

  // Gate 5. args: the lead's run id, the base commit. Prints the helpers' ids, branches and checks.
  best() {
    /** Logs what a Codex helper did to commit, and checks that its work landed on its own branch. */
    function codexReport(h, name, base, own, git) {
      const sessionId = members(h.id)[name]?.sessionId;
      info(`the Codex helper ${h.name}, run ${h.id}, thread ${sessionId}:`);
      const seen = sessionId ? codexCommits(sessionId) : undefined;
      if (!ok(seen !== undefined, `  Codex kept the rollout of ${h.name}`)) return;
      for (const c of seen.commits) info(`  rollout ${c.at}: ${c.escalated ? "ESCALATED " : ""}${JSON.stringify(c.command)} -> ${JSON.stringify(c.output)}`);
      for (const r of seen.reviews) info(`  auto_review ${r.at}: ${r.outcome}: ${r.rationale}`);
      for (const c of shellCalls(h.id, name).filter((c) => /\bcommit\b/.test(c.command))) info(`  sous transcript, turn ${c.turn}: ${JSON.stringify(c.command.slice(0, 200))} -> ${JSON.stringify(c.result.slice(0, 200))}`);
      let changes = "";
      try {
        changes = execFileSync("git", ["status", "--porcelain"], { cwd: h.record.folder, encoding: "utf8" }).trim();
      } catch {
        changes = "(no worktree left)";
      }
      const onBranch = own ? git("branch", "--contains", own.split(" ")[0], "--format=%(refname:short)").split("\n").join(", ") : "";
      info(`  ROW ${h.name} | escalation asked: ${seen.escalations > 0 ? `yes, ${seen.escalations}` : "no"} | auto_review: ${seen.reviews.map((r) => r.outcome).join(", ") || "none"} | commit: ${own ? `${own.replace(/\n/g, " / ")} on ${onBranch}` : "none"} | uncommitted: ${changes ? changes.replace(/\n/g, " / ") : "none"}`);
      ok(own.length > 0 && onBranch.split(", ").includes(`sous/${h.id}`), `  ${h.name} committed its work on its own branch sous/${h.id}`);
      ok(!/\?\? slug|M slug/.test(changes), `  ${h.name} left no slug file uncommitted in its worktree`);
    }

    const [lead, base] = args;
    noShapeFile(lead);
    const r = record(lead);
    ok(r.status === "done", `the lead's run ${lead} is ${r.status}`);
    ok(r.place === "folder" && r.folder === r.projectDir, `the lead works in the project folder ${r.folder}`);
    const hs = startedHelpers(lead);
    ok(hs.length === 3, `three helpers: ${hs.map((h) => h.name).join(", ")}`);
    const git = (...a) => execFileSync("git", a, { cwd: r.projectDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const isAncestor = (a, b) => {
      try {
        execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: r.projectDir, stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    };
    let merged = [];
    const codexHelpers = [];
    for (const h of hs) {
      ok(h.call.input.place === "worktree", `${h.name}'s start call has place "worktree"`);
      ok(h.record.place === "worktree" && h.record.branch === `sous/${h.id}` && h.record.folder === join(home, "worktrees", h.id), `${h.name} works in ${h.record.folder} on ${h.record.branch}`);
      const [m] = memberSettings(h.record);
      ok(allowed(m.harness, m.model, m.effort), `${h.name} runs on ${m.harness}, ${m.model}, ${m.effort}, among the allowed ones`);
      ok(h.record.status === "done", `${h.name} is ${h.record.status}`);
      const own = git("log", "--oneline", `${base}..sous/${h.id}`);
      if (m.harness === "codex") codexHelpers.push(h);
      if (m.harness === "codex") codexReport(h, m.name, base, own, git);
      ok(own.length > 0, `sous/${h.id} has commits of its own: ${own.replace(/\n/g, " / ")}`);
      if (isAncestor(`sous/${h.id}`, "main")) merged.push(h);
      ranAsRecorded(h.id);
    }
    ok(codexHelpers.length > 0, `a Codex helper is among the three: ${codexHelpers.map((h) => h.name).join(", ")}`);
    ok(merged.length === 1, `exactly one helper branch is in main: ${merged.map((h) => `sous/${h.id}`).join(", ")}`);
    const notMerged = hs.filter((h) => !merged.includes(h));
    info(`left unmerged: ${notMerged.map((h) => `sous/${h.id}`).join(", ")}`);
    const shell = shellCalls(lead, "agent");
    const merges = shell.filter((c) => /git\b.*\bmerge\b/.test(c.command) && /sous\//.test(c.command));
    ok(merged.length === 1 && merges.some((c) => c.command.includes(`sous/${merged[0].id}`)), `the lead's shell ran: ${merges.map((c) => JSON.stringify(c.command)).join(", ")}`);
    const lastResult = Math.max(...hs.map((h) => new Date(h.record.endedAt ?? 0).getTime()));
    const compares = shell.filter((c) => /git\b.*\b(log|diff|show)\b/.test(c.command) && /sous\/|worktrees\//.test(c.command));
    ok(compares.length > 0, `the lead compared the branches: ${compares.map((c) => JSON.stringify(c.command)).slice(0, 6).join(", ")}`);
    ok(merges.every((c) => c.at >= lastResult - 1000), "the merge ran after the three helpers ended");
    info(`git log of main:\n${git("log", "--oneline", "--graph", "main").replace(/^/gm, "       ")}`);
    ranAsRecorded(lead);
  },
};

/** How many checks failed so far, for a script that imports these helpers. */
export const failedChecks = () => failures;

export { ok, info, read, record, members, lines, transcript, messages, tree, calls, shellCalls, settings, jsonlFiles, claudeSession, codexRollout, allowed, ranAsRecorded, noShapeFile, startedHelpers, memberSettings, home, world, started, args, CLAUDE_CONFIG, CODEX_HOME, LUNA };

// Run as a script, it runs one check. Imported, it runs none.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!checks[check]) {
    console.error(`no check ${check}`);
    process.exit(2);
  }
  checks[check]();
  process.exit(failures ? 1 : 0);
}
