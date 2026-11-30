// Capstone 2, three pages, one style, on the stand-ins. Three members, home, about and contact,
// each send `/make-page <name>` in a room, which writes pages/<name>.html with a color of its own
// and the comment FIG-63. The room talks until home decides one color with the room's schema, and
// contact then runs `/restyle <color>`. The workflow is the capstone's, proof/last/capstones/2.js
// in the docs folder, copied here. It runs on the project folder, so the pages are there.
//
// The stand-ins play the members. Each make-page turn writes its page and tells all its color.
// In round 1 home proposes about's color and keeps its decision null. In round 2 home decides it,
// so the talk runs two rounds. Only a restyle typed with that color changes the pages: its turn
// runs a script that sets the body's background in every page and keeps the rest.
//
// The check is the capstone's line of ACCEPTANCE.md, as test/helpers/pages.ts makes it: each page
// holds FIG-63, the decision's color is a six-digit hex code, and every page's body has that
// background after /restyle, whose code word LIME-29 each page holds too. The run's record of each
// member's first turn is the command as typed, with the room's goal in its note.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { CODE_WORDS } from "./helpers/calculator.js";
import { capstoneProject } from "./helpers/capstones.js";
import { fakeWorld, type FakeRule } from "./helpers/fake-world.js";
import { checkPages, PAGES, type Page } from "./helpers/pages.js";
import { says } from "./helpers/room-calls.js";
import { sentCalls } from "./helpers/sent.js";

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

/** The color each stand-in gives its own page, and the one the room decides: about's. */
const OWN: Record<Page, string> = { home: "#cc3333", about: "#3366cc", contact: "#33cc66" };
const DECIDED = OWN.about;

/** A page as the make-page skill asks for it: the code word on the line after the doctype. */
const page = (name: Page) =>
  `<!doctype html>\n<!-- ${CODE_WORDS["make-page"]} -->\n<html>\n<head><title>${name}</title><style>body { background-color: ${OWN[name]}; }</style></head>\n<body><h1>${name}</h1></body>\n</html>\n`;

/**
 * The restyle's edit, as a shell command in the project folder: in every page, the body's
 * background becomes the decided color, and the skill's comment goes after the doctype.
 */
const RESTYLE = `node -e 'const fs = require("fs"); for (const f of fs.readdirSync("pages")) { const p = "pages/" + f; fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/background-color: #[0-9a-f]{6}/g, "background-color: ${DECIDED}").replace("<!doctype html>\\n", "<!doctype html>\\n<!-- ${CODE_WORDS.restyle} -->\\n")) }'`;

/** A rule for the turns of the member `label`. */
const of = (label: Page, rule: FakeRule): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });
/** A command as each program gets it: Claude Code reads `/name`, Codex the skill's `$name`. */
const command = (text: string) => `(^|\\n)[/$]${text}$`;

const RULES: FakeRule[] = [
  ...PAGES.map((name) => of(name, { match: command(`make-page ${name}`), files: { [`pages/${name}.html`]: page(name) }, ...says([["all", `My page ${name} has ${OWN[name]}.`]], true) })),
  of("contact", { match: command(`restyle ${DECIDED}`), run: RESTYLE, ...says([], true) }),
  of("home", { match: "^Round 1\\.", ...says([["all", `Let us take ${DECIDED} for every page.`]], false, { decision: null }) }),
  of("home", { match: "^Round 2\\.", ...says([], true, { decision: { color: DECIDED } }) }),
  of("home", says([], true, { decision: null })),
  ...PAGES.map((name) => of(name, says([["all", `${DECIDED} is fine with me.`]], true))),
];

interface Result {
  color: string;
  ended: string;
  rounds: number;
}

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`capstone 2, three pages, one style, on the stand-in ${program}`, () => {
    test("each page holds FIG-63, the decision's color is a six-digit hex, and every page's body has it after /restyle", async (t) => {
      const world = fakeWorld(t, { rules: RULES });
      capstoneProject(world.projectDir, world.paths, { name: "pages", workflow: WORKFLOW });

      // The codex run takes about 20 s alone, and over 60 s on a loaded machine.
      const run = await world.sousWith({ timeoutMs: 300_000 }, "run", "pages", "--model", model, "--wait", "--json");

      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      const [record] = listRecords(world.paths);
      assert.equal(readState(world.paths, record!.runId)?.status, "completed");
      const result = (JSON.parse(run.stdout) as { result: Result }).result;
      assert.deepEqual([result.color, result.ended, result.rounds], [DECIDED, "decided", 2], "home decided about's color in round 2");
      checkPages(world.projectDir, result.color);

      // Each member's first turn is its command as typed, with the room's goal only in its note,
      // and the restyle went to contact with the decided color.
      const calls = sentCalls(world.paths, record!.runId);
      for (const name of PAGES) {
        const first = calls.find((call) => call.label === name);
        assert.equal(first?.prompt, `/make-page ${name}`, `${name}'s first turn is the command as typed`);
        assert.ok(first?.note?.includes(GOAL), `${name}'s first note holds the room's goal:\n${first?.note}`);
      }
      assert.equal(calls.filter((call) => call.label === "contact").at(-1)?.prompt, `/restyle ${result.color}`);
      for (const name of ["home", "about"] as const) {
        const restyles = calls.filter((call) => call.label === name && call.prompt?.startsWith("/restyle")).map((call) => call.prompt);
        assert.deepEqual(restyles, [], `${name} got no /restyle`);
      }
    });
  });
}
