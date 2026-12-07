// The `on:` block of a workflow: how parseWorkflow reads it, the problems of a block of the wrong
// shape, the problems sous check names in it, sous run refusing a file whose block has a problem,
// and loadWorkflow passing the block and the frontmatter's state through.

import assert from "node:assert/strict";
import { test } from "node:test";
import { loadWorkflow } from "../src/runs.js";
import { parseWorkflow } from "../src/workflow.js";
import { world, type SousResult } from "./helpers/world.js";

const FILE = "/project/.sous/workflows/scout.md";

/** A workflow named scout with `top` as its first frontmatter lines and one member, scout. */
function scout(...top: string[]): string {
  return ["---", ...top, "team:", "  scout:", "    to: [done]", "---", "Look for work.", ""].join("\n");
}

/** scout with the input team, required, used by the brief. */
function needsTeam(...top: string[]): string {
  return ["---", "inputs:", "  team: { required: true }", ...top, "team:", "  scout:", "    to: [done]", "---", "Look for work of {{team}}.", ""].join("\n");
}

/** The problems a check lists, each without its "- ". */
const listed = (result: SousResult) =>
  result.stdout
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2));

test("an on: key reads as on, not as true, and the block comes back on the workflow", () => {
  const parsed = parseWorkflow(scout("on:", '  schedule: "0 * * * *"'), FILE);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.frontmatter, true);
  assert.deepEqual(parsed.on, { schedule: "0 * * * *", inputs: {}, handsOff: false });
  assert.deepEqual(parsed.workflow?.on, parsed.on);
});

test("a block that leaves out inputs and hands_off gets {} and false", () => {
  const parsed = parseWorkflow(scout('on: { schedule: "*/5 * * * *" }'), FILE);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.on?.inputs, {});
  assert.equal(parsed.on?.handsOff, false);
  assert.equal(parsed.on !== undefined && Object.hasOwn(parsed.on, "overseer"), false);
});

test("a full block gives each value, and each input value as its string", () => {
  const source = [
    "---",
    "inputs:",
    "  label: {}",
    "  price: {}",
    "  urgent: {}",
    "on:",
    '  schedule: "0 9 * * 1-5"',
    "  inputs: { label: bug, price: 1.50, urgent: true }",
    "  hands_off: true",
    "  overseer: lead",
    "team:",
    "  scout:",
    "    to: [done]",
    "---",
    "Find {{label}} at {{price}}, urgent {{urgent}}.",
    "",
  ].join("\n");
  const parsed = parseWorkflow(source, FILE);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.on, { schedule: "0 9 * * 1-5", inputs: { label: "bug", price: "1.5", urgent: "true" }, handsOff: true, overseer: "lead" });
});

/** Each block of the wrong shape, with the problem it gives. */
const SHAPES: Array<[string[], string]> = [
  [["on: hourly"], "on: takes a map with a schedule key."],
  [["on:"], "on: takes a map with a schedule key."],
  [["on: [a, b]"], "on: takes a map with a schedule key."],
  [["on: { hands_off: true }"], 'on.schedule is missing. It takes a cron line, such as "0 * * * *".'],
  [["on: { schedule: 5 }"], 'on.schedule is missing. It takes a cron line, such as "0 * * * *".'],
  [['on: { schedule: "0 * * * *", inputs: [label] }'], "on.inputs takes a map of names to strings, numbers, or true and false."],
  [['on: { schedule: "0 * * * *", inputs: { label: [bug] } }'], "on.inputs takes a map of names to strings, numbers, or true and false."],
  [['on: { schedule: "0 * * * *", inputs: { label: { name: bug } } }'], "on.inputs takes a map of names to strings, numbers, or true and false."],
  [["on:", '  schedule: "0 * * * *"', "  inputs:", "    label:"], "on.inputs takes a map of names to strings, numbers, or true and false."],
  [['on: { schedule: "0 * * * *", hands_off: yes }'], "on.hands_off must be true or false."],
  [['on: { schedule: "0 * * * *", hands_off: 1 }'], "on.hands_off must be true or false."],
  [['on: { schedule: "0 * * * *", overseer: "" }'], "on.overseer takes an agent's name."],
  [['on: { schedule: "0 * * * *", overseer: 3 }'], "on.overseer takes an agent's name."],
];

