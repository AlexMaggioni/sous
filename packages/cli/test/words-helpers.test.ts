// The system words of a helper member, section 5.5 of docs/features/dynamic-workflows/DESIGN.md,
// and the help's line on the tools, section 5.9. A helper member's question and its result go to
// the member that started its run, unless its route to the person needs approval. A helper in a
// worktree of its own reads that it commits there. Every member that may start helpers reads how
// to start one and how to wait for them: it ends its turn, and each result comes as a message. A
// handoff to the person is a question, so it is no way to wait, and a helper sends its result with
// a handoff to done, not to the person, since after a question it waits for the answer. A handoff
// to done stops the helpers that still work, so a member that may hand to done reads to make it
// only once it has the results it needs, or to stop the rest on purpose, and its last line says
// to call handoff once no helper of its still works or it means to stop the rest.

import assert from "node:assert/strict";
import { test } from "node:test";
import { notesPath } from "../src/place.js";
import { firstTurn, handoff, recordOf, REVIEW, start, startCall, startedHelper, workflowText, world, type World } from "./helpers/world.js";

/** What a member that may hand to done reads on a handoff to done while its helpers work. */
const DONE_STOPS = "A handoff to done stops every helper that still works, so hand to done only once you have the results you need, or to stop the rest on purpose. ";

/** The lines every member that may start helpers reads, for its run `id`. The done sentence only when it may hand to done. */
const helperSentence = (id: string, done = true) =>
  "For a side task, start a helper with the tool mcp__sous__start(name, prompt). name is a saved workflow, an agent, the path of a workflow file, or a name of your choosing for a plain session. The tool answers at once with the helper's name and run id. The helper's result and its questions come to you as messages from it. To wait for them, end your turn without a handoff. Your next turn starts when one comes. A handoff to person asks a question, so don't use it to wait. " +
  (done ? DONE_STOPS : "") +
  `\`sous status --tree ${id}\` lists your helpers, and the sous skill says how to choose and lead them.`;

/** The opening lines of a plain session's system words, up to its routes. */
const HEAD = (name: string) => [
  `You are ${name}, one member of a team of agent sessions in a sous run.`,
  "Work moves only through the tool mcp__sous__handoff(to, message). The text of your turn is not passed on: the message is all the receiver gets.",
  "You can hand to:",
  "- done",
];

/** The notes line, for a run that works in `folder`. */
const notesLine = (folder: string) => `The notes file of the run is ${notesPath(folder)}. Write your decisions and assumptions there, in one or two lines each, and read what the others wrote.`;

/** The last line of a member that may not start helpers, or may not hand to done. */
const LAST = "Call handoff once, when your part is done, then end your turn.";

/** The last line of a member that may start helpers and hand to done: it calls handoff once no helper of its still works, or once it means to stop the rest. */
const LAST_WAIT = "Call handoff once, when your part is done and no helper of yours still works or you mean to stop the rest, then end your turn.";

/** A helper's done line: its result goes to its starter with a handoff to done, never to the person, since that asks a question and waits. */
const HELPER_DONE =
  "A handoff to done ends this helper run, and its message goes to agent, which started it, as the result. Send your result that way and not to person, since after a handoff to person you wait for an answer.";

/** The system text of the member's first turn. */
const systemOf = async (w: World, member: string): Promise<string> => (await firstTurn(w, member)).system!;

test("a helper member's question and result go to the member that started it, and every member reads how to wait for its helpers", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Moved.")], answer: "Done." },
    { system: "You are agent,", match: "^Moved\\.$", calls: [handoff("Migrated.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Migrated.", ended.stderr);
  const folder = recordOf(w, id).folder;
  assert.equal(recordOf(w, helper.id).folder, folder, "the helper shares its starter's folder");

  assert.equal(
    await systemOf(w, "migrator"),
    [
      ...HEAD("migrator"),
      "- person, to ask. In this helper run your question goes to agent, which started it.",
      "Leave out `to` to hand to done.",
      HELPER_DONE,
      helperSentence(helper.id),
      notesLine(folder),
      LAST_WAIT,
    ].join("\n"),
  );
  assert.equal(
    await systemOf(w, "agent"),
    [
      ...HEAD("agent"),
      "- person, to ask the person who started the run.",
      "Leave out `to` to hand to done.",
      "A handoff to done ends the run, and its message is the run's result.",
      helperSentence(id),
      notesLine(folder),
      LAST_WAIT,
    ].join("\n"),
  );
});

test("a helper in a worktree of its own reads that it commits its work on its branch", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables.", place: "worktree" })], answer: "Started." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Moved.")], answer: "Done." },
    { system: "You are agent,", match: "^Moved\\.$", calls: [handoff("Migrated.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Migrated.", ended.stderr);
  const child = recordOf(w, helper.id);
  assert.equal(child.branch, `sous/${helper.id}`);

  assert.equal(
    await systemOf(w, "migrator"),
    [
      ...HEAD("migrator"),
      "- person, to ask. In this helper run your question goes to agent, which started it.",
      "Leave out `to` to hand to done.",
      HELPER_DONE,
      `You work in a worktree of your own, on the branch sous/${helper.id}. Commit your work there before you hand to done, since agent takes it from the branch.`,
      helperSentence(helper.id),
      notesLine(child.folder),
      LAST_WAIT,
    ].join("\n"),
  );
});

