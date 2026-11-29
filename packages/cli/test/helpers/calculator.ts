// The calculator fixture of the engine protocol's scenarios and capstones: a small repository in
// test/fixtures/calculator with five functions in calc.js, each with one planted bug that a
// one-line change fixes, and one test per function in calc-test.js that its bug makes fail.
// `npm test` runs them with `node --test`, with no install. The repository also holds four project
// skills, each for Claude Code in .claude/skills and for Codex in .agents/skills, and each runs
// only when typed as a command. The code word of each skill appears nowhere else in the fixture.
//
// The test file is calc-test.js, not calc.test.js, so the architecture test does not take it for
// a test of the cli package.

import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The fixture's folder in the cli package. Tests copy it with copyCalculator, never change it. */
export const CALCULATOR = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/calculator");

/** The file that holds the five functions. */
export const CALC_FILE = "calc.js";

/** The five functions, in the order calc.js has them. */
export const FUNCTIONS = ["add", "subtract", "multiply", "divide", "power"] as const;
export type CalcFunction = (typeof FUNCTIONS)[number];

/** Each function's planted bug: the one line of calc.js that holds it, and the line that fixes it. */
export const FIXES: Record<CalcFunction, { bug: string; fix: string }> = {
  add: { bug: "  return a - b;", fix: "  return a + b;" },
  subtract: { bug: "  return b - a;", fix: "  return a - b;" },
  multiply: { bug: "  return a * a;", fix: "  return a * b;" },
  divide: { bug: "  return Math.floor(a / b);", fix: "  return a / b;" },
  power: { bug: "  return a * b;", fix: "  return a ** b;" },
};

/** The fixture's skills, each with the code word only it holds. */
export const CODE_WORDS = {
  canary: "PLUM-47",
  canary2: "KIWI-82",
  "make-page": "FIG-63",
  restyle: "LIME-29",
} as const;
export type FixtureSkill = keyof typeof CODE_WORDS;

/** Where each program finds a skill of the fixture, by the path from the repository's folder. */
export const SKILL_FILES = (name: FixtureSkill) => ({
  claude: `.claude/skills/${name}/SKILL.md`,
  codex: `.agents/skills/${name}/SKILL.md`,
});

/** Run git in `cwd` with a fixed author, so a commit needs no setting of the person's own. */
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * A fresh copy of the fixture in a new folder under the temporary folder, made a git repository on
 * the branch main with the whole fixture in one commit. `.sous/` is in the repository's exclude
 * file, so a workflow a test writes there leaves the work tree clean. It returns the folder's real
 * path. The folder is left in place, so a failed live run can be read afterwards.
 */
export function copyCalculator(name = "calculator"): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `sous-${name}-`)));
  cpSync(CALCULATOR, dir, { recursive: true });
  git(dir, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(dir, ".git", "info", "exclude"), ".sous/\n");
  git(dir, "add", "--all");
  git(dir, "commit", "--quiet", "-m", "The calculator");
  return dir;
}

/**
 * Copies the fixture into `dir`, a git repository already, and commits it, so the fixture's skills
 * are project skills there and in each worktree a run makes from it.
 */
export function addCalculator(dir: string): void {
  cpSync(CALCULATOR, dir, { recursive: true });
  git(dir, "add", "--all");
  git(dir, "commit", "--quiet", "-m", "The calculator");
}

/**
 * Puts one function's one-line fix in place in a copy, as an agent's edit would. The line is the
 * bug's line inside that function, since a bug's line can be another function's fixed line: add
 * returns a - b until it is fixed, and subtract once it is.
 */
export function applyFix(dir: string, name: CalcFunction): void {
  const file = join(dir, CALC_FILE);
  const lines = readFileSync(file, "utf8").split("\n");
  const start = lines.findIndex((line) => line.startsWith(`export function ${name}(`));
  const end = lines.indexOf("}", start);
  const at = start < 0 ? -1 : lines.slice(start, end).indexOf(FIXES[name].bug);
  if (at < 0) throw new Error(`${name} in ${CALC_FILE} does not hold the line ${JSON.stringify(FIXES[name].bug)}`);
  lines[start + at] = FIXES[name].fix;
  writeFileSync(file, lines.join("\n"));
}
