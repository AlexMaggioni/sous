// sous doctor (design 11.2): git, Node.js, each program, the home, the server and the skill, each
// ok or the problem with what to do. Each program's check asks it whether someone is logged in, with
// `claude auth status` and `codex login status`, which call no model. When the program answers
// neither yes nor no, the check says sous cannot tell, and does not fail. A yes or a no is kept one
// minute for the whole process, and calls at the same time share it. The doctor asks each program
// afresh for its models and its login, and keeps the new answers for the catalog (decision 100).
// The server's check fails while a sous serve of an older sous runs on the home (design 13).
// The secrets check comes only when ~/.sous/secrets.env exists, and warns without failing when
// others than the person can read it (triggers design 8.4).

import type { Doctor, DoctorCheck, HarnessRow } from "@sous-run/sdk";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION, personEnv, type HomePaths } from "./home.js";
import { alive } from "./lock.js";
import { harnessOf, modelsOf } from "./programs.js";
import { EFFORTS, PROGRAM_NAMES, loginChecks, type Login, type Program } from "./settings.js";

/** The oldest Node.js sous runs on. */
const NODE_MAJOR = 22;

/** How long a program may take to say whether someone is logged in. */
const LOGIN_MS = 15_000;

/** What a program's command printed and how it ended. */
interface Ran {
  code: number | undefined;
  stdout: string;
  stderr: string;
}

/** Runs `program` with `args` to its end. A program that cannot start gives no code. */
function ran(program: string, args: string[], timeout: number): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(program, args, { encoding: "utf8", timeout, env: personEnv() }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" && !error.killed ? error.code : undefined;
      resolve({ code, stdout, stderr });
    });
  });
}

/** `text` as JSON, or undefined when it is not JSON. */
function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Whether someone is logged in to the program at `path`, as the program itself says: `claude auth
 * status` prints { loggedIn } and exits 1 when nobody is, and `codex login status` exits 1 and says
 * "Not logged in". Any other answer is "unknown".
 */
async function askLogin(program: Program, path: string): Promise<Login> {
  if (program === "claude") {
    const out = await ran(path, ["auth", "status"], LOGIN_MS);
    const said = (json(out.stdout) as { loggedIn?: unknown } | undefined)?.loggedIn;
    if (out.code === 0 && said !== false) return "yes";
    return out.code === 1 && said === false ? "no" : "unknown";
  }
  const out = await ran(path, ["login", "status"], LOGIN_MS);
  if (out.code === 0) return "yes";
  return out.code === 1 && /not logged in/i.test(`${out.stdout}\n${out.stderr}`) ? "no" : "unknown";
}

/** The answers on the logins that each check in this process shares. */
const logins = loginChecks();

/** Whether someone is logged in to `program` at `path`, from the answers this process shares, or asked `afresh`. */
const loginOf = (program: Program, path: string, afresh: boolean) => logins(program, path, () => askLogin(program, path), afresh);

/** What a program is on this machine, as the catalog's row, whether it is missing, and what it said of its login. */
export interface ProgramState {
  row: HarnessRow;
  missing: boolean;
  login?: Login;
}

/**
 * Whether a program is ready: found, a version sous supports, lists its models, and logged in. A
 * program that cannot tell whether someone is logged in is ready. `afresh` asks the program again
 * for its models and its login, as the doctor does, in place of the answers kept.
 */
export async function programState(home: HomePaths, program: Program, afresh = false): Promise<ProgramState> {
  const name = PROGRAM_NAMES[program];
  const efforts = EFFORTS[program];
  const harness = harnessOf(home, program);
  const found = harness.find();
  if ("problem" in found) return { row: { name: program, ready: false, models: [], efforts, problem: found.problem }, missing: true };
  const { version, problem } = await harness.version(found.path);
  const base = { name: program, ...(version === undefined ? {} : { version }), efforts };
  if (problem !== undefined) return { row: { ...base, ready: false, models: [], problem }, missing: false };
  let models: string[];
  try {
    models = await modelsOf(program, found.path, harness, afresh);
  } catch (error) {
    return { row: { ...base, ready: false, models: [], problem: error instanceof Error ? error.message : String(error) }, missing: false };
  }
  if (!models.length) return { row: { ...base, ready: false, models, problem: `${name} listed no models. Run ${program} once by hand and see what it says.` }, missing: false };
  const login = await loginOf(program, found.path, afresh);
  if (login === "no") return { row: { ...base, ready: false, models, problem: `Nobody is logged in to ${name}. Run ${program} and log in.` }, missing: false, login };
  return { row: { ...base, ready: true, models }, missing: false, login };
}

const failed = (name: string, text: string): DoctorCheck => ({ name, state: "failed", text });
const ok = (name: string, text = "ok"): DoctorCheck => ({ name, state: "ok", text });

/** A program's check, from its state. */
function programCheck(program: Program, state: ProgramState): DoctorCheck {
  const name = PROGRAM_NAMES[program];
  if (!state.row.ready) return failed(name, state.row.problem ?? `${name} is not ready.`);
  return ok(name, state.login === "unknown" ? `ok, but sous cannot tell whether someone is logged in to ${name}.` : "ok");
}

