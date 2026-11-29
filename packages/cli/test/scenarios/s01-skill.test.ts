// Scenario 1, a skill runs from the prompt. A step's prompt reaches the program as written, so a
// leading slash command runs as it does in a session opened by hand. The step's label goes in the
// session's system text. A slash step runs its command with no schema. A step that runs until done,
// the default, then asks for the status in a report turn of the same session, and a step with
// until "turn" and a schema asks for the value there. The fakes stand in for the programs: a rule
// answers the canary word only to the canary command. Codex reads no slash command from text, so
// there the canary is a skill of the project, and the step sends its $ name with the skill.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { askedSchema, fakeWorld, promptOf, wentOn, type FakeLine, type FakeRule, type FakeWorld } from "../helpers/fake-world.js";

const CANARY = "PELICAN-4417";
const REPORT = "Report on the task you were given.";
/** The setting sources that load user, project and plugin skills, as the Claude Agent SDK writes
 *  them on the program's command line. */
const SETTING_SOURCES = "--setting-sources=user,project,local";

/** The text each program gets for the prompt `/canary`. */
const SAID = { claude: "/canary", codex: "$canary" } as const;
/** The canary rule: on Claude Code a slash prompt, on Codex the skill's $ name. */
const canaryRule = (program: keyof typeof SAID): FakeRule =>
  program === "claude" ? { match: "^/canary", slash: true, answer: CANARY } : { match: "^\\$canary$", answer: CANARY };
/** The canary rule matches only the canary command. Any other prompt gets another word. */
const rulesOf = (program: keyof typeof SAID): FakeRule[] => [canaryRule(program), { match: "", answer: "OTHER-WORD" }];
/** The schema of the steps with a schema. */
const WORD_SCHEMA = { type: "object", properties: { word: { type: "string" } }, required: ["word"], additionalProperties: false };
/** The note block's line that gives a step's schema, before the schema's JSON. */
const SCHEMA_NOTE = "The result of mcp__sous__report must fit this JSON schema:";
/** The fields of the status schema a report turn of a step that runs until done carries. */
const STATUS = ["status", "result", "message"];
/** The schema's property names a turn got, or null when it got none. */
const fields = (line: FakeLine) => {
  const schema = askedSchema(line);
  return schema === null ? null : Object.keys((schema as { properties: object }).properties);
};

/** A workflow whose one step sends `/canary` on `model`, with `options` added to the call. */
const slashStep = (model: string, options = "") => `export const meta = { name: 'skill', description: 'A skill from the prompt' }
return await agent('/canary', { label: 'canary step', model: '${model}'${options} })`;

/** Commits the canary skill in the project, where Codex finds it in each run's worktree. */
function plantCanary(world: FakeWorld): void {
  world.write(".agents/skills/canary/SKILL.md", "---\nname: canary\ndescription: Says the canary word.\n---\nSay the canary word.\n");
  world.git("add", ".agents");
  world.git("commit", "-qm", "The canary skill");
}

/** The names of the skill items a turn carried. Only Codex takes a skill as an item. */
const skillNames = (line: FakeLine) => (line.skills as Array<{ name: string }> | undefined)?.map((skill) => skill.name);

/** The fakes' turns: the log lines that carry a prompt. */
const turns = (lines: FakeLine[]) => lines.filter((line) => line.prompt !== undefined);

/** Run the workflow "skill" to its end, and give the step's value that `sous run --wait --json`
 *  prints. The home holds the one run, completed. */
async function runSkill(world: FakeWorld): Promise<unknown> {
  const run = await world.sous("run", "skill", "--wait", "--json");
  assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
  const records = listRecords(world.paths);
  assert.equal(records.length, 1);
  assert.equal(readState(world.paths, records[0]!.runId)?.status, "completed");
  return (JSON.parse(run.stdout) as { result?: unknown }).result;
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`a slash prompt on the fake ${program}`, () => {
    it("reaches the program as written, with the label in the system text, and the step returns the canary", async (t) => {
      const world = fakeWorld(t, { rules: [canaryRule(program), { match: `^${REPORT}$`, answer: CANARY }, { match: "", answer: "OTHER-WORD" }] });
      plantCanary(world);
      world.workflow("skill", slashStep(model));

      const value = await runSkill(world);

      const [turn, report, ...more] = turns(world.log());
      assert.equal(more.length, 0, JSON.stringify(world.log()));
      assert.equal(turn!.program, program);
      assert.equal(turn!.prompt, SAID[program]);
      assert.deepEqual(skillNames(turn!), program === "codex" ? ["canary"] : undefined);
      assert.equal(turn!.rule, 0);
      assert.equal(fields(turn!), null);
      assert.match(turn!.system ?? "", /Task label: canary step/);
      // The step runs until done, so the report turn asks for the status in the same session and
      // program. Claude Code takes a schema once per program, so there it asks for JSON in its text.
      assert.deepEqual([promptOf(report!), fields(report!), report!.rule, wentOn(turn, report)], [REPORT, STATUS, 1, "held"]);
      assert.equal(report!.sessionId, turn!.sessionId);
      assert.equal(value, CANARY);
    });

    it("with until turn runs the one turn as written and returns the canary", async (t) => {
      const world = fakeWorld(t, { rules: rulesOf(program) });
      plantCanary(world);
      world.workflow("skill", slashStep(model, ", until: 'turn'"));

      const value = await runSkill(world);

      const [turn, ...more] = turns(world.log());
      assert.equal(more.length, 0, JSON.stringify(world.log()));
      assert.equal(turn!.program, program);
      assert.equal(turn!.prompt, SAID[program]);
      assert.equal(turn!.rule, 0);
      assert.match(turn!.system ?? "", /Task label: canary step/);
      assert.equal(value, CANARY);
    });

    for (const [until, reportFields] of [
      ["done", STATUS],
      ["turn", ["word"]],
    ] as const) {
      it(`with a schema and until ${until} runs /canary with no schema, then a report turn in the same session, and returns the schema's value`, async (t) => {
        // The work turn reads the schema in its note block, and reports a result that fits it.
        const reported = { tool: "report", args: { status: "done", result: { word: CANARY } } };
        const world = fakeWorld(t, { rules: [{ ...canaryRule(program), calls: [reported] }, { match: `^${REPORT}$`, answer: { word: CANARY } }] });
        plantCanary(world);
        world.workflow("skill", slashStep(model, `, until: '${until}', schema: ${JSON.stringify(WORD_SCHEMA)}`));

        const value = await runSkill(world);

        const lines = turns(world.log());
        assert.deepEqual(
          lines.map((line) => [line.texts ?? [promptOf(line)], fields(line)]),
          [
            [[`${SCHEMA_NOTE} ${JSON.stringify(WORD_SCHEMA)}`, SAID[program]], null],
            [[REPORT], [...reportFields]],
          ],
        );
        const [work, report] = lines;
        assert.deepEqual([work!.rule, report!.rule], [0, 1]);
        assert.equal(report!.sessionId, work!.sessionId);
        assert.equal(wentOn(work, report), "held");
        assert.deepEqual(value, { word: CANARY });
      });
    }
  });
}

describe("the skills of a step on the fake claude", () => {
  it("load as in a session opened by hand, from the setting sources for user and plugin skills", async (t) => {
    const world = fakeWorld(t, { rules: rulesOf("claude") });
    world.workflow("skill", slashStep("claude/haiku"));

    await runSkill(world);

    const [turn] = turns(world.log());
    assert.ok(turn!.argv?.includes(SETTING_SOURCES), JSON.stringify(turn!.argv));
  });
});