test("each block of the wrong shape gives its problem and no on, with the frontmatter read", () => {
  for (const [lines, problem] of SHAPES) {
    const parsed = parseWorkflow(scout(...lines), FILE);
    const said = `${lines.join(" / ")}\n${parsed.problems.join("\n")}`;
    assert.ok(parsed.problems.includes(problem), said);
    assert.equal(parsed.on, undefined, said);
    assert.equal(parsed.frontmatter, true, said);
    assert.equal(parsed.workflow, undefined, said);
  }
});

test("a file whose frontmatter cannot be read gives frontmatter false, and its first problem says why", () => {
  const none = parseWorkflow("Look for work.\n", FILE);
  assert.equal(none.frontmatter, false);
  assert.match(none.problems[0]!, /has no frontmatter/);

  // An unquoted cron line is a YAML alias, so the frontmatter is not YAML.
  const notYaml = parseWorkflow(scout("on:", "  schedule: * * * * *"), FILE);
  assert.equal(notYaml.frontmatter, false);
  assert.match(notYaml.problems[0]!, /is not valid YAML/);

  const notMap = parseWorkflow(["---", "- scout", "---", "Look for work.", ""].join("\n"), FILE);
  assert.equal(notMap.frontmatter, false);
  assert.match(notMap.problems[0]!, /must be a map/);
});

test("a block of the right shape still comes back when its cron line, an input or the overseer has a problem", () => {
  const cron = parseWorkflow(scout('on: { schedule: "0 24 * * *" }'), FILE);
  assert.ok(cron.problems.includes("on.schedule: the hour field has 24, and hours go from 0 to 23."), cron.problems.join("\n"));
  assert.equal(cron.workflow, undefined);
  assert.deepEqual(cron.on, { schedule: "0 24 * * *", inputs: {}, handsOff: false });

  const input = parseWorkflow(scout('on: { schedule: "0 * * * *", inputs: { colour: red } }'), FILE);
  assert.ok(input.problems.includes("on.inputs: scout has no input colour. Its inputs: none."), input.problems.join("\n"));
  assert.deepEqual(input.on?.inputs, { colour: "red" });

  const clash = parseWorkflow(["---", 'on: { schedule: "0 * * * *", overseer: lead }', "start: scout", "team:", "  scout:", "    to: [done]", "  overseer:", "    to: [done]", "---", "Look for work.", ""].join("\n"), FILE);
  assert.ok(clash.problems.includes("on: has overseer, and the team has a member named overseer, so it cannot add one."), clash.problems.join("\n"));
  assert.equal(clash.on?.overseer, "lead");

  const unknown = parseWorkflow(scout('on: { schedule: "0 * * * *", when: daily }'), FILE);
  assert.ok(unknown.problems.includes("on: has the key when, which is not one of schedule, inputs, hands_off and overseer."), unknown.problems.join("\n"));
  assert.equal(unknown.on?.schedule, "0 * * * *");

  const other = parseWorkflow(["---", 'on: { schedule: "0 * * * *" }', "team:", "  scout:", "    to: [nobody]", "---", "Look for work.", ""].join("\n"), FILE);
  assert.ok(other.problems.length > 0);
  assert.equal(other.on?.schedule, "0 * * * *");
  const sous = parseWorkflow(scout('on: { schedule: "0 * * * *" }', "sous: true"), FILE);
  assert.ok(sous.problems.includes("sous: takes false or a list of sous commands."), sous.problems.join("\n"));
  assert.equal(sous.on?.schedule, "0 * * * *", "a bad sous: line is a problem elsewhere in the file");
});

