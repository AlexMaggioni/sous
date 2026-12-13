// Artifacts on the fakes with a real worker process (design 5.2, 5.3, 6.4, 7.2, 7.3 and 7.4): the
// output folder an entry saves in, which holds the run's id, the files sous moves into the entry's
// out/ folder at the handoff, a link that counts as the file it points to, also a link to another
// file of the folder, a handoff whose write throws, which fails the run and gives the agent the
// error, missing outputs and JSON outputs against their schemas refused with the design's words,
// the files a note names to read and to save, the versions of a step entered twice, a script
// step's SOUS_OUT and SOUS_FILES, which a handoff script does not get, a script step's outputs
// checked as a handoff's are, a script step's output folder empty at each start, when the output
// folders go, and git, which ignores them.

import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resumeRun, stopRun } from "../src/control.js";
import { entryDir } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import type { Output } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { discardRun } from "../src/runs.js";
import { readState } from "../src/store.js";
import { runView } from "../src/views.js";
import { agent, exit, plan, script } from "./helpers/plan.js";
import { git, handoff, release, repliesOf, save, waitFor, world, type FakeLine, type World } from "./helpers/world.js";

const LAST = "Handed off. This was the last step, so the run ends with your message as its result. End your turn now.";

/** The replies of a turn's handoff calls, each [accepted, text]. */
const handoffReplies = (line: FakeLine) => repliesOf(line.calls?.filter((call) => call.tool === "handoff"));

/** The note of a turn, without the blank line the Claude adapter ends it with. */
const noteOf = (line: FakeLine) => line.texts![0]!.replace(/\n\n$/, "");

/** The turn whose prompt ends with `prompt`. */
const turnOf = (w: World, prompt: string) => w.turns().find((line) => line.texts?.at(-1) === prompt)!;

/** Where an entry's saved file is, in the run's folder. */
const saved = (w: World, id: string, entry: string, file: string) => join(entryDir(w.run(id), entry), "out", file);

/** The output folder of an entry of run `id`, in the run's working folder (7.2). */
const outOf = (w: World, id: string, entry: string) => join(w.record(id).folder, ".sous", "out", id, entry);

/** The lines of an entry's scripts.jsonl. */
const scriptLines = (w: World, id: string, entry: string) =>
  readFileSync(join(entryDir(w.run(id), entry), "scripts.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

/** The files of a folder and its subfolders, by their paths from it, sorted. None when it does not exist. */
function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return (readdirSync(dir, { recursive: true, withFileTypes: true }) as Array<{ isFile(): boolean; name: string; parentPath: string }>)
    .filter((one) => one.isFile())
    .map((one) => join(one.parentPath, one.name).slice(dir.length + 1))
    .sort();
}

const VERDICT: Output = {
  file: "verdict.json",
  description: "Your decision.",
  schema: {
    type: "object",
    required: ["ship", "blockers"],
    properties: { ship: { type: "boolean" }, blockers: { type: "array", items: { type: "string" } }, level: { enum: ["low", "high"] } },
    additionalProperties: false,
  },
};

/** The schema of VERDICT as part 5 of a note shows it, under its output. */
const SHOWN_SCHEMA = JSON.stringify(VERDICT.schema, null, 2)
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n");

test("a missing output refuses the handoff with the design's words, and the handoff goes through once the file is saved", async (t) => {
  const w = world(t, [{ match: "Write the plan", calls: [handoff("The plan is saved."), save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] }]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md", description: "The plan." }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const out = outOf(w, id, "plan.1");
  assert.deepEqual(handoffReplies(w.turns()[0]!), [
    [false, `The handoff did not go through. This step must save plan.md in ${out} first. Save it and call handoff again.`],
    [true, LAST],
  ]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "refused" ? [[event.entry, event.why]] : [])),
    [["plan.1", "outputs"]],
  );
  assert.equal(readFileSync(saved(w, id, "plan.1", "plan.md"), "utf8"), "1. Add the test.\n");
});

test("a handoff with several outputs missing names each of them, and one missing keeps the words for one", async (t) => {
  const w = world(t, [
    {
      match: "Write the plan",
      calls: [handoff("Saved."), save("plan.1", "plan.md", "1. Add the test.\n"), handoff("Saved."), save("plan.1", "verdict.json", "{}"), handoff("Saved.")],
    },
  ]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }, { file: "verdict.json" }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const out = outOf(w, id, "plan.1");
  assert.deepEqual(handoffReplies(w.turns()[0]!), [
    [false, `The handoff did not go through. This step must save plan.md and verdict.json in ${out} first. Save them and call handoff again.`],
    [false, `The handoff did not go through. This step must save verdict.json in ${out} first. Save it and call handoff again.`],
    [true, LAST],
  ]);
});

