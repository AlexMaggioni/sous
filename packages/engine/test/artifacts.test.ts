// Artifacts on the fakes with a real worker process (design 5.2, 5.3, 7.2, 7.3 and 7.4): the output
// folder an entry saves in, the files sous moves into the entry's out/ folder at the handoff, a
// missing output and a JSON output against its schema refused with the design's words, the files a
// note names to read and to save, the versions of a step entered twice, a script step's SOUS_OUT,
// and git, which ignores the output folders.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { entryDir } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import type { Output } from "../src/plan.js";
import { startRun } from "../src/runs.js";
import { agent, exit, plan, script } from "./helpers/plan.js";
import { git, handoff, repliesOf, world, type FakeCallRule, type FakeLine, type World } from "./helpers/world.js";

const LAST = "Handed off. This was the last step, so the run ends with your message as its result. End your turn now.";

/** A Write call of a fake turn: the file `file` in the output folder of `entry`, from the session's folder. */
const save = (entry: string, file: string, content: string): FakeCallRule => ({ tool: "Write", args: { file_path: `.sous/out/${entry}/${file}`, content } });

/** The replies of a turn's handoff calls, each [accepted, text]. */
const handoffReplies = (line: FakeLine) => repliesOf(line.calls?.filter((call) => call.tool === "handoff"));

/** The note of a turn, without the blank line the Claude adapter ends it with. */
const noteOf = (line: FakeLine) => line.texts![0]!.replace(/\n\n$/, "");

/** The turn whose prompt ends with `prompt`. */
const turnOf = (w: World, prompt: string) => w.turns().find((line) => line.texts?.at(-1) === prompt)!;

/** Where an entry's saved file is, in the run's folder. */
const saved = (w: World, id: string, entry: string, file: string) => join(entryDir(w.run(id), entry), "out", file);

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

  const out = join(w.record(id).folder, ".sous", "out", "plan.1");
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

test("at the handoff sous moves each saved file into the entry's out folder, and the working folder keeps none", async (t) => {
  const w = world(t, [{ match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] }]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.equal(readFileSync(saved(w, id, "plan.1", "plan.md"), "utf8"), "1. Add the test.\n");
  assert.deepEqual(filesIn(join(w.record(id).folder, ".sous", "out", "plan.1")), []);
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
  assert.deepEqual(filesIn(join(w.record(id).folder, ".sous", "out", "plan.1")), []);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "handoff" ? [event.artifacts] : [])),
    [["notes/risks.md", "plan.md"]],
  );
});

test("the output folder is empty when an entry starts, even when a file of that name was left there", async (t) => {
  const w = world(t, [{ match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")] }]);
  mkdirSync(join(w.projectDir, ".sous", "out", "plan.1"), { recursive: true });
  writeFileSync(join(w.projectDir, ".sous", "out", "plan.1", "stale.md"), "From before.\n");
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]);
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
      `Before you hand off, save these files in ${folder}/.sous/out/decide.1:`,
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
  assert.deepEqual(filesIn(join(w.record(id).folder, ".sous", "out", "check.1")), []);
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
  const scriptLines = (id: string) =>
    readFileSync(join(entryDir(w.run(id), "check.1"), "scripts.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

  const blocked = startRun(w.home, plan("check", [script("check", { run: "echo checked" }, { outputs: [{ file: "report.txt" }] })]), { project: w.projectDir }).id;
  assert.equal(await w.settled(blocked), "blocked");
  assert.equal(w.record(blocked).reason, "The script step check exited with code 0 without saving report.txt, and has no on_fail. sous resume runs it again.");
  assert.deepEqual(
    scriptLines(blocked).map((line) => [line.code, line.missing]),
    [[0, ["report.txt"]]],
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
    scriptLines(failed).map((line) => [line.code, line.missing]),
    [[0, ["report.txt"]]],
  );
});

/** Runs a step that saves plan.md and hands off, then writes late.md in its output folder, and gives git's status of the run's worktree. */
async function statusAfterRun(w: World): Promise<string[]> {
  w.rules([{ match: "Write the plan", calls: [save("plan.1", "plan.md", "1. Add the test.\n"), handoff("The plan is saved.")], files: { ".sous/out/plan.1/late.md": "After the handoff.\n" } }]);
  const p = plan("ticket", [agent("plan", "Write the plan.", { outputs: [{ file: "plan.md" }] })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  const folder = w.record(id).folder;
  assert.equal(w.record(id).place, "worktree");
  assert.ok(existsSync(join(folder, ".sous", "out", "plan.1", "late.md")), "a file is left in the output folder");
  return git(folder, "status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean);
}

test("git status in the run's worktree lists no file of .sous/out, also when the project's own .sous/.gitignore does not name it", async (t) => {
  const w = world(t);
  writeFileSync(join(w.projectDir, ".git", "info", "exclude"), ".claude/\n.codex/\n");
  const first = await statusAfterRun(w);
  assert.deepEqual(first.filter((line) => line.includes(".sous/out")), [], first.join("\n"));

  mkdirSync(join(w.projectDir, ".sous"), { recursive: true });
  writeFileSync(join(w.projectDir, ".sous", ".gitignore"), "notes.md\n");
  git(w.projectDir, "add", ".sous/.gitignore");
  git(w.projectDir, "commit", "--quiet", "-m", "Ignore the notes");
  const second = await statusAfterRun(w);
  assert.deepEqual(second.filter((line) => line.includes(".sous/out")), [], second.join("\n"));
  assert.deepEqual(second, [], "nothing else of sous shows either");
});