/** git is installed. */
async function gitCheck(): Promise<DoctorCheck> {
  const out = await ran("git", ["--version"], LOGIN_MS);
  return out.code === 0 ? ok("git") : failed("git", "git is not installed. Install git, which sous needs for worktrees.");
}

/** This Node.js is 22 or newer. */
function nodeCheck(): DoctorCheck {
  const major = Number(process.versions.node.split(".")[0]);
  return major >= NODE_MAJOR ? ok("Node.js") : failed("Node.js", `Node.js ${process.versions.node} is too old. sous needs Node.js ${NODE_MAJOR} or newer.`);
}

/** The home folder can be written. */
function homeCheck(home: HomePaths): DoctorCheck {
  const file = join(home.home, `.doctor-${process.pid}`);
  try {
    mkdirSync(home.home, { recursive: true });
    writeFileSync(file, "");
    rmSync(file, { force: true });
    return ok("Home");
  } catch (error) {
    return failed("Home", `sous cannot write in ${home.home}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * What to do about a sous serve of an older sous that still runs on the home, or undefined when
 * none runs (design 13). sous 0.2.0's serve writes <home>/serve.json with its pid and address while
 * it runs. Such a server would take the runs of this sous for its own, so the server does not
 * start while one runs, and the doctor fails its server check.
 */
export function olderServe(home: HomePaths): string | undefined {
  let data: { pid?: unknown; url?: unknown };
  try {
    data = (json(readFileSync(join(home.home, "serve.json"), "utf8")) ?? {}) as { pid?: unknown; url?: unknown };
  } catch {
    return undefined;
  }
  const pid = data.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0 || pid === process.pid || !alive(pid)) return undefined;
  const at = typeof data.url === "string" ? ` at ${data.url}` : "";
  return `The sous serve of an older sous still runs, as process ${pid}${at}, and it would take the runs of this sous for its own. Stop it with \`kill ${pid}\`. If the service of sous 0.2.0 starts it at each login, remove that service with \`npx @sous-run/cli@0.2.0 service uninstall\`.`;
}

/** The skill's name and its folder's, as sous skill install writes it (decision 106). */
const SKILL = "sous";

/** The version of the skill in a program's skills folder, from the mark sous skill install writes, or undefined. */
function skillVersion(home: HomePaths, program: Program): string | undefined {
  try {
    const mark = json(readFileSync(join(harnessOf(home, program).places().skills, SKILL, ".sous.json"), "utf8")) as { version?: unknown } | undefined;
    return typeof mark?.version === "string" ? mark.version : "";
  } catch {
    return undefined;
  }
}

/** The skill is installed and current for each program that is found. */
function skillCheck(home: HomePaths, programs: Program[]): DoctorCheck {
  const problems = programs.flatMap((program) => {
    const version = skillVersion(home, program);
    if (version === undefined) return [`The ${SKILL} skill is not installed for ${PROGRAM_NAMES[program]}.`];
    return version === VERSION ? [] : [`The ${SKILL} skill of ${PROGRAM_NAMES[program]} is from sous ${version || "an unknown version"}, and this is ${VERSION}.`];
  });
  return problems.length ? failed("Skill", `${problems.join(" ")} Run ${SKILL} skill install.`) : ok("Skill");
}

/** The person's secrets file, when it exists: ok, with a warning when its mode lets others read or write it. */
function secretsCheck(home: HomePaths): DoctorCheck[] {
  if (!existsSync(home.secrets)) return [];
  const open = (statSync(home.secrets).mode & 0o077) !== 0;
  return [ok("Secrets", open ? `ok, but others than you can read ${home.secrets}. Run chmod 600 ${home.secrets}.` : "ok")];
}

/**
 * Each check of the doctor, in the order `sous doctor` prints them. `server` is the server's check,
 * which the caller makes, and which fails while an older sous serve runs on the home. A missing
 * program is skipped when the other one passes. `more` gives the checks of the server's parts, which
 * come last and run with the others (triggers design 8.8).
 */
export async function doctor(home: HomePaths, server: DoctorCheck, more: Promise<DoctorCheck[]> = Promise.resolve([])): Promise<Doctor> {
  const names: Program[] = ["claude", "codex"];
  const [git, states, parts] = await Promise.all([gitCheck(), Promise.all(names.map((program) => programState(home, program, true))), more]);
  const passed = states.some((state) => state.row.ready);
  const shown = names.map((program, i): DoctorCheck => {
    const check = programCheck(program, states[i]!);
    return states[i]!.missing && passed ? { ...check, state: "skipped" } : check;
  });
  const found = names.filter((_, i) => !states[i]!.missing);
  const older = olderServe(home);
  const checks = [git, nodeCheck(), ...shown, homeCheck(home), older === undefined ? server : failed("Server", older), skillCheck(home, found), ...secretsCheck(home), ...parts];
  return { ok: checks.every((check) => check.state !== "failed"), checks };
}