test("two runs with place folder in one project save in output folders of their own, so each keeps its own file of plan.1", async (t) => {
  const w = world(t);
  w.rules([
    { match: "Write plan A", calls: [save("plan.1", "plan.md", "Plan A.\n"), { tool: "Bash", args: { command: waitFor(w, "b-done") } }, handoff("Plan A is saved.")] },
    { match: "Write plan B", calls: [save("plan.1", "plan.md", "Plan B.\n"), handoff("Plan B is saved.")] },
  ]);
  const start = (prompt: string) => startRun(w.home, plan("ticket", [agent("plan", prompt, { outputs: [{ file: "plan.md" }] })]), { project: w.projectDir, place: "folder" }).id;
  const a = start("Write plan A.");
  await w.until("run A to save its plan", () => existsSync(join(outOf(w, a, "plan.1"), "plan.md")));
  const b = start("Write plan B.");
  assert.equal(await w.settled(b), "done");
  release(w, "b-done");
  assert.equal(await w.settled(a), "done");

  assert.equal(w.record(a).folder, w.record(b).folder, "both runs work in the project folder");
  assert.equal(readFileSync(saved(w, a, "plan.1", "plan.md"), "utf8"), "Plan A.\n");
  assert.equal(readFileSync(saved(w, b, "plan.1", "plan.md"), "utf8"), "Plan B.\n");
});

test("at the handoff sous moves each saved file into the entry's out folder, and the working folder keeps none", async (t) => {
  const w = world(t, [{ match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] }]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.equal(readFileSync(saved(w, id, "plan.1", "plan.md"), "utf8"), "1. Add the test.\n");
  assert.deepEqual(filesIn(outOf(w, id, "plan.1")), []);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "handoff" ? [[event.entry, event.artifacts]] : [])),
    [["plan.1", ["plan.md"]]],
  );
});

test("a file the step did not declare is collected too, in its subfolder", async (t) => {
  const w = world(t, [
    { match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), save("plan.1", "notes/risks.md", "None.\n"), handoff("The plan is saved.")] },
  ]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.deepEqual(filesIn(join(entryDir(w.run(id), "plan.1"), "out")), ["notes/risks.md", "plan.md"]);
  assert.equal(readFileSync(saved(w, id, "plan.1", "notes/risks.md"), "utf8"), "None.\n");
  assert.deepEqual(filesIn(outOf(w, id, "plan.1")), []);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "handoff" ? [event.artifacts] : [])),
    [["notes/risks.md", "plan.md"]],
  );
});

