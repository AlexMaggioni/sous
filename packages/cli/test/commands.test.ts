// sous's help and its wrong calls (design 10.1): help, --help and <command> --help print the same
// list of every command and flag, and a wrong call exits 2 with what is wrong. A call whose words
// are wrong starts no server. A run that does not exist, and inputs that go with no workflow, are
// the server's to find. So is a workflow with a problem, such as `{{ inputs.word }}` (decision
// 113). `sous check` names it, and `sous run` refuses to start it.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { COMMANDS } from "../src/main.js";
import { world } from "./helpers/world.js";

const NAMES = ["run", "status", "log", "wait", "tell", "approve", "artifacts", "join", "stop", "resume", "discard", "check", "catalog", "init", "doctor", "trigger", "connector", "serve", "mcp", "skill", "help"];
const FLAGS = ["--wait", "--json", "--hands-off", "--overseer", "--set", "--place", "--env-file", "--from", "--timeout", "--agent", "--tree", "-f", "--entry", "--exit", "--note", "--port", "--no-open", "--stop", "--project", "--all", "--delivery", "--file", "--limit"];
const LIST = "run, status, log, wait, tell, approve, artifacts, join, stop, resume, discard, check, catalog, init, doctor, trigger, connector, serve, mcp, skill and help";

test("help names every command and every flag, and --help after a command prints the same", async (t) => {
  const w = await world(t);
  assert.deepEqual(COMMANDS, NAMES);
  const help = await w.sous("help");
  assert.deepEqual([help.code, help.err], [0, ""]);
  for (const name of NAMES) assert.match(help.out, new RegExp(`^  sous ${name}\\b`, "m"), name);
  for (const flag of FLAGS) assert.ok(help.out.includes(` ${flag}`), flag);
  assert.ok(help.out.includes("exit 0 when the run is done, 1 when it failed, 2 on a wrong call, 3 when it waits for you, 4 when it was stopped, 5 when the timeout passed and 6 when it is blocked"), help.out);
  assert.ok(help.out.includes("sous skill install|uninstall|status          Installs, removes or shows the sous skill of Claude Code and Codex."), help.out);
  assert.ok(help.out.includes("Claude Code adds it with: claude mcp add sous -- sous mcp"), help.out);
  for (const args of [["--help"], ["-h"], ["run", "--help"], ["approve", "x", "--help"], ["mcp", "--help"], ["skill", "--help"]]) {
    const same = await w.sous(...args);
    assert.deepEqual([same.code, same.out, same.err], [0, help.out, ""], args.join(" "));
  }
  assert.equal(w.server(), undefined, "help started a server");
});

