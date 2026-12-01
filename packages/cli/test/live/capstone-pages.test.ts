// Live capstone 2, three pages, one style. Three members, home, about and contact, each send
// `/make-page <name>` in a room: the fixture's skill writes pages/<name>.html with a background
// color and the comment FIG-63. The room talks until home decides one color with the room's
// schema, and contact then runs `/restyle <color>`, the skill that gives every page in pages that
// background and the comment LIME-29. The workflow is the capstone's, proof/last/capstones/2.js in
// the docs folder, copied here. It runs on the project folder, a copy of the calculator fixture,
// so the skills are project skills. It runs with all three members on Claude Code, and again on
// Codex, by `sous run pages --model`.
//
// The checks are a script's, test/helpers/pages.ts: each page holds FIG-63, the decision's color
// is a six-digit hex code, and every page's body has that background. LIME-29 in each page is the
// record that the restyle reached it. The run's record of each member's first turn has the prompt
// `/make-page <name>` exactly, with the room's goal only in its note, and contact's last turn has
// the prompt `/restyle <color>`.
//
// It is off by default. It needs Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/capstone-pages.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort. The room stops
// after 4 rounds in all, so a model that never decides costs little.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { listRecords } from "@sous-run/engine";
import { capstoneProject, dropOuterSession, liveSkip } from "../helpers/capstones.js";
import { liveWorld, turnLine, turnsOf } from "../helpers/live-run.js";
import { checkPages, PAGES } from "../helpers/pages.js";
import { sentCalls } from "../helpers/sent.js";

const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;
const GOAL =
  "Agree on one background color for the three pages. Each member: tell all the background color of your own page, as a six-digit hex code. home: decide one color for every page, as a six-digit hex code in lower case.";

/** Capstone 2's workflow, as proof/last/capstones/2.js has it. */
const WORKFLOW = `export const meta = {
  name: 'pages',
  description: 'Three members each make a web page, agree in a room on one background color, and one member restyles every page',
  place: 'folder',
}

const PAGES = ['home', 'about', 'contact']
const COLOR = { type: 'object', properties: { color: { type: 'string', pattern: '^#[0-9a-f]{6}$' } }, required: ['color'] }
const GOAL =
  'Agree on one background color for the three pages. Each member: tell all the background color of your own page, as a six-digit hex code. home: decide one color for every page, as a six-digit hex code in lower case.'

const members = PAGES.map((page) => session({ label: page, effort: 'low' }))
const style = room({ name: 'style', goal: GOAL, members, decider: members[0], schema: COLOR, maxRounds: 4 })
for (const [i, member] of members.entries()) await member.send(\`/make-page \${PAGES[i]}\`, { in: style })
const talk = await style.talk()
if (!talk.decision) throw new Error(\`the room ended \${talk.ended} with no color\`)
await members[2].send(\`/restyle \${talk.decision.color}\`, { in: style })
return { color: talk.decision.color, ended: talk.ended, rounds: talk.rounds, transcript: talk.transcript }
`;

interface Result {
  color: string;
  ended: string;
  rounds: number;
  transcript: Array<{ round: number; from: string; to: string; text: string }>;
}

dropOuterSession();

for (const program of ["claude", "codex"] as const) {
  describe(`live capstone 2, three pages, one style, on ${MODELS[program]}`, { skip: liveSkip([program]) }, () => {
    test("each page holds FIG-63, the decision's color is a six-digit hex, every page's body has it after /restyle, and each first turn is /make-page <name> as typed", { timeout: 1_200_000 }, async (t) => {
      const world = liveWorld(t, `capstone-pages-${program}`);
      capstoneProject(world.project, world.paths, { name: "pages", workflow: WORKFLOW });
      t.diagnostic(`home ${world.home}, project ${world.project}`);

      const start = Date.now();
      const run = await world.sous("run", "pages", "--model", MODELS[program], "--wait", "--json");
      assert.equal(listRecords(world.paths).length, 1, "the home holds one run");
      const state = world.state();
      t.diagnostic(`run ${state.runId} ${state.status}: $${state.tokenUsage?.cost ?? "?"}, ${state.tokenUsage?.total ?? "?"} tokens, ${Date.now() - start} ms`);
      for (const label of PAGES) for (const turn of turnsOf(state, label)) t.diagnostic(turnLine(turn));
      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      assert.equal(state.status, "completed");

      const result = (JSON.parse(run.stdout) as { result: Result }).result;
      t.diagnostic(`the talk ended ${result.ended} after ${result.rounds} rounds, color ${result.color}`);
      for (const message of result.transcript) t.diagnostic(`  round ${message.round}, ${message.from} to ${message.to}: ${message.text}`);
      const texts = checkPages(world.project, result.color);
      for (const name of PAGES) t.diagnostic(`pages/${name}.html:\n${texts[name]}`);

      const calls = sentCalls(world.paths, state.runId);
      for (const name of PAGES) {
        const first = calls.find((call) => call.label === name);
        assert.equal(first?.prompt, `/make-page ${name}`, `the record of ${name}'s first turn is the command as typed`);
        assert.ok(first?.note?.includes(GOAL), `${name}'s first note holds the room's goal:\n${first?.note}`);
      }
      assert.equal(calls.filter((call) => call.label === "contact").at(-1)?.prompt, `/restyle ${result.color}`, "contact's last turn is the restyle with the decided color");
      for (const name of ["home", "about"] as const) {
        const restyles = calls.filter((call) => call.label === name && call.prompt?.startsWith("/restyle")).map((call) => call.prompt);
        assert.deepEqual(restyles, [], `${name} got no /restyle`);
      }
    });
  });
}