test("a link to a file counts as that file and sous saves a copy of it, while a link to a folder is left out, for an agent step and a script step", async (t) => {
  const w = world(t);
  const notes = `mkdir -p '${w.dir}/notes' && printf 'None.\\n' > '${w.dir}/notes/risks.md'`;
  const link = `printf '1. Add the test.\\n' > '${w.dir}/plan-source.md' && mkdir -p ".sous/out/$SOUS_RUN_ID/plan.1" && ln -s '${w.dir}/plan-source.md' ".sous/out/$SOUS_RUN_ID/plan.1/plan.md" && ln -s '${w.dir}/notes' ".sous/out/$SOUS_RUN_ID/plan.1/notes"`;
  const folder = `cd ".sous/out/$SOUS_RUN_ID/plan.1" && rm notes && mkdir notes && ln -s '${w.dir}/notes/risks.md' notes/risks.md`;
  w.rules([
    {
      match: "Write the plan",
      calls: [{ tool: "Bash", args: { command: `${notes} && ${link}` } }, handoff("The plan is saved."), { tool: "Bash", args: { command: folder } }, handoff("The plan is saved.")],
    },
    { match: "Review it", calls: [handoff("Reviewed.")] },
  ]);
  const p = plan("ticket", [
    agent("plan", "Write the plan.", { exits: [exit("check")], outputs: [{ file: "plan.md" }, { file: "notes/risks.md" }] }),
    script("check", { run: `printf '14 pass' > '${w.dir}/report-source.txt' && ln -s '${w.dir}/report-source.txt' "$SOUS_OUT/report.txt" && ln -s '${w.dir}/notes' "$SOUS_OUT/notes"` }, { exits: [exit("review")], outputs: [{ file: "report.txt" }] }),
    agent("review", "Review it.", { inputs: ["plan/plan.md"] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  // notes/risks.md through the link to a folder is missing for check 6, and a link to it inside a folder is not.
  assert.deepEqual(handoffReplies(turnOf(w, "Write the plan.")), [
    [false, `The handoff did not go through. This step must save notes/risks.md in ${outOf(w, id, "plan.1")} first. Save it and call handoff again.`],
    [true, "Handed off. The run goes to the step check. End your turn now: nothing you write after this reaches anyone."],
  ]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "handoff" ? [[event.entry, event.artifacts]] : [])),
    [["plan.1", ["notes/risks.md", "plan.md"]], ["review.1", []]],
  );
  assert.deepEqual(filesIn(join(entryDir(w.run(id), "plan.1"), "out")), ["notes/risks.md", "plan.md"]);
  assert.ok(lstatSync(saved(w, id, "plan.1", "plan.md")).isFile(), "the entry's out folder holds a copy, not the link");
  assert.equal(readFileSync(saved(w, id, "plan.1", "plan.md"), "utf8"), "1. Add the test.\n");
  assert.ok(lstatSync(saved(w, id, "plan.1", "notes/risks.md")).isFile());
  assert.equal(readFileSync(saved(w, id, "plan.1", "notes/risks.md"), "utf8"), "None.\n");
  assert.deepEqual(filesIn(join(entryDir(w.run(id), "check.1"), "out")), ["report.txt"]);
  assert.ok(lstatSync(saved(w, id, "check.1", "report.txt")).isFile());
  assert.equal(readFileSync(saved(w, id, "check.1", "report.txt"), "utf8"), "14 pass");
  const run = w.run(id).dir;
  assert.deepEqual(
    noteOf(turnOf(w, "Review it.")).split("\n").filter((line) => line.startsWith("- ")),
    [`- check/report.txt: ${run}/steps/check/1/out/report.txt`, `- plan/plan.md: ${run}/steps/plan/1/out/plan.md`],
  );
  assert.equal(readFileSync(join(w.dir, "plan-source.md"), "utf8"), "1. Add the test.\n", "the file a link points to stays");
  assert.equal(readFileSync(join(w.dir, "notes", "risks.md"), "utf8"), "None.\n");
});

test("an agent step's link to another file of its output folder is saved as a copy, though its name sorts after that file", async (t) => {
  const w = world(t);
  const make = `mkdir -p ".sous/out/$SOUS_RUN_ID/plan.1" && cd ".sous/out/$SOUS_RUN_ID/plan.1" && printf '1. Add the test.\\n' > plan.md && ln -s plan.md summary.md`;
  w.rules([{ match: "Write the plan", calls: [{ tool: "Bash", args: { command: make } }, handoff("The plan is saved.")] }]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }, { file: "summary.md" }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "handoff" ? [[event.entry, event.artifacts]] : [])),
    [["plan.1", ["plan.md", "summary.md"]]],
  );
  assert.deepEqual(filesIn(join(entryDir(w.run(id), "plan.1"), "out")), ["plan.md", "summary.md"]);
  for (const file of ["plan.md", "summary.md"]) assert.equal(readFileSync(saved(w, id, "plan.1", file), "utf8"), "1. Add the test.\n", file);
});

test("a script step's link to another file of its output folder is saved as a copy, though its name sorts after that file", async (t) => {
  const w = world(t);
  const command = { run: `cd "$SOUS_OUT" && printf '14 pass' > report.txt && ln -s report.txt summary.txt` };
  const { id } = startRun(w.home, plan("check", [script("check", command, { outputs: [{ file: "report.txt" }, { file: "summary.txt" }] })]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  assert.deepEqual(filesIn(join(entryDir(w.run(id), "check.1"), "out")), ["report.txt", "summary.txt"]);
  for (const file of ["report.txt", "summary.txt"]) assert.equal(readFileSync(saved(w, id, "check.1", file), "utf8"), "14 pass", file);
  assert.deepEqual(runView(w.home, id).artifacts.map((one) => one.file), ["report.txt", "summary.txt"]);
});

test("a handoff whose write into the run's folder throws fails the run with the error as its reason, the agent gets the error, and the entry is not handed", async (t) => {
  const w = world(t);
  // The agent makes a folder where sous must write the entry's message.md, so the write fails for
  // every user, root too.
  const block = `mkdir '${w.home.runs}'/"$SOUS_RUN_ID"/steps/plan/1/message.md`;
  w.rules([{ match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), { tool: "Bash", args: { command: block } }, handoff("The plan is saved.")] }]);
  const { id } = startRun(w.home, plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]), { project: w.projectDir });
  assert.equal(await w.settled(id), "failed");

  const error = `EISDIR: illegal operation on a directory, open '${join(entryDir(w.run(id), "plan.1"), "message.md")}'`;
  assert.equal(w.record(id).reason, `plan.1: ${error}`);
  // The agent reads the error, not "Handed off".
  const calls = turnOf(w, "Write the plan.").calls?.filter((call) => call.tool === "handoff");
  assert.deepEqual(calls?.map((call) => call.reply), [{ error }]);
  assert.deepEqual(readEvents(w.run(id)).filter((event) => event.kind === "handoff"), []);
  assert.equal(readState(w.run(id)).frames[""]!.current!.handed, undefined);
  assert.equal(readFileSync(join(outOf(w, id, "plan.1"), "plan.md"), "utf8"), "1. Add the test.\n", "the failed run keeps its output folder");
});