test("a call with wrong words exits 2 with what is wrong, and starts no server", async (t) => {
  const w = await world(t);
  const wrong: Array<[string[], string]> = [
    [[], `Name a command. The commands are ${LIST}.`],
    [["nope"], `Unknown command nope. The commands are ${LIST}.`],
    [["wait"], "wait takes one run id."],
    [["wait", "a", "b"], "wait takes one run id."],
    [["wait", "x", "--timeout", "soon"], "--timeout takes a number of seconds."],
    [["wait", "x", "--timeout"], "--timeout needs a value."],
    [["wait", "x", "--follow"], "Unknown option --follow."],
    [["run"], 'run takes a workflow or a prompt: run <workflow> [--<input> <value>] or run "<prompt>".'],
    [["run", "w", "--place", "elsewhere"], "--place takes worktree or folder."],
    [["run", "w", "--overseer"], "--overseer needs a value."],
    [["run", "w", "--timeout", "5"], "--timeout goes with --wait."],
    [["run", "w", "--wait=yes"], "--wait takes no value."],
    [["status", "a", "b"], "status takes at most one run id."],
    [["status", "--tree"], "--tree goes with a run id."],
    [["log"], "log takes one run id."],
    [["log", "x", "--entry"], "--entry needs a value."],
    [["log", "x", "--json"], "Unknown option --json."],
    [["tell", "x"], 'tell takes a run, an entry if you name one, and the message: tell <run> [<entry>] "<text>".'],
    [["tell", "x", "a", "b", "c"], 'tell takes a run, an entry if you name one, and the message: tell <run> [<entry>] "<text>".'],
    [["approve"], 'approve takes a run, and an entry if you name one: approve <run> [<entry>] [--exit <name>] [--note "<text>"].'],
    [["approve", "x", "--exit"], "--exit needs a value."],
    [["artifacts"], "artifacts takes a run, and an entry and a file to print one: artifacts <run> [<entry> <file>]."],
    [["artifacts", "x", "plan.1"], "artifacts takes a run, and an entry and a file to print one: artifacts <run> [<entry> <file>]."],
    [["join"], "join takes a run, and an entry if you name one: join <run> [<entry>]."],
    [["stop"], "stop takes one run id."],
    [["stop", "x", "--json"], "Unknown option --json."],
    [["resume", "x", "--set"], "--set needs a value."],
    [["discard", "x", "y"], "discard takes one run id."],
    [["check"], "check takes a workflow or an agent, by its name or its path, and --json."],
    [["catalog", "x"], "catalog takes no arguments."],
    [["init", "x"], "init takes no arguments."],
    [["doctor", "x"], "doctor takes no arguments."],
    [["mcp", "x"], "mcp takes no arguments."],
    [["serve", "x"], "serve takes no arguments."],
    [["serve", "--port", "x"], "--port takes a number from 0 to 65535."],
    [["serve", "--port", "70000"], "--port takes a number from 0 to 65535."],
    [["skill"], "skill takes install, uninstall or status."],
    [["skill", "nope"], "skill takes install, uninstall or status."],
  ];
  for (const [args, message] of wrong) {
    const ran = await w.sous(...args);
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${message}\n`], args.join(" "));
  }
  assert.equal(existsSync(join(w.home, "server.json")), false, "a wrong call started a server");
});

test("a run that does not exist, inputs given to a prompt and more words after a workflow exit 2 with the server's or the CLI's sentence", async (t) => {
  const w = await world(t);
  w.write("w.yaml", "inputs:\n  who: { required: true }\nsteps:\n  - id: a\n    prompt: Greet {{who}}.\n");
  const missing = "There is no run 20261210-101500-3f9a. sous status lists the runs.";
  const wrong: Array<[string[], string]> = [
    [["wait", "20261210-101500-3f9a"], missing],
    [["status", "20261210-101500-3f9a"], missing],
    [["log", "20261210-101500-3f9a"], missing],
    [["tell", "20261210-101500-3f9a", "Hello."], missing],
    [["approve", "20261210-101500-3f9a"], missing],
    [["artifacts", "20261210-101500-3f9a"], missing],
    [["join", "20261210-101500-3f9a"], missing],
    [["stop", "20261210-101500-3f9a"], missing],
    [["resume", "20261210-101500-3f9a"], missing],
    [["discard", "20261210-101500-3f9a"], missing],
    [["run", "Fix", "the bug.", "--ticket", "T-1"], "Unknown option --ticket. Inputs go with a workflow, and no workflow is named Fix."],
    [["run", "nope.yaml", "--who", "Ada"], "Unknown option --who. Inputs go with a workflow, and no workflow is named nope.yaml."],
    [["run", "Fix the login/logout bug", "--ticket", "T-1"], "Unknown option --ticket. Inputs go with a workflow, and no workflow is named Fix the login/logout bug."],
    [["run", "w.yaml", "more", "words"], "A workflow takes its inputs as --name value, not as more words: more words"],
    [["run", "w.yaml", "--agent", "fixer"], "--agent goes with a prompt."],
    [["run", "w.yaml", "--who"], "--who needs a value."],
    [["run", "w.yaml"], "The input who is required. Give it as --who <value>."],
  ];
  for (const [args, message] of wrong) {
    const ran = await w.sous(...args);
    assert.deepEqual([ran.code, ran.out, ran.err], [2, "", `sous: ${message}\n`], args.join(" "));
  }
});

test("check names {{ inputs.word }} as a problem, and run refuses to start the workflow and makes no run", async (t) => {
  const w = await world(t);
  w.write(".sous/workflows/note.yaml", "inputs:\n  topic: {}\n  word: { required: true }\nsteps:\n  - id: write\n    prompt: Write a note on {{ inputs.word }}.\n");
  const problem = "`prompt` of step write uses {{ inputs.word }}. Write {{word}}.";

  assert.deepEqual(Object.values(await w.sous("check", "note")), [1, `${problem}\n`, ""]);
  assert.deepEqual(Object.values(await w.sous("run", "note", "--word", "soup")), [2, "", `sous: ${problem}\n`]);
  assert.deepEqual(await w.client().runs.list(), [], "no run started");
  assert.deepEqual(w.turns(), [], "no agent was given a turn");
});