test("a helper member whose route to the person needs approval asks the person, and its result still goes to its starter", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Ship it\\.$", calls: [startCall({ name: "review" })], answer: "Started." },
    { system: "You are reviewer,", match: "^Review the change\\.$", calls: [handoff("Reviewed.", "done")], answer: "Done." },
    { system: "You are agent,", match: "^Reviewed\\.$", calls: [handoff("Shipped.")], answer: "Done." },
  ]);
  w.workflow("review", REVIEW);
  const id = await start(w, "Ship it.");
  await startedHelper(w, id);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Shipped.", ended.stderr);

  const reviewer = (await systemOf(w, "reviewer")).split("\n");
  assert.ok(
    reviewer.includes("- person, to ask the person who started the run. The person must approve what you hand there before you go on, so hand your draft there and wait for the answer."),
    reviewer.join("\n"),
  );
  assert.ok(reviewer.includes(HELPER_DONE), reviewer.join("\n"));
});

test("a member with no route to done reads how to wait for its helpers, and nothing on a handoff to done", async (t) => {
  const w = world(t, [
    { system: "You are writer,", match: "^Write the notes\\.$", calls: [handoff("Written.")], answer: "Done." },
    { system: "You are editor,", match: "^Written\\.$", calls: [handoff("Edited.")], answer: "Done." },
  ]);
  w.workflow("notes", workflowText(["start: writer", "team:", "  writer:", "    to: { editor: {} }", "  editor:", "    to: { done: {} }"], "Write the notes."));
  const id = await start(w, "notes");
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Edited.", ended.stderr);

  const writer = (await systemOf(w, "writer")).split("\n");
  assert.ok(writer.includes("- editor"), writer.join("\n"));
  assert.ok(!writer.includes("- done"), "the writer hands only to the editor");
  assert.ok(writer.includes(helperSentence(id, false)), writer.join("\n"));
  assert.equal(writer.at(-1), LAST, "a handoff to the editor stops no helper");
  const editor = (await systemOf(w, "editor")).split("\n");
  assert.ok(editor.includes(helperSentence(id)), "the editor may hand to done");
  assert.equal(editor.at(-1), LAST_WAIT);
});

test("a member that may not start helpers reads the plain line on its handoff", async (t) => {
  const w = world(t, [{ system: "You are agent,", match: "^Port the parser\\.$", calls: [handoff("Ported.")], answer: "Done." }]);
  w.workflow("port", workflowText(["team:", "  agent:", "    helpers: false", "    to: [done]"], "Port the parser."));
  const id = await start(w, "port");
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Ported.", ended.stderr);
  assert.equal((await systemOf(w, "agent")).split("\n").at(-1), LAST);
});

test("the help is section 5.9's text, and its line on the tools says start takes more than a name and a prompt", async (t) => {
  const w = world(t);
  const help = await w.sous("help");
  assert.equal(help.code, 0, help.stderr);
  assert.equal(
    help.stdout.trimEnd(),
    [
      "sous runs a team of agent sessions that hand work to each other, in the background.",
      "",
      '  sous run [--team a,b] "<prompt>"     one session, named agent, or a chain: a hands to b, then done',
      "  sous run <workflow> [--input value]  .sous/workflows/<name>.md, then ~/.sous/workflows",
      "    --wait, --json        follow the run and print its result; print { id } as JSON",
      "    --hands-off, --overseer <agent>   nobody answers questions, or that agent does in your place",
      "    --set [<member>.]model|effort|harness=<value>, on run and resume; --place worktree|folder",
      "    --env-file <path>     variables for each turn and route command, read again each time",
      "  sous wait <run> [--timeout N] [--json]   wait for the run to end, N seconds at most",
      "  sous status [run] [--tree] [--json]  runs and helpers, what needs you first, or one run's thread",
      "  sous log <run> [-f]                  the messages in full, -f follows the run",
      '  sous tell <run> [member|a,b] "<text>"   answer a question, or tell members, also mid-turn',
      '  sous approve <run> [member] [--note "<text>"]   approve what waits for you, with a note',
      "  sous join <run> <member>             open the member's session here; it goes on when you leave",
      "  sous stop <run>, sous resume <run>   stop and keep the sessions; go on after a stop or a kill",
      "  sous discard <run>, sous version     delete an ended run, its worktrees and branches; the version",
      "  sous check <workflow|agent> [--input value]   name the file's problems; exit 1 if it has any",
      "  sous catalog [--json]                the harnesses ready here, their models, workflows and agents",
      "  sous serve [--port N] [--no-open]    a page of the runs, to watch, answer and approve them",
      "  sous schedule [on|off <workflow>] [--json]   turn a workflow's schedule on or off, or list them",
      "  sous service install|uninstall|status [--json]   sous serve at login",
      "  sous skill install|uninstall|status [--json]     the skill that tells agents how to drive sous",
      "Members call handoff(to, message) and start(name, prompt, ...) for helpers; sous: limits commands.",
      "wait and run --wait exit 0 done, 1 failed, 2 wrong call, 3 waits for you, 4 stopped, 5 timed out.",
    ].join("\n"),
  );
});