test("sous check names each problem of the block", async (t) => {
  const w = world(t);
  const cases: Array<[string, string, string]> = [
    ["cron", scout('on: { schedule: "0 24 * * *" }'), "on.schedule: the hour field has 24, and hours go from 0 to 23."],
    ["fields", scout('on: { schedule: "0 * * *" }'), "on.schedule: the line has 4 fields. A cron line has five: minute, hour, day of month, month and day of week."],
    ["never", scout('on: { schedule: "0 0 30 2 *" }'), "on.schedule matches no time in the next five years."],
    ["unknown", scout('on: { schedule: "0 * * * *", when: daily }'), "on: has the key when, which is not one of schedule, inputs, hands_off and overseer."],
    ["undeclared", scout('on: { schedule: "0 * * * *", inputs: { colour: red } }'), "on.inputs: undeclared has no input colour. Its inputs: none."],
    ["missing", needsTeam('on: { schedule: "0 * * * *" }'), "on.inputs: The input team is required. Give it as --team <value>."],
    [
      "clash",
      ["---", 'on: { schedule: "0 * * * *", overseer: lead }', "team:", "  scout:", "    to: [done]", "  overseer:", "    to: [done]", "start: scout", "---", "Look for work.", ""].join("\n"),
      "on: has overseer, and the team has a member named overseer, so it cannot add one.",
    ],
    ["shape", scout("on: hourly"), "on: takes a map with a schedule key."],
  ];
  for (const [name, source, problem] of cases) {
    w.workflow(name, source);
    const checked = await w.sous("check", name);
    const said = `${name}\n${checked.stdout}${checked.stderr}`;
    assert.equal(checked.code, 1, said);
    assert.deepEqual(listed(checked), [problem], said);
  }
});

test("a scout whose required input on.inputs gives passes sous check", async (t) => {
  const w = world(t);
  w.workflow("scout", needsTeam('on: { schedule: "0 * * * *", inputs: { team: ENG } }'));
  const checked = await w.sous("check", "scout");
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /scout\.md is fine\./);
});

test("sous check binds --input flags as today, for a file with a block and for one without", async (t) => {
  const w = world(t);
  w.workflow("scout", needsTeam('on: { schedule: "0 * * * *", inputs: { team: ENG } }'));
  const given = await w.sous("check", "scout", "--team", "OPS");
  assert.equal(given.code, 0, given.stdout + given.stderr);

  const unknown = await w.sous("check", "scout", "--team", "OPS", "--colour", "red");
  assert.equal(unknown.code, 1, unknown.stdout + unknown.stderr);
  assert.deepEqual(listed(unknown), ["scout has no input colour. Its inputs: team."]);

  const left = await w.sous("check", "scout", "--colour", "red");
  assert.deepEqual(listed(left), ["scout has no input colour. Its inputs: team.", "The input team is required. Give it as --team <value>."]);

  w.workflow("plain", needsTeam());
  const plain = await w.sous("check", "plain");
  assert.equal(plain.code, 1, plain.stdout + plain.stderr);
  assert.deepEqual(listed(plain), ["The input team is required. Give it as --team <value>."]);
});

test("sous run refuses a file whose block has a problem, and names it", async (t) => {
  const w = world(t);
  w.workflow("scout", scout('on: { schedule: "0 24 * * *" }'));
  const ran = await w.sous("run", "scout");
  const said = ran.stdout + ran.stderr;
  assert.equal(ran.code, 1, said);
  assert.ok(said.includes("on.schedule: the hour field has 24, and hours go from 0 to 23."), said);
});

test("loadWorkflow passes on and frontmatter through", (t) => {
  const w = world(t);
  w.workflow("scout", scout('on: { schedule: "0 * * * *", hands_off: true }'));
  const loaded = loadWorkflow("scout", {}, w.projectDir, `${w.home}/workflows`);
  assert.deepEqual(loaded?.on, { schedule: "0 * * * *", inputs: {}, handsOff: true });
  assert.equal(loaded?.frontmatter, true);

  w.workflow("bare", "Look for work.\n");
  const bare = loadWorkflow("bare", {}, w.projectDir, `${w.home}/workflows`);
  assert.equal(bare?.frontmatter, false);
  assert.equal(bare?.on, undefined);
});
