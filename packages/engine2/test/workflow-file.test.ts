// The workflow file: sous2 check on a bad file, and the format's rules one by one, which no story
// reaches.

import assert from "node:assert/strict";
import { test } from "node:test";
import { bindInputs, parseWorkflow } from "../src/workflow.js";
import { world } from "./helpers/world.js";

const GOOD = [
  "---",
  "name: implement-ticket",
  "inputs:",
  "  ticket: { type: string, required: true }",
  "  style: { default: short }",
  "start: implementer",
  "team:",
  "  implementer:",
  "    agent: coder",
  "    model: sonnet",
  "    effort: high",
  "    to: [reviewer]",
  "  reviewer:",
  "    fresh: true",
  "    to:",
  "      implementer: {}",
  "      done: { run: scripts/open-pr.sh }",
  "---",
  "Implement {{ticket}} in a {{ style }} change.",
  "",
].join("\n");

/** GOOD with one line replaced. */
const changed = (from: string, to: string) => {
  assert.ok(GOOD.includes(from), from);
  return GOOD.replace(from, to);
};

test("sous2 check names each problem of a bad file, and passes a good one", async (t) => {
  const w = world(t);
  w.workflow(
    "bad",
    ["---", "inputs:", "  ticket: { required: true }", "team:", "  implementer:", "    colour: blue", "    to: [reviewer, deployer]", "  reviewer:", "    to: [done]", "---", "Implement {{ticket}}.", ""].join("\n"),
  );
  const bad = await w.sous2("check", "bad");
  assert.equal(bad.code, 1, bad.stdout + bad.stderr);
  const said = bad.stdout + bad.stderr;
  assert.match(said, /deployer/, "an unknown member in a route");
  assert.match(said, /start/, "no start");
  assert.match(said, /colour/, "an unknown key");
  assert.match(said, /ticket/, "a missing required input");

  w.workflow("good", GOOD);
  const good = await w.sous2("check", "good", "--ticket", "IE-323");
  assert.equal(good.code, 0, good.stdout + good.stderr);
  const missing = await w.sous2("check", "good");
  assert.equal(missing.code, 1);
  assert.match(missing.stdout + missing.stderr, /ticket/);
});

test("a good file gives its team, routes, inputs and brief", () => {
  const { workflow, problems } = parseWorkflow(GOOD, "implement-ticket.md");
  assert.deepEqual(problems, []);
  assert.equal(workflow!.name, "implement-ticket");
  assert.equal(workflow!.place, "worktree");
  assert.equal(workflow!.team.start, "implementer");
  const { implementer, reviewer } = workflow!.team.members;
  assert.deepEqual(implementer, { agent: "coder", model: "sonnet", effort: "high", fresh: false, to: { reviewer: {} }, next: "reviewer" });
  assert.deepEqual(reviewer, { fresh: true, to: { implementer: {}, done: { run: "scripts/open-pr.sh" } } });

  const bound = bindInputs(workflow!, { ticket: "IE-323" });
  assert.deepEqual(bound.problems, []);
  assert.deepEqual(bound.inputs, { ticket: "IE-323", style: "short" });
  assert.equal(bound.brief, "Implement IE-323 in a short change.");
});

test("place: folder is kept, and the name defaults to the file's", () => {
  const { workflow, problems } = parseWorkflow(changed("name: implement-ticket\n", "place: folder\n"), "/x/.sous/workflows/tickets.md");
  assert.deepEqual(problems, []);
  assert.equal(workflow!.place, "folder");
  assert.equal(workflow!.name, "tickets");
});

for (const [what, text, expected] of [
  ["a file with no frontmatter", "Just a brief.\n", /frontmatter/],
  ["frontmatter that is not YAML", "---\nteam: [a\n---\nBrief.\n", /YAML/],
  ["an unknown key at the top", changed("start: implementer", "start: implementer\nloops: 3"), /loops/],
  ["an unknown key on a member", changed("    effort: high", "    effort: high\n    colour: blue"), /colour/],
  ["an unknown route option", changed("      implementer: {}", "      implementer: { approval: maybe }"), /approval/],
  ["an unknown member in a route", changed("    to: [reviewer]", "    to: [reviewer, deployer]"), /deployer/],
  ["no start", changed("start: implementer\n", ""), /start/],
  ["a start that is not a member", changed("start: implementer", "start: writer"), /writer/],
  ["a member with no routes", changed("    to: [reviewer]\n", ""), /implementer.*route|route.*implementer/],
  ["no route to done", changed("      done: { run: scripts/open-pr.sh }\n", ""), /done/],
  ["fresh that is not true or false", changed("    fresh: true", "    fresh: yes please"), /fresh/],
  ["to that is neither a list nor a map", changed("    to: [reviewer]", "    to: reviewer"), /`to` of implementer must be a list of names or a map from a name to route options/],
  ["a brief that names an input it does not declare", changed("Implement {{ticket}}", "Implement {{ticket}} for {{owner}}"), /owner/],
  ["a brief that names constructor, which it does not declare", changed("Implement {{ticket}}", "Implement {{ticket}} for {{constructor}}"), /\{\{constructor\}\}, which is not a declared input/],
  ["a member named done", changed("  reviewer:\n", "  done:\n"), /reserved/],
  ["an unknown place", changed("name: implement-ticket", "place: cloud"), /place/],
] as const) {
  test(`check names ${what}`, () => {
    const { problems } = parseWorkflow(text, "w.md");
    assert.ok(problems.length > 0, `no problem found in:\n${text}`);
    assert.match(problems.join("\n"), expected);
  });
}

test("binding inputs names a missing required input and an unknown one", () => {
  const { workflow } = parseWorkflow(GOOD, "w.md");
  const missing = bindInputs(workflow!, {});
  assert.match(missing.problems.join("\n"), /ticket/);
  const unknown = bindInputs(workflow!, { ticket: "IE-1", colour: "blue" });
  assert.match(unknown.problems.join("\n"), /colour/);
  const inherited = bindInputs({ name: "w", inputs: {}, brief: "Do {{constructor}}." }, { constructor: "x" });
  assert.match(inherited.problems.join("\n"), /has no input constructor/);
  assert.equal(inherited.brief, "Do {{constructor}}.", "a name every object inherits is no input");
});
