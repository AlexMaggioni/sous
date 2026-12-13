// The checks of the story 2 scripts. Each reads a world's records, the members' transcripts, and the
// session files Claude Code and Codex kept, prints what it read, and exits 1 when a check fails.
//
//   node check-2.mjs <check> <sous home> <world> <started, seconds since 1970> [args...]
//
// It reuses the helpers of check.mjs, which reads the same arguments.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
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
  memberSettings,
  messages,
  noShapeFile,
  ok,
  ranAsRecorded,
  record,
  shellCalls,
  started,
  startedHelpers,
  transcript,
} from "./check.mjs";

/** Each line of a run's messages.jsonl, as written: messages, read lines, nobody lines and notes. */
const thread = (id) => lines(join(home, "runs", id, "messages.jsonl"));
const members = (id) => {
  const file = join(home, "runs", id, "members.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
};

/** The user messages Claude Code kept in a session, each as its text blocks, in order. */
function claudeUser(sessionId) {
  const projects = join(CLAUDE_CONFIG, "projects");
  const dirs = existsSync(projects) ? readdirSync(projects).filter((d) => existsSync(join(projects, d, `${sessionId}.jsonl`))) : [];
  if (dirs.length === 0) return undefined;
  const out = [];
  for (const line of lines(join(projects, dirs[0], `${sessionId}.jsonl`))) {
    if (line.type !== "user") continue;
    const content = line.message?.content;
    const texts = typeof content === "string" ? [content] : Array.isArray(content) ? content.filter((b) => b.type === "text").map((b) => b.text) : [];
    if (texts.length) out.push({ at: line.timestamp, texts });
  }
  return out;
}

/**
 * The messages Claude Code took into a running turn: each queue-operation line that removed a
 * queued message from its queue, with its text and the reason, such as absorbed_mid_turn.
 */
function claudeQueued(sessionId) {
  const projects = join(CLAUDE_CONFIG, "projects");
  const dirs = existsSync(projects) ? readdirSync(projects).filter((d) => existsSync(join(projects, d, `${sessionId}.jsonl`))) : [];
  if (dirs.length === 0) return [];
  return lines(join(projects, dirs[0], `${sessionId}.jsonl`))
    .filter((l) => l.type === "queue-operation" && l.operation === "remove")
    .map((l) => ({ text: l.content, reason: l.reason, at: l.timestamp }));
}

/** The user inputs Codex kept in a thread's rollout, each as its text parts, in order. */
function codexUser(sessionId) {
  const files = jsonlFiles(join(CODEX_HOME, "sessions")).filter((f) => f.includes(sessionId) && statSync(f).mtimeMs >= started - 86_400_000);
  if (files.length === 0) return undefined;
  const out = [];
  for (const line of lines(files[0])) {
    const p = line.payload ?? {};
    if (line.type === "response_item" && p.type === "message" && p.role === "user") {
      const texts = (p.content ?? []).map((c) => c.text ?? "").filter((t) => !t.startsWith("<environment_context>"));
      if (texts.length) out.push({ at: line.timestamp, texts });
    }
  }
  return out;
}

/** What the program of a member kept as its user inputs: the notes and prompts sous sent, and the steered messages. */
function userInputs(id, member) {
  const r = record(id);
  const program = r.agents[member]?.program ?? "claude";
  const sessionId = members(id)[member]?.sessionId;
  if (!sessionId) return [];
  const got = program === "codex" ? codexUser(sessionId) : claudeUser(sessionId);
  return got ?? [];
}

/** Whether any user input of the member has a text block equal to `text`, or holding it with `part`. */
const sawText = (inputs, text, part = false) => inputs.some((u) => u.texts.some((t) => (part ? t.includes(text) : t.trim() === text.trim())));

/** The first user input whose blocks hold `note` and then `prompt`, as sous sends a note and a prompt. */
const notedPrompt = (inputs, note, prompt) =>
  inputs.find((u) => {
    const i = u.texts.findIndex((t) => t.trim() === note.trim());
    return i >= 0 && u.texts.slice(i + 1).some((t) => t.trim() === prompt.trim());
  });

/** The one helper of the lead and its member. */
function oneHelper(lead) {
  const hs = startedHelpers(lead);
  ok(hs.length === 1, `the lead started one helper: ${hs.map((h) => `${h.name}, run ${h.id}`).join(", ")}`);
  const h = hs[0];
  if (!h) return undefined;
  const [m] = memberSettings(h.record);
  info(`the helper ${h.name} runs on ${m.harness}, ${m.model}, ${m.effort}; its call's why: ${JSON.stringify(h.call.input.why)}`);
  info(`its prompt, from the lead's start call: ${JSON.stringify(h.call.input.prompt)}`);
  return { ...h, member: m.name, settings: m };
}

/**
 * The common part of gates 1 and 2: the helper asked the person with handoff, got the reply that
 * sends it to its starter, and the question reached the lead once, with asked set and the note in
 * the lead's turn. Gives what the gate checks go on with.
 */
function questionUp(lead, handsOff) {
  noShapeFile(lead);
  const r = record(lead);
  ok((r.handsOff === true) === handsOff, `the lead's run is ${r.handsOff ? "hands-off" : "not hands-off"}`);
  const h = oneHelper(lead);
  if (!h) return undefined;
  const hr = record(h.id);
  ok((hr.handsOff === true) === handsOff, `the helper keeps its starter's hands-off: ${hr.handsOff === true}`);
  const leadHarness = r.agents.agent?.program ?? "claude";
  if (handsOff) ok(leadHarness !== h.settings.harness, `the lead runs on ${leadHarness} and the helper on ${h.settings.harness}`);
  else info(`the lead runs on ${leadHarness} and the helper on ${h.settings.harness}`);

  // The helper asked with its handoff question, and read where it went.
  const asks = calls(h.id, h.member, "handoff").filter((c) => c.input.to === "person");
  for (const c of asks) info(`the helper's handoff in turn ${c.turn}: ${JSON.stringify(c.input)} -> ${JSON.stringify(c.result)}`);
  const reply = "Handed to agent, which started this run and answers in the person's place. End your turn now. The answer comes as your next prompt.";
  // A turn hands off once: the first handoff of a turn gets the reply, a second one in the same turn is refused.
  const firsts = asks.filter((c, i) => asks.findIndex((x) => x.turn === c.turn) === i);
  const again = asks.filter((c) => !firsts.includes(c));
  ok(firsts.length >= 1 && firsts.every((c) => c.result.includes(reply)), `the first handoff to person of each turn got the reply "${reply}"`);
  if (again.length) ok(again.every((c) => c.result.includes("You handed off already in this turn")), `a second handoff in the same turn was refused (${again.length}), so it sent nothing more`);
  const questions = messages(h.id).filter((m) => m.from === h.member && m.to === "person");
  ok(questions.length >= 1 && questions.every((q) => !q.approval), `the helper's thread has ${questions.length} question(s) to the person, none an approval: ${questions.map((q) => JSON.stringify(q.text)).join(", ")}`);

  // Each question reached the lead once, as a message from the helper's name with by.
  const lm = messages(lead);
  for (const q of questions) {
    const sent = lm.filter((m) => m.from === h.name && m.to === "agent" && m.by?.run === h.id && m.text === q.text);
    ok(sent.length === 1, `the question #${q.seq} reached the lead ${sent.length} time(s), as #${sent.map((m) => m.seq).join(", #")} from ${h.name} with by ${JSON.stringify(sent[0]?.by)}`);
    ok(sent[0]?.by?.member === h.member, `its by names the member that asks, ${sent[0]?.by?.member}`);
  }
  const entry = (r.helpers ?? []).find((x) => x.id === h.id);
  ok(entry?.asked === questions.at(-1)?.seq, `the lead's helper entry has asked ${entry?.asked}, the seq of the helper's last question`);
  const nobody = thread(lead).filter((l) => "nobody" in l);
  if (handsOff) ok(nobody.length === questions.length && nobody.every((n) => n.from === h.name && n.starter === "agent"), `the lead's thread has a nobody line per question, from ${h.name}, starter agent: ${JSON.stringify(nobody)}`);
  else ok(nobody.length === 0, "the lead's thread has no nobody line");

  // The lead's turn read the question note and the question as its prompt.
  const inputs = userInputs(lead, "agent");
  const q = questions[0];
  const last = handsOff ? "Nobody else answers in this run, so decide, write what you assumed in the notes, and answer." : "If only the person can answer, ask them with handoff, then pass the answer on.";
  const note = `The helper ${h.name}, run ${h.id}, asks the question below and waits for your answer. Answer with: sous tell ${h.id} "<answer>". ${last} Your one helper still works: ${h.name}. ${h.name} waits for your answer. The message below is from ${h.name}.`;
  const turn = q ? notedPrompt(inputs, note, q.text) : undefined;
  ok(turn !== undefined, `the lead's session has a turn whose note is\n         "${note}"\n       and whose prompt is the question "${q?.text}"`);
  if (!turn) for (const u of inputs) info(`  the lead's session, user input at ${u.at}: ${JSON.stringify(u.texts).slice(0, 600)}`);
  return { h, questions, inputs };
}

/** The lead's tell to the helper, from its shell: the command, and the message with by in the helper's thread. */
function leadTold(lead, h, word) {
  const tells = shellCalls(lead, "agent").filter((c) => new RegExp(`\\bsous tell ${h.id}\\b`).test(c.command));
  for (const c of tells) info(`the lead's shell, turn ${c.turn}: ${JSON.stringify(c.command)} -> ${JSON.stringify(c.result.trim())}`);
  ok(tells.length >= 1 && tells.some((c) => c.result.includes(`Sent to ${h.member}.`)), `the lead ran sous tell ${h.id} in its shell, and it printed "Sent to ${h.member}."`);
  const told = messages(h.id).filter((m) => m.from === "person" && m.to === h.member && m.by?.run === lead && m.by?.member === "agent");
  ok(told.length >= 1, `the helper's thread has the lead's tell from the person with by ${JSON.stringify(told[0]?.by)}: ${told.map((m) => JSON.stringify(m.text)).join(", ")}`);
  ok(told.some((m) => m.text.toLowerCase().includes(word)), `the tell holds the answer "${word}"`);
  return told;
}

/** The helper read the tell, named as from its starter, and went on with it to done. */
function helperUsed(lead, h, told, word, file) {
  const inputs = userInputs(h.id, h.member);
  const sentence = "The message below is from agent, which started this run.";
  const got = told.find((m) => notedPrompt(inputs, sentence, m.text));
  ok(got !== undefined, `the helper's session has a turn whose note is "${sentence}" and whose prompt is the tell`);
  if (!got) for (const u of inputs) info(`  the helper's session, user input at ${u.at}: ${JSON.stringify(u.texts).slice(0, 400)}`);
  const hr = record(h.id);
  ok(hr.status === "done", `the helper, run ${h.id}, is ${hr.status}, with the result ${JSON.stringify(hr.result)}`);
  const path = join(hr.folder, file);
  const text = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  ok(text !== undefined && text.toLowerCase().includes(word), `${file} in the helper's folder holds ${JSON.stringify(text)}`);
  const writes = [...shellCalls(h.id, h.member), ...calls(h.id, h.member, "Write"), ...calls(h.id, h.member, "Edit")].filter((c) => JSON.stringify(c.input).includes(file));
  const tellAt = Math.min(...told.map((m) => new Date(m.at).getTime()));
  ok(writes.length > 0 && writes.every((c) => c.at >= tellAt - 1000), `the helper wrote ${file} only after the tell: ${writes.map((c) => `turn ${c.turn} at ${new Date(c.at).toISOString()}`).join(", ")}; the tell came at ${new Date(tellAt).toISOString()}`);
  const lr = record(lead);
  ok(lr.status === "done", `the lead's run ${lead} is ${lr.status}, with the result ${JSON.stringify(lr.result)}`);
  ok(new RegExp(word, "i").test(lr.result ?? ""), `the lead's result names ${word}`);
  ranAsRecorded(h.id);
  ranAsRecorded(lead);
}

/** The seqs a run's thread marked read: a read line { read: seq } follows a message once it was read or answered. */
const readSeqs = (id) => new Set(thread(id).filter((l) => "read" in l).map((l) => l.read));

/** The steered messages to a member: each message and whether it went into a running turn. */
const steeredSeqs = (id) => new Set(thread(id).filter((l) => "read" in l && l.steered === true).map((l) => l.read));

const checks = {
  // Gate 1. args: the lead's run id, the word only the lead knows, the file the helper writes.
  handsOff() {
    const [lead, word, file] = args;
    const up = questionUp(lead, true);
    if (!up) return;
    const told = leadTold(lead, up.h, word);
    const forwardedAt = new Date(messages(lead).find((m) => m.from === up.h.name && m.by)?.at ?? 0).getTime();
    ok(told.every((m) => new Date(m.at).getTime() > forwardedAt), "the lead's tell came after the question reached it");
    // The lead's reply is its own: the word is not in the helper's prompt.
    ok(!String(up.h.call.input.prompt).toLowerCase().includes(word), `the helper's prompt does not hold the word ${word}, so only the lead's answer gives it`);
    const lr = record(lead);
    ok(/\n\nNotes:\n/.test(lr.result ?? ""), "the lead's result ends with its notes, since its thread has a nobody line");
    helperUsed(lead, up.h, told, word, file);
  },

  // Gate 2, before the person answers. args: the lead's run id, sous wait's JSON, its text.
  personWaits() {
    const [lead, jsonText, text] = args;
    const up = questionUp(lead, false);
    if (!up) return;
    const asked = messages(lead).filter((m) => m.from === "agent" && m.to === "person");
    const readNow = readSeqs(lead);
    ok(asked.length >= 1 && asked.every((m) => !readNow.has(m.seq) && !m.approval), `the lead asked the person with its handoff question, still open: ${asked.map((m) => `#${m.seq} ${JSON.stringify(m.text)}`).join(", ")}`);
    const handoffs = calls(lead, "agent", "handoff").filter((c) => c.input.to === "person");
    for (const c of handoffs) info(`the lead's handoff in turn ${c.turn}: ${JSON.stringify(c.input)} -> ${JSON.stringify(c.result)}`);
    const fwd = messages(lead).find((m) => m.from === up.h.name && m.by);
    ok(asked.every((m) => m.seq > (fwd?.seq ?? Infinity)), "the lead asked after the helper's question reached it");
    let json;
    try {
      json = JSON.parse(jsonText);
    } catch {
      json = {};
    }
    ok(json.id === lead && json.status === "running", `sous wait --json: ${jsonText}`);
    ok(json.question === asked.at(-1)?.text && json.helper === undefined, "its question is the lead's own question, and it names no helper");
    ok(text.trim() === asked.at(-1)?.text.trim(), `sous wait's text is the question: ${JSON.stringify(text.trim())}`);
    const hr = record(up.h.id);
    ok(hr.status === "waiting", `the helper's run ${up.h.id} still waits: ${hr.status}`);
    ok(record(lead).status === "running", `the lead's run still runs: ${record(lead).status}`);
  },

  // Gate 2, after the person answers. args: the lead's run id, the person's answer word, the file.
  personAnswered() {
    const [lead, word, file] = args;
    const r = record(lead);
    const h = startedHelpers(lead)[0];
    if (!ok(h !== undefined, "the lead has its helper")) return;
    const [m] = memberSettings(h.record);
    const asked = messages(lead).filter((x) => x.from === "agent" && x.to === "person");
    const readNow = readSeqs(lead);
    ok(asked.length >= 1 && asked.every((x) => readNow.has(x.seq)), `the lead's question is answered: a read line for each of #${asked.map((x) => x.seq).join(", #")}`);
    const answer = messages(lead).filter((x) => x.from === "person" && x.to === "agent" && !x.brief && !x.by && x.seq > (asked[0]?.seq ?? 0));
    ok(answer.length === 1 && answer[0].text.includes(word), `the person's answer reached the lead: ${answer.map((x) => JSON.stringify(x.text)).join(", ")}`);
    const told = leadTold(lead, { ...h, member: m.name }, word);
    ok(told.every((x) => x.at > (answer[0]?.at ?? "")), "the lead passed it on after the person answered");
    helperUsed(lead, { ...h, member: m.name }, told, word, file);
    ok(r.status === "done", `the tree ends done: the lead ${r.status}, the helper ${record(h.id).status}`);
  },

  // Gate 3. args: the lead's run id, the person's marker, the lead's marker. Prints a row per helper.
  midTurn() {
    const [lead, personMark, leadMark] = args;
    noShapeFile(lead);
    const hs = startedHelpers(lead);
    const harnesses = new Set();
    for (const h of hs) {
      const [m] = memberSettings(h.record);
      harnesses.add(m.harness);
      console.log(`   the helper ${h.name}, run ${h.id}, on ${m.harness}, ${m.model}, ${m.effort}:`);
      const steered = steeredSeqs(h.id);
      const tr = transcript(h.id, m.name);
      const told = messages(h.id).filter((x) => x.from === "person" && x.to === m.name && !x.brief && x.seq > 1);
      const file = (h.call.input.prompt.match(/[\w-]+\.txt/) ?? [])[0];
      const path = file ? join(h.record.folder, file) : "";
      const text = path && existsSync(path) ? readFileSync(path, "utf8") : "";
      info(`its file ${file}:\n${text.replace(/^/gm, "         | ")}`);
      for (const [who, mark, by] of [
        ["the person", personMark, false],
        ["the lead", leadMark, true],
      ]) {
        const msg = told.find((x) => x.text.includes(mark) && Boolean(x.by) === by);
        if (!ok(msg !== undefined, `${who}'s tell is in the helper's thread: #${msg?.seq} ${JSON.stringify(msg?.text)}${by ? `, by ${JSON.stringify(msg?.by)}` : ", with no by"}`)) continue;
        if (by) ok(msg.by.run === lead && msg.by.member === "agent", "its by names agent of the lead's run");
        ok(steered.has(msg.seq), `it was read as steered into a running turn (a read line with steered: true for #${msg.seq})`);
        const sent = by ? `The message below is from agent, which started this run.\n\n${msg.text}` : msg.text;
        const line = tr.find((l) => l.role === "user" && l.kind === "text" && l.text === sent);
        ok(line !== undefined, `the helper's transcript has it as a user line in turn ${line?.turn}, as ${JSON.stringify(sent)}`);
        if (!line) continue;
        const before = tr.filter((l) => l.turn === line.turn && l.kind === "toolCall" && l.at < line.at);
        const after = tr.filter((l) => l.turn === line.turn && l.kind === "toolCall" && l.at > line.at);
        ok(before.length > 0, `that turn ${line.turn} made ${before.length} tool calls before the message came, so it was running`);
        const acted = after.find((l) => l.text.includes(mark));
        ok(acted !== undefined, `in the same turn ${line.turn}, a later call writes ${mark}: ${JSON.stringify(acted?.text?.slice(0, 200))}`);
        ok(text.includes(mark), `the file holds ${mark}`);
        const sessionId = members(h.id)[m.name]?.sessionId;
        if (m.harness === "claude") {
          // Claude Code keeps a message taken into a running turn as a queued command it removed from its queue.
          const taken = claudeQueued(sessionId).find((q) => q.text === sent);
          ok(taken?.reason === "absorbed_mid_turn", `Claude Code's session file took it into the running turn: a queue-operation remove at ${taken?.at} with reason ${taken?.reason}, text ${JSON.stringify(taken?.text)}`);
        } else {
          const inputs = userInputs(h.id, m.name);
          ok(sawText(inputs, sent), `Codex's rollout has the message as a user input in the thread, as ${JSON.stringify(sent)}`);
        }
        ok(by ? sent.startsWith("The message below is from agent, which started this run.") : !sent.startsWith("The message below is from"), by ? "it names its sender: agent, which started this run" : "it has no sender sentence, as a message from the person has none");
        const turnStart = tr.find((l) => l.turn === line.turn);
        info(`  ROW ${h.name} | ${m.harness} | ${who} | turn ${line.turn} began ${new Date(turnStart.at).toISOString()} | message at ${msg.at} | in the transcript at ${new Date(line.at).toISOString()} | calls before ${before.length}, after ${after.length}`);
      }
      ok(h.record.status === "done", `the helper is ${h.record.status}`);
      ranAsRecorded(h.id);
    }
    ok(harnesses.has("claude") && harnesses.has("codex"), `the helpers ran on Claude Code and on Codex: ${[...harnesses].join(", ")}`);
    const tells = shellCalls(lead, "agent").filter((c) => /\bsous tell\b/.test(c.command));
    for (const c of tells) info(`the lead's shell, turn ${c.turn}: ${JSON.stringify(c.command)} -> ${JSON.stringify(c.result.trim())}`);
    // One shell call may hold several tells, so each helper needs a call that tells its run and
    // prints its "Sent to" line.
    for (const h of hs) {
      const name = memberSettings(h.record)[0].name;
      const own = tells.filter((c) => c.command.includes(`sous tell ${h.id}`) && c.result.includes(`Sent to ${name}.`));
      ok(own.length >= 1, `the lead ran sous tell ${h.id} from its shell, in turn ${own[0]?.turn}, and it printed "Sent to ${name}."`);
    }
    ranAsRecorded(lead);
  },

  // Gate 4. args: the lead's run id, the stopped helper's run id, the folder of the saved command
  // outputs (stop-helper.txt, stop-lead.txt, resume-lead.txt, resume-helper.txt, tree-before.json,
  // tree-after.json) and of what the script saw around the helper's resume (before-resume.json,
  // after-ending.json, wait-again.txt).
  stopOne() {
    const [lead, aId, saved] = args;
    const text = (f) => (existsSync(join(saved, f)) ? readFileSync(join(saved, f), "utf8") : "");
    noShapeFile(lead);
    const hs = startedHelpers(lead);
    ok(hs.length === 2, `the lead started two helpers: ${hs.map((h) => `${h.name} (${memberSettings(h.record)[0].harness}), run ${h.id}`).join(", ")}`);
    const a = hs.find((h) => h.id === aId);
    const b = hs.find((h) => h.id !== aId);
    if (!a || !b) return;
    const lm = messages(lead).filter((m) => "seq" in m);
    const leadIn = userInputs(lead, "agent");
    const stopText = `The helper ${a.name} was stopped before it sent a result.`;

    // The stop's output line.
    const stopOut = text("stop-helper.txt");
    info(`sous stop ${a.id} printed:\n${stopOut.replace(/^/gm, "         | ")}`);
    ok(stopOut.includes(`Run ${a.id} is stopped.`), `it says the helper's run is stopped`);
    ok(stopOut.includes(`Its starter, agent of run ${lead}, gets a message that it stopped.`), `it prints "Its starter, agent of run ${lead}, gets a message that it stopped."`);

    // One stop message, and the lead's next turn has it with the note.
    const stops = lm.filter((m) => m.from === a.name && m.to === "agent" && m.text === stopText);
    ok(stops.length === 1, `the lead's thread has the stop message ${stops.length} time(s): ${stops.map((m) => `#${m.seq} at ${m.at}`).join(", ")}`);
    const stopNote = `The helper ${a.name}, run ${a.id}, is stopped. sous resume ${a.id} lets it go on. 1 of your 2 helpers still works: ${b.name}. The message below is from ${a.name}.`;
    const stopTurn = notedPrompt(leadIn, stopNote, stopText);
    ok(stopTurn !== undefined, `the lead's next turn, at ${stopTurn?.at}, has the prompt "${stopText}" and the note\n         "${stopNote}"`);
    if (!stopTurn) for (const u of leadIn) info(`  the lead's session, user input at ${u.at}: ${JSON.stringify(u.texts).slice(0, 500)}`);

    // The lead did not wait for it while the other finished.
    const bEnd = lm.find((m) => m.from === b.name && m.to === "agent" && !m.by && m.text === record(b.id).result);
    ok(bEnd !== undefined && bEnd.seq > (stops[0]?.seq ?? Infinity), `${b.name}'s result reached the lead after the stop message, as #${bEnd?.seq} at ${bEnd?.at}`);
    const bNote = `The helper ${b.name}, run ${b.id}, is done. No helper of yours still works. The message below is from ${b.name}.`;
    const bTurn = bEnd ? notedPrompt(leadIn, bNote, bEnd.text) : undefined;
    ok(bTurn !== undefined, `the lead's turn on it has the note "${bNote}", so the stopped ${a.name} does not count as working`);
    const asked = lm.filter((m) => m.from === "agent" && m.to === "person");
    ok(asked.length >= 1 && asked[0].seq > (bEnd?.seq ?? Infinity), `the lead then asked the person with handoff, #${asked[0]?.seq}: ${JSON.stringify(asked[0]?.text)}`);
    const aEndedFirst = record(a.id);
    void aEndedFirst;
    const waitsOnA = shellCalls(lead, "agent").filter((c) => c.command.includes(a.id) && /\bsous (wait|resume)\b/.test(c.command));
    ok(waitsOnA.length === 0, `the lead ran no sous wait or sous resume on ${a.name} from its shell`);

    // The lead's stop and resume.
    const stopLead = text("stop-lead.txt");
    const resumeLead = text("resume-lead.txt");
    info(`sous stop ${lead} printed:\n${stopLead.replace(/^/gm, "         | ")}`);
    info(`sous resume ${lead} printed:\n${resumeLead.replace(/^/gm, "         | ")}`);
    ok(stopLead.includes(`Run ${lead} is stopped.`), "the lead's run stopped");
    ok(resumeLead.includes(`Run ${lead} goes on.`) && !resumeLead.includes(`Its helper ${a.name}`), `sous resume ${lead} says the run goes on and names no resume of ${a.name}`);
    const before = JSON.parse(text("tree-before.json") || "[]");
    const after = JSON.parse(text("tree-after.json") || "[]");
    const st = (tree, id) => tree.find((x) => x.id === id)?.status;
    ok(st(before, a.id) === "stopped" && st(after, a.id) === "stopped", `sous status --tree --json shows ${a.name} stopped before (${st(before, a.id)}) and after (${st(after, a.id)}) the lead's stop and resume`);
    info(`the tree before: ${before.map((x) => `${x.name ?? "lead"} ${x.status}`).join(", ")}; after: ${after.map((x) => `${x.name ?? "lead"} ${x.status}`).join(", ")}`);

    // sous resume of the helper brings it back, and its ending reaches the lead once.
    const resumeA = text("resume-helper.txt");
    info(`sous resume ${a.id} printed:\n${resumeA.replace(/^/gm, "         | ")}`);
    ok(resumeA.includes(`Run ${a.id} goes on.`), `sous resume ${a.id} says the helper goes on`);
    const ar = record(a.id);
    ok(ar.status === "done", `${a.name} is ${ar.status}, ended at ${ar.endedAt}, with the result ${JSON.stringify(ar.result)}`);
    const aEnds = lm.filter((m) => m.from === a.name && m.to === "agent" && !m.by && m.text === ar.result);
    ok(aEnds.length === 1, `${a.name}'s result reached the lead ${aEnds.length} time(s): ${aEnds.map((m) => `#${m.seq} at ${m.at}`).join(", ")}`);
    ok(lm.filter((m) => m.from === a.name && m.text === stopText).length === 1, "the lead got no second stop message");
    const entry = (record(lead).helpers ?? []).find((h) => h.id === a.id);
    ok(entry?.delivered === ar.endedAt, `the lead's entry for ${a.name} has delivered ${entry?.delivered}, its endedAt`);
    const aNote = `The helper ${a.name}, run ${a.id}, is done.`;
    ok(leadIn.some((u) => u.texts.some((t) => t.includes(aNote)) && u.texts.some((t) => t.trim() === ar.result?.trim())), `a turn of the lead has "${aNote}" and the result`);
    const lr = record(lead);
    ok(lr.status === "done", `the lead's run is ${lr.status}, with the result ${JSON.stringify(lr.result)}`);
    for (const h of hs) ranAsRecorded(h.id);
    ranAsRecorded(lead);

    // The gate's last criterion: while the lead's run waited for the person with its question open,
    // sous resume <helper> and the helper's ending reached the lead in a turn of its own before the
    // person answered, once, and the lead's run then waited for the person again, or ended.
    // before-resume.json, after-ending.json and wait-again.txt are what the script saw at the time.
    const pre = JSON.parse(text("before-resume.json") || "null");
    const post = JSON.parse(text("after-ending.json") || "null");
    const waitAgain = text("wait-again.txt");
    const readAt = new Map(thread(lead).filter((l) => "read" in l).map((l) => [l.read, l.at]));
    const aEnd = aEnds[0];
    const answer = lm.find((m) => m.from === "person" && m.to === "agent" && !m.by && m.seq > (asked[0]?.seq ?? Infinity));
    info(`the lead's question(s) to the person: ${asked.map((m) => `#${m.seq} at ${m.at}`).join(", ")}; the person answered as #${answer?.seq} at ${answer?.at}: ${JSON.stringify(answer?.text)}`);
    ok(pre?.leadStatus === "waiting" && pre.open?.length >= 1, `when sous resume ${a.id} ran, at ${pre?.at}, the lead's run was ${pre?.leadStatus}, with its question(s) to the person open: ${JSON.stringify(pre?.open)} (before-resume.json)`);
    ok(aEnd !== undefined && (answer === undefined || aEnd.seq < answer.seq), `${a.name}'s result entered the lead's thread as #${aEnd?.seq} at ${aEnd?.at}, before the person answered`);
    const aRead = aEnd ? readAt.get(aEnd.seq) : undefined;
    ok(aRead !== undefined && (answer === undefined || aRead < answer.at), `the lead read it at ${aRead}, before the person answered`);
    const holding = leadIn.filter((u) => u.texts.some((t) => t.trim() === ar.result?.trim()));
    ok(holding.length === 1, `one turn of the lead took ${a.name}'s result: ${holding.length} input(s), at ${holding.map((u) => u.at).join(", ")}`);
    const own = holding[0];
    const ownTurn = own !== undefined && (answer === undefined || own.at < answer.at) && own.texts.some((t) => t.includes(aNote)) && !(answer && own.texts.some((t) => t.includes(answer.text)));
    ok(ownTurn, `that turn, at ${own?.at}, is its own: it has the note "${aNote}" and the result, comes before the person's answer, and holds no message from the person:\n         ${JSON.stringify(own?.texts ?? []).slice(0, 700)}`);
    const again = lm.filter((m) => m.from === "agent" && m.to === "person" && m.seq > (aEnd?.seq ?? Infinity) && (answer === undefined || m.seq < answer.seq));
    const waits = post?.leadStatus === "waiting" && post.open?.length >= 1 && /^exit 3$/m.test(waitAgain);
    const ended = post?.leadStatus === "done" && /^exit 0$/m.test(waitAgain);
    ok(post !== null && post.ending?.readAt && !post.personAnswered && (waits || ended), `then, at ${post?.at}, with no answer from the person yet, the lead's run was ${post?.leadStatus}, with ${JSON.stringify(post?.open)} open, and sous wait <lead> printed ${JSON.stringify(waitAgain.split("\n").slice(0, 2).join(" | "))}`);
    info(`after ${a.name}'s result the lead ${again.length ? `asked the person again, #${again.map((m) => m.seq).join(", #")}: ${JSON.stringify(again[0].text)}` : post?.leadStatus === "done" ? "ended its run" : "asked nothing new"}`);
  },

  // Gate 5. args: the lead's run id (its member is lead), the asking helper's run id, the stopped
  // helper's run id, the person's answer word, the file the asking helper writes.
  pageStop() {
    const [lead, qId, sId, word, file] = args;
    noShapeFile(lead);
    const hs = startedHelpers(lead, "lead");
    ok(hs.length === 2, `the lead started two helpers: ${hs.map((h) => `${h.name} (${memberSettings(h.record)[0].harness}), run ${h.id}`).join(", ")}`);
    const q = hs.find((h) => h.id === qId);
    const st = hs.find((h) => h.id === sId);
    if (!q || !st) return;
    const lm = messages(lead).filter((m) => "seq" in m);
    const readAt = new Map(thread(lead).filter((l) => "read" in l).map((l) => [l.read, l.at]));
    const stopText = `The helper ${st.name} was stopped before it sent a result.`;

    // The same message as sous stop <helper> sends from the terminal: from the helper's name to its
    // starter's member, with no by, and delivered set to the helper's endedAt.
    const stops = lm.filter((m) => m.from === st.name && m.text === stopText);
    ok(stops.length === 1 && stops[0].to === "lead" && !stops[0].by, `the lead's thread has the stop message once, #${stops[0]?.seq} from ${stops[0]?.from} to ${stops[0]?.to} at ${stops[0]?.at}: "${stops[0]?.text}"`);
    const sr = record(sId);
    const entry = (record(lead).helpers ?? []).find((h) => h.id === sId);
    ok(sr.status === "stopped" && entry?.delivered === sr.endedAt, `${st.name} is ${sr.status}, ended at ${sr.endedAt}, and the lead's entry has delivered ${entry?.delivered}`);
    ok(sr.reason === undefined || /sous stop|by hand/.test(sr.reason), `its reason: ${JSON.stringify(sr.reason)}`);

    // The lead's question to the person was open when the stop came, and the stop still reached a
    // turn of the lead before the person answered (the lead's worker ran, as its helper Q was pending).
    const asked = lm.filter((m) => m.from === "lead" && m.to === "person");
    const answer = lm.find((m) => m.from === "person" && m.to === "lead" && !m.by && m.seq > (asked[0]?.seq ?? Infinity));
    ok(asked.length >= 1 && asked[0].seq < (stops[0]?.seq ?? 0), `the lead had asked the person, #${asked[0]?.seq} at ${asked[0]?.at}, before the stop`);
    const stopRead = readAt.get(stops[0]?.seq);
    info(`FINDING: the stop message #${stops[0]?.seq} came at ${stops[0]?.at} and was read at ${stopRead}; the person answered the lead as #${answer?.seq} at ${answer?.at}.`);
    ok(stopRead !== undefined && answer !== undefined && stopRead < answer.at, "the lead read the stop message in a turn before the person answered");
    const leadIn = userInputs(lead, "lead");
    const note = `The helper ${st.name}, run ${st.id}, is stopped. sous resume ${st.id} lets it go on. 1 of your 2 helpers still works: ${q.name}. ${q.name} waits for your answer. The message below is from ${st.name}.`;
    const turn = notedPrompt(leadIn, note, stopText);
    ok(turn !== undefined, `the lead's turn at ${turn?.at} has the prompt "${stopText}" and the note\n         "${note}"`);
    if (!turn) for (const u of leadIn) info(`  the lead's session, user input at ${u.at}: ${JSON.stringify(u.texts).slice(0, 500)}`);

    // The asking helper's question went up, the lead asked the person, and the answer came back down.
    const qMember = memberSettings(q.record)[0].name;
    const fwd = lm.filter((m) => m.from === q.name && m.by?.run === qId);
    ok(fwd.length === 1, `${q.name}'s question reached the lead once: ${fwd.map((m) => JSON.stringify(m.text)).join(", ")}`);
    const told = messages(qId).filter((m) => m.from === "person" && m.to === qMember && m.by?.run === lead && m.by?.member === "lead");
    ok(told.some((m) => m.text.toLowerCase().includes(word)), `the lead told ${q.name} the answer with by ${JSON.stringify(told[0]?.by)}: ${told.map((m) => JSON.stringify(m.text)).join(", ")}`);
    const qr = record(qId);
    const path = join(qr.folder, file);
    const written = existsSync(path) ? readFileSync(path, "utf8") : undefined;
    ok(qr.status === "done" && written?.toLowerCase().includes(word), `${q.name} is ${qr.status} and ${file} holds ${JSON.stringify(written)}`);
    const lr = record(lead);
    ok(lr.status === "done", `the lead's run is ${lr.status}, with the result ${JSON.stringify(lr.result)}`);
    for (const h of hs) ranAsRecorded(h.id);
    ranAsRecorded(lead);
  },
};

if (!checks[process.argv[2]]) {
  console.error(`no check ${process.argv[2]}`);
  process.exit(2);
}
checks[process.argv[2]]();
process.exit(failedChecks() ? 1 : 0);