test("the output folder is empty when an entry starts, even when a file of that name was left there", async (t) => {
  const w = world(t, [
    { match: "Get ready", calls: [save("plan.1", "stale.md", "From before.\n"), handoff("Ready.")] },
    { match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] },
  ]);
  // The first step leaves a file in the output folder of plan.1 before that entry starts.
  const p = plan("ticket", [agent("ready", "Get ready.", { exits: [exit("plan")] }), agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir, place: "folder" });
  assert.equal(await w.settled(id), "done");

  assert.deepEqual(filesIn(join(entryDir(w.run(id), "plan.1"), "out")), ["plan.md"]);
  assert.equal(readFileSync(join(w.projectDir, ".sous", "out", ".gitignore"), "utf8"), "*\n");
});

test("a JSON output with a schema is refused while it does not parse or breaks the schema, one sentence per error, and taken once it fits", async (t) => {
  const write = (text: string) => save("decide.1", "verdict.json", text);
  const w = world(t, [
    {
      match: "Decide",
      calls: [
        write("ship: yes"),
        handoff("Ship it."),
        write('{"blockers": []}'),
        handoff("Ship it."),
        write('{"ship": "yes", "blockers": []}'),
        handoff("Ship it."),
        write('{"ship": true, "blockers": [], "extra": 1}'),
        handoff("Ship it."),
        write('{"ship": true, "blockers": [], "level": "mid"}'),
        handoff("Ship it."),
        write('{"ship": true, "blockers": [], "level": "low"}'),
        handoff("Ship it."),
      ],
    },
  ]);
  const p = plan("ticket", [agent("decide", "Decide.", { outputs: [VERDICT] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const replies = handoffReplies(w.turns()[0]!);
  const refused = (errors: string) => [false, `The handoff did not go through. verdict.json does not match its schema: ${errors} Fix the file and call handoff again.`];
  assert.equal(replies[0]![0], false);
  assert.match(replies[0]![1]!, /^The handoff did not go through\. verdict\.json does not match its schema: The file does not parse as JSON\. [^\n]+\. Fix the file and call handoff again\.$/);
  assert.deepEqual(replies.slice(1), [
    refused("The file lacks the key `ship`."),
    refused("`ship` must be a boolean, and it is a string."),
    refused("The file has the key `extra`, which the schema does not allow."),
    refused('`level` must be one of "low" or "high", and it is "mid".'),
    [true, LAST],
  ]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "refused" ? [event.why] : [])),
    ["schema", "schema", "schema", "schema", "schema"],
  );
  assert.equal(readFileSync(saved(w, id, "decide.1", "verdict.json"), "utf8"), '{"ship": true, "blockers": [], "level": "low"}');
});

test("check 7 names the errors of every JSON output that fails, and with more than one the reply ends Fix the files", async (t) => {
  const score: Output = { file: "score.json", schema: { type: "object", required: ["score"] } };
  const w = world(t, [
    {
      match: "Decide",
      calls: [
        save("decide.1", "verdict.json", '{"ship": "yes", "blockers": []}'),
        save("decide.1", "score.json", "{}"),
        handoff("Ship it."),
        save("decide.1", "score.json", '{"score": 3}'),
        handoff("Ship it."),
        save("decide.1", "verdict.json", '{"ship": true, "blockers": []}'),
        handoff("Ship it."),
      ],
    },
  ]);
  const p = plan("ticket", [agent("decide", "Decide.", { outputs: [VERDICT, score] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const ship = "verdict.json does not match its schema: `ship` must be a boolean, and it is a string.";
  assert.deepEqual(handoffReplies(w.turns()[0]!), [
    [false, `The handoff did not go through. ${ship} score.json does not match its schema: The file lacks the key \`score\`. Fix the files and call handoff again.`],
    [false, `The handoff did not go through. ${ship} Fix the file and call handoff again.`],
    [true, LAST],
  ]);
});

test("the note names the files the sending entry saved, then the step's inputs, each with its absolute path and description, and the files to save", async (t) => {
  const w = world(t, [
    { match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] },
    { match: "Decide", calls: [save("decide.1", "verdict.json", '{"ship": true, "blockers": []}'), handoff("Ship it.")] },
    { match: "Implement the plan", calls: [handoff("Implemented.")] },
  ]);
  const p = plan("ticket", [
    agent("plan", "Write the plan.", { exits: [exit("decide")], outputs: [{ file: "plan.md", description: "The plan, as numbered steps." }] }),
    agent("decide", "Decide.", { exits: [exit("implement")], outputs: [VERDICT] }),
    agent("implement", "Implement the plan.", { inputs: ["plan/plan.md"] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const run = w.run(id).dir;
  const folder = w.record(id).folder;
  assert.equal(
    noteOf(turnOf(w, "Decide.")),
    [
      "You are in the step decide of the workflow ticket. This is entry 1.",
      "",
      "The step plan handed off to this step with this message:",
      "",
      "The plan is saved.",
      "",
      "Files you can read:",
      `- plan/plan.md: ${run}/steps/plan/1/out/plan.md`,
      "  The plan, as numbered steps.",
      "",
      `Before you hand off, save these files in ${folder}/.sous/out/${id}/decide.1:`,
      "- verdict.json: Your decision.",
      "  It must match this JSON Schema:",
      SHOWN_SCHEMA,
      "",
      "When the work of this step is done, call the tool handoff with your message. It goes to the step implement.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.equal(
    noteOf(turnOf(w, "Implement the plan.")),
    [
      "You are in the step implement of the workflow ticket. This is entry 1.",
      "",
      "The step decide handed off to this step with this message:",
      "",
      "Ship it.",
      "",
      "Files you can read:",
      `- decide/verdict.json: ${run}/steps/decide/1/out/verdict.json`,
      "  Your decision.",
      `- plan/plan.md: ${run}/steps/plan/1/out/plan.md`,
      "  The plan, as numbered steps.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.ok(existsSync(`${run}/steps/decide/1/out/verdict.json`));
  assert.ok(existsSync(`${run}/steps/plan/1/out/plan.md`));
});

test("an input no entry has saved yet reads not saved yet", async (t) => {
  const w = world(t, [
    { match: "Write the draft", calls: [handoff("A draft.")] },
    { match: "Review the draft", calls: [save("review.1", "findings.md", "No blockers.\n"), handoff("No blockers.")] },
  ]);
  const p = plan("ticket", [
    agent("draft", "Write the draft.", { exits: [exit("review")], inputs: ["review/findings.md"] }),
    agent("review", "Review the draft.", { outputs: [{ file: "findings.md", description: "Each blocker, or No blockers." }] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.equal(
    noteOf(turnOf(w, "Write the draft.")),
    [
      "You are in the step draft of the workflow ticket. This is entry 1.",
      "",
      "Files you can read:",
      "- review/findings.md: not saved yet",
      "  Each blocker, or No blockers.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It goes to the step review.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("a step entered twice keeps both versions of its file, and a reference reads the last", async (t) => {
  const w = world(t, [
    { match: "Write it", times: 1, calls: [save("write.1", "draft.md", "First draft."), handoff("A draft.")] },
    { match: "Write it", calls: [save("write.2", "draft.md", "Second draft."), handoff("A shorter draft.")] },
    { match: "Review it", times: 1, calls: [handoff("Shorter, please.", "again")] },
    { match: "Review it", calls: [handoff("Good.", "ship")] },
    { match: "Sum it up", calls: [handoff("Done.")] },
  ]);
  const p = plan("loop", [
    agent("write", "Write it.", { exits: [exit("review")], outputs: [{ file: "draft.md" }] }),
    agent("review", "Review it.", { exits: [exit("again", "write"), exit("ship", "final")] }),
    agent("final", "Sum it up.", { inputs: ["write/draft.md"] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.equal(readFileSync(saved(w, id, "write.1", "draft.md"), "utf8"), "First draft.");
  assert.equal(readFileSync(saved(w, id, "write.2", "draft.md"), "utf8"), "Second draft.");
  const run = w.run(id).dir;
  const reviews = w.turns().filter((line) => line.texts?.at(-1) === "Review it.");
  assert.deepEqual(
    reviews.map((line) => noteOf(line).split("\n").filter((one) => one.startsWith("- write/"))),
    [[`- write/draft.md: ${run}/steps/write/1/out/draft.md`], [`- write/draft.md: ${run}/steps/write/2/out/draft.md`]],
  );
  assert.equal(
    noteOf(turnOf(w, "Sum it up.")),
    [
      "You are in the step final of the workflow loop. This is entry 1.",
      "",
      "The step review handed off to this step with this message:",
      "",
      "Good.",
      "",
      "Files you can read:",
      `- write/draft.md: ${run}/steps/write/2/out/draft.md`,
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("a script step saves its files in SOUS_OUT, and the next step's note names them", async (t) => {
  const w = world(t, [{ match: "Review the report", calls: [handoff("Reviewed.")] }]);
  const p = plan("check", [
    script("check", { run: 'printf "14 pass" > "$SOUS_OUT/report.txt"; echo checked' }, { exits: [exit("review")], outputs: [{ file: "report.txt", description: "The test report." }] }),
    agent("review", "Review the report."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.equal(readFileSync(saved(w, id, "check.1", "report.txt"), "utf8"), "14 pass");
  assert.deepEqual(filesIn(outOf(w, id, "check.1")), []);
  assert.equal(
    noteOf(turnOf(w, "Review the report.")),
    [
      "You are in the step review of the workflow check. This is entry 1.",
      "",
      "The script step check exited with code 0. Its output:",
      "",
      "checked",
      "",
      "Files you can read:",
      `- check/report.txt: ${w.run(id).dir}/steps/check/1/out/report.txt`,
      "  The test report.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("a script step that exits 0 without a declared output has failed: it blocks the run, or takes on_fail, and its record names the file", async (t) => {
  const w = world(t, [{ match: "Fix the check", calls: [handoff("Fixed.")] }]);

  const blocked = startRun(w.home, plan("check", [script("check", { run: "echo checked" }, { outputs: [{ file: "report.txt" }] })]), { project: w.projectDir }).id;
  assert.equal(await w.settled(blocked), "blocked");
  assert.equal(w.record(blocked).reason, "The script step check exited with code 0. It did not save report.txt. It has no on_fail, so sous resume runs it again.");
  assert.deepEqual(
    scriptLines(w, blocked, "check.1").map((line) => [line.code, line.problems]),
    [[0, ["It did not save report.txt."]]],
  );

  const p = plan("check", [script("check", { run: "echo checked" }, { onFail: "fix", outputs: [{ file: "report.txt" }] }), agent("fix", "Fix the check.")]);
  const failed = startRun(w.home, p, { project: w.projectDir }).id;
  assert.equal(await w.settled(failed), "done");
  assert.deepEqual(
    readEvents(w.run(failed)).flatMap((event) => (event.kind === "entered" ? [[event.entry, event.from, event.exit]] : [])),
    [
      ["check.1", undefined, undefined],
      ["fix.1", "check.1", "on_fail"],
    ],
  );
  assert.deepEqual(
    scriptLines(w, failed, "check.1").map((line) => [line.code, line.problems]),
    [[0, ["It did not save report.txt."]]],
  );
});

test("a script step's outputs get checks 6 and 7: each problem is a sentence in its record, its view, the reason it blocks and the next step's message", async (t) => {
  const w = world(t, [{ match: "Fix the check", calls: [handoff("Fixed.")] }]);
  const command = { run: `printf '{"ship": "yes", "blockers": []}' > "$SOUS_OUT/verdict.json"; echo checked` };
  const outputs = [{ file: "report.txt" }, VERDICT];
  const problems = ["It did not save report.txt.", "verdict.json does not match its schema: `ship` must be a boolean, and it is a string."];

  const blocked = startRun(w.home, plan("check", [script("check", command, { outputs })]), { project: w.projectDir }).id;
  assert.equal(await w.settled(blocked), "blocked");
  assert.equal(w.record(blocked).reason, `The script step check exited with code 0. ${problems.join(" ")} It has no on_fail, so sous resume runs it again.`);
  assert.deepEqual(
    scriptLines(w, blocked, "check.1").map((line) => line.problems),
    [problems],
  );
  assert.deepEqual(
    runView(w.home, blocked).scripts.map((one) => [one.entry, one.phase, one.code, one.problems]),
    [["check.1", "step", 0, problems]],
  );

  const failed = startRun(w.home, plan("check", [script("check", command, { onFail: "fix", outputs }), agent("fix", "Fix the check.")]), { project: w.projectDir }).id;
  assert.equal(await w.settled(failed), "done");
  assert.equal(
    noteOf(turnOf(w, "Fix the check.")),
    [
      "You are in the step fix of the workflow check. This is entry 1.",
      "",
      `The script step check exited with code 0. ${problems.join(" ")} Its output:`,
      "",
      "checked",
      "",
      "Files you can read:",
      `- check/verdict.json: ${w.run(failed).dir}/steps/check/1/out/verdict.json`,
      "  Your decision.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
});

test("a script step gets its files to read in SOUS_FILES, a line each with the name, a tab and the absolute path, without an input not saved yet", async (t) => {
  const w = world(t, [
    { match: "Write the draft", calls: [save("draft.1", "draft.md", "A draft.\n"), handoff("Drafted.")] },
    { match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), save("plan.1", "notes/risks.md", "None.\n"), handoff("The plan is saved.")] },
    { match: "Review it", calls: [save("review.1", "findings.md", "No blockers.\n"), handoff("Reviewed.")] },
  ]);
  const p = plan("ticket", [
    agent("draft", "Write the draft.", { exits: [exit("plan")], outputs: [{ file: "draft.md" }] }),
    agent("plan", "Write the plan.", { exits: [exit("check")], outputs: [{ file: "plan.md" }] }),
    script("check", { run: 'printf "%s" "$SOUS_FILES" > "$SOUS_OUT/files.txt"' }, { exits: [exit("review")], inputs: ["draft/draft.md", "plan/plan.md", "review/findings.md"] }),
    agent("review", "Review it.", { outputs: [{ file: "findings.md" }] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const run = w.run(id).dir;
  assert.equal(
    readFileSync(saved(w, id, "check.1", "files.txt"), "utf8"),
    [`plan/notes/risks.md\t${run}/steps/plan/1/out/notes/risks.md`, `plan/plan.md\t${run}/steps/plan/1/out/plan.md`, `draft/draft.md\t${run}/steps/draft/1/out/draft.md`].join("\n"),
  );
});

test("SOUS_FILES is empty when a script step has no file to read, and a handoff script does not get it", async (t) => {
  // Each script writes SOUS_FILES in brackets, or [unset] when it has no SOUS_FILES.
  const seen = { run: 'printf "[%s]" "${SOUS_FILES-unset}" > "$SOUS_OUT/files.txt"' };
  const w = world(t, [{ match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] }]);
  const p = plan("ticket", [
    script("first", seen, { exits: [exit("plan")] }),
    // plan.1 has a file to read, first/files.txt from the entry that sent it.
    agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }], handoff: [seen] }),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.equal(readFileSync(saved(w, id, "first.1", "files.txt"), "utf8"), "[]");
  assert.equal(readFileSync(saved(w, id, "plan.1", "files.txt"), "utf8"), "[unset]");
  assert.match(noteOf(turnOf(w, "Write the plan.")), /- first\/files\.txt: /, "plan.1 has a file to read");
});

/** The output a script prints: what its output folder held when it started, in brackets. */
const FOUND = `echo "found [$(ls -A "$SOUS_OUT" | tr '\\n' ' ')]"`;

test("a blocked script step that a resume runs again starts with an empty output folder, and its new files replace the entry's out folder", async (t) => {
  const w = world(t);
  const command = { run: `${FOUND}; if [ -f go.txt ]; then printf ok > "$SOUS_OUT/report.txt"; else printf old > "$SOUS_OUT/stale.txt"; fi` };
  const { id } = startRun(w.home, plan("check", [script("check", command, { outputs: [{ file: "report.txt" }] })]), { project: w.projectDir });
  assert.equal(await w.settled(id), "blocked");
  assert.deepEqual(filesIn(join(entryDir(w.run(id), "check.1"), "out")), ["stale.txt"]);

  writeFileSync(join(w.record(id).folder, "go.txt"), "");
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(filesIn(join(entryDir(w.run(id), "check.1"), "out")), ["report.txt"]);
  assert.deepEqual(
    scriptLines(w, id, "check.1").map((line) => line.output),
    ["found []", "found []"],
  );
});

test("a script step that a stop cut starts again with an empty output folder after the resume, and the stopped run kept the folder", async (t) => {
  const w = world(t);
  const command = { run: `${FOUND}; if [ -f go.txt ]; then printf ok > "$SOUS_OUT/report.txt"; else printf old > "$SOUS_OUT/stale.txt"; touch started.txt; sleep 30; fi` };
  const { id } = startRun(w.home, plan("check", [script("slow", command, { outputs: [{ file: "report.txt" }] })]), { project: w.projectDir });
  await w.until("the script to start", () => existsSync(join(w.record(id).folder, "started.txt")));
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  assert.ok(existsSync(join(outOf(w, id, "slow.1"), "stale.txt")), "a stopped run keeps its output folders");

  writeFileSync(join(w.record(id).folder, "go.txt"), "");
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "found []");
  assert.deepEqual(filesIn(join(entryDir(w.run(id), "slow.1"), "out")), ["report.txt"]);
});

test("sous removes an entry's output folder once it moved its files, the run's when the run is done, and a blocked run's at discard", async (t) => {
  const w = world(t);
  const listing = join(w.dir, "listing.txt");
  w.rules([
    { match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] },
    { match: "Implement it", calls: [{ tool: "Bash", args: { command: `ls -A ".sous/out/$SOUS_RUN_ID" > '${listing}'` } }, handoff("Implemented.")] },
  ]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { exits: [exit("implement")], outputs: [{ file: "plan.md" }] }), agent("implement", "Implement it.")]);
  const done = startRun(w.home, p, { project: w.projectDir, place: "folder" }).id;
  assert.equal(await w.settled(done), "done");
  assert.equal(readFileSync(listing, "utf8"), "implement.1\n", "plan.1's output folder went with its handoff");
  assert.equal(existsSync(join(w.projectDir, ".sous", "out", done)), false);

  const blocked = startRun(w.home, plan("check", [script("check", { run: 'printf old > "$SOUS_OUT/stale.txt"' }, { outputs: [{ file: "report.txt" }] })]), { project: w.projectDir, place: "folder" }).id;
  assert.equal(await w.settled(blocked), "blocked");
  assert.deepEqual(filesIn(join(entryDir(w.run(blocked), "check.1"), "out")), ["stale.txt"]);
  assert.equal(existsSync(outOf(w, blocked, "check.1")), false, "the entry's output folder went once sous moved its files");
  assert.ok(existsSync(join(w.projectDir, ".sous", "out", blocked)), "a blocked run keeps its output folder");
  await discardRun(w.home, blocked);
  assert.equal(existsSync(join(w.projectDir, ".sous", "out", blocked)), false);
});

test("a failed run keeps its output folders, so the resume goes on with the files saved there, and they go when the run is done", async (t) => {
  const w = world(t, [
    { match: "^Continue, or call handoff", times: 1, fail: "The model is overloaded.", calls: [] },
    { match: "^Continue", calls: [handoff("The plan is saved.")] },
    { match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n")] },
  ]);
  const { id } = startRun(w.home, plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]), { project: w.projectDir });
  assert.equal(await w.settled(id), "failed");
  assert.equal(readFileSync(join(outOf(w, id, "plan.1"), "plan.md"), "utf8"), "1. Add the test.\n", "a failed run keeps its output folders");

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(readFileSync(saved(w, id, "plan.1", "plan.md"), "utf8"), "1. Add the test.\n");
  assert.equal(existsSync(join(w.record(id).folder, ".sous", "out", id)), false);
});

/**
 * Runs a step that saves plan.md and hands off, then writes late.md in its output folder and waits,
 * and gives git's status of the run's worktree while late.md is there. The run is done after.
 */
async function statusAfterRun(w: World, name: string): Promise<string[]> {
  const late = `mkdir -p ".sous/out/$SOUS_RUN_ID/plan.1" && printf "After the handoff.\\n" > ".sous/out/$SOUS_RUN_ID/plan.1/late.md" && touch '${join(w.dir, `${name}-late`)}' && ${waitFor(w, `${name}-go`)}`;
  w.rules([{ match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")], run: late }]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  await w.until("the turn to write late.md", () => existsSync(join(w.dir, `${name}-late`)));
  const folder = w.record(id).folder;
  assert.equal(w.record(id).place, "worktree");
  assert.ok(existsSync(join(outOf(w, id, "plan.1"), "late.md")), "a file is left in the output folder");
  const status = git(folder, "status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean);
  release(w, `${name}-go`);
  assert.equal(await w.settled(id), "done");
  return status;
}

test("git status in the run's worktree lists no file of .sous/out, also when the project's own .sous/.gitignore does not name it", async (t) => {
  const w = world(t);
  writeFileSync(join(w.projectDir, ".git", "info", "exclude"), ".claude/\n.codex/\n");
  const first = await statusAfterRun(w, "first");
  assert.deepEqual(first.filter((line) => line.includes(".sous/out")), [], first.join("\n"));

  mkdirSync(join(w.projectDir, ".sous"), { recursive: true });
  writeFileSync(join(w.projectDir, ".sous", ".gitignore"), "notes.md\n");
  git(w.projectDir, "add", ".sous/.gitignore");
  git(w.projectDir, "commit", "--quiet", "-m", "Ignore the notes");
  const second = await statusAfterRun(w, "second");
  assert.deepEqual(second.filter((line) => line.includes(".sous/out")), [], second.join("\n"));
  assert.deepEqual(second, [], "nothing else of sous shows either");
});
