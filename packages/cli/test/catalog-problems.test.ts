// `sous catalog`'s text keeps one line per agent and per workflow (dynamic workflows DESIGN.md
// section 5.8): a section title starts at column 0, and every other line is indented. An agent file
// that does not parse, or a workflow file that does not load, shows its problem on its row, on one
// line, marked "problem:" or "problems:" so a reader tells it from a description. --json keeps the
// problem as the program or the parser gave it.

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { readAgentFile } from "../src/agents.js";
import { parseWorkflow } from "../src/workflow.js";
import { catalogJson, catalogWorld, lineAt, ok, put } from "./helpers/catalog.js";

const TITLES = ["harnesses", "workflows", "agents"];

/** Text on one line, as the catalog prints a problem: each newline and the space around it becomes one space, and the ends lose theirs. */
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ").trim();

/** What reading the agent file throws. */
function agentProblem(file: string): string {
  try {
    readAgentFile(file);
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail(`${file} parsed`);
}

test("an agent file that does not parse and a workflow that does not load each show their problem on their row, on one line", async (t) => {
  const { w } = catalogWorld(t);
  const bad = put(join(w.projectDir, ".codex", "agents", "bad.toml"), 'description = "A bad file"\nthis is = not toml [\n');
  const brokenText = "---\nteam:\n  writer: [\n---\nWrite it.\n";
  const broken = put(join(w.projectDir, ".sous", "workflows", "broken.md"), brokenText);
  w.agent("writer", "---\nname: writer\ndescription: Writes the notes\n---\nWrite them.\n");
  const said = agentProblem(bad);
  const problems = parseWorkflow(brokenText, broken).problems;
  assert.match(said, /\n/, "the parser's problem has more than one line");
  assert.notDeepEqual(problems, [], "the workflow does not load");

  const text = ok(await w.sous("catalog"));
  const strays = text.split("\n").filter((line) => line !== "" && !line.startsWith("  ") && !TITLES.includes(line));
  assert.deepEqual(strays, [], `each line is a section title or indented:\n${text}`);
  const agent = lineAt(text, /^ {2}bad\s/);
  assert.match(agent.line, /^ {2}bad +codex +project +problem: /);
  assert.ok(agent.line.endsWith(`problem: ${oneLine(said)}`), agent.line);
  assert.match(lineAt(text, /^ {2}writer\s/).line, /^ {2}writer +claude +project +Writes the notes$/);
  const flow = lineAt(text, /^ {2}broken\s/);
  assert.equal(flow.next.trim(), `${problems.length === 1 ? "problem" : "problems"}: ${oneLine(problems.join(" "))}`);

  const json = await catalogJson(w);
  assert.equal(json.agents.find((row) => row.name === "bad")?.problem, said);
  assert.deepEqual(json.workflows.find((row) => row.name === "broken")?.problems, problems);
});
