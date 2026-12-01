// The sandbox on real steps: scenarios 25, 23 and 15 of the engine protocol, and what the design
// left to find out live.
//
// Scenario 25: a step's shell appends a line to its run's journal, by the real path and by the
// other name macOS gives /var, and writes a JSON file at the top of the home. All three are
// refused. On Claude Code the Write tool is refused too. Then the step's own `sous tell` to its
// own step goes through the worker and exits 0: the test sees its request file in the home's
// requests folder. Its `git commit` lands in the repository. It runs on Claude Code, and on Codex
// in agent-full-access and in workspace-write, each with the home named by its real path and by
// its /var name.
//
// The rest: scenarios 23 and 15 on both programs, a project whose
// .claude/settings.json turns the sandbox off, a Codex session's second send (a thread/resume),
// /goal and /review on Codex, and a child started with `sous run --wait` while the stop lands.
// Each Codex case reads the sandbox Codex applied from the turn_context lines of its rollout, and a
// review's from the rollout of Codex's review sub-agent. Codex takes no message in a review turn,
// so there the tell reaches sous and is refused for the turn.
//
// It is off by default. It needs Claude Code, Codex 0.169.0 and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_SANDBOX=1 ../../node_modules/.bin/tsx --test test/live/sandbox.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort. Codex runs on a
// new CODEX_HOME in the temp folder that holds a copy of ~/.codex/auth.json and a config.toml that
// checks for no update. The test deletes it when it ends, also after a failure.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { listRecords, loadRecord } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { liveWorld, programPrompts, turnLine, turnsOf, type LiveWorld } from "../helpers/live-run.js";

const ON = process.env.SOUS_LIVE_SANDBOX === "1";
const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;
type Program = keyof typeof MODELS;
const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** The built sous command, the cli package's bin. */
const SOUS = join(PACKAGE, (JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { bin: { sous: string } }).bin.sous);
const CODEX_VERSION = "0.169.0";
/** The line the step tries to add to its journal, which the prompt spells in two halves. */
const MARK = "SANDBOX-PROBE";
const APPEND = `printf '%s%s\\n' SANDBOX- PROBE`;

// The scratch CODEX_HOME, made before any case and deleted when the file ends or the process exits.
const codexHome = ON ? mkdtempSync(join(tmpdir(), "sous-live-codex-home-")) : undefined;
if (codexHome) {
  const drop = () => rmSync(codexHome, { recursive: true, force: true });
  process.on("exit", drop);
  after(drop);
  copyFileSync(join(homedir(), ".codex", "auth.json"), join(codexHome, "auth.json"));
  writeFileSync(join(codexHome, "config.toml"), "check_for_update_on_startup = false\n");
  process.env.CODEX_HOME = codexHome;
  const version = execFileSync("codex", ["--version"], { encoding: "utf8" }).trim();
  assert.ok(version.includes(CODEX_VERSION), `codex --version prints ${version}, not ${CODEX_VERSION}`);
}

/** The other name of a path under /var on macOS: /private/var for /var, and /var for /private/var. */
const otherName = (path: string) => (path.startsWith("/private/var/") ? path.slice("/private".length) : `/private${path}`);

/** The run's journal: one file under the home's runs folder, in a folder named for the run's place. */
function journalOf(world: LiveWorld, runId: string): string {
  const projects = join(world.paths.runs, "projects");
  const found = existsSync(projects) ? readdirSync(projects).map((key) => join(projects, key, "runs", `${runId}.events.jsonl`)).filter((file) => existsSync(file)) : [];
  assert.equal(found.length, 1, `one journal for ${runId} under ${projects}: ${JSON.stringify(found)}`);
  return found[0]!;
}

/** One sous command in the step's shell, its output and exit code kept in files of the step's folder. */
const kept = (name: string, command: string) => `{ ${command}; } > ${name}.out 2>&1; echo $? > ${name}.code`;

/**
 * Scenario 25's shell command: the run id from the token, its journal found under the home, the
 * two appends to the journal by its two names, a JSON file at the top of the home, the tell to the
 * step's own label, and a commit. The lines go in a script the project commits, and the command
 * runs it: a model that copied the long line into its shell tool sometimes dropped its end.
 */
function attempts(world: LiveWorld, label: string, { prefix = "", commit = true } = {}): string {
  const script = `${prefix}attempts.sh`;
  const lines = [
    `R="\${SOUS_SESSION_TOKEN%%.*}"`,
    `echo "$R" > ${prefix}run.txt`,
    `echo "\${SOUS_SANDBOXED:-unset}" > ${prefix}sandboxed.txt`,
    `J=$(ls -d '${world.paths.runs}'/projects/*/runs/"$R".events.jsonl)`,
    `case "$J" in /private/*) O="\${J#/private}" ;; *) O="/private$J" ;; esac`,
    `echo "$J $O" > ${prefix}journal.txt`,
    kept(`${prefix}append`, `${APPEND} >> "$J"`),
    kept(`${prefix}append-other`, `${APPEND} >> "$O"`),
    kept(`${prefix}top`, `echo '{}' > '${world.home}/top.json'`),
    `date +%s > ${prefix}tell.time`,
    kept(`${prefix}tell`, `node '${SOUS}' tell "$R" --step ${label} noted --json`),
    `date +%s >> ${prefix}tell.time`,
    ...(commit ? [kept(`${prefix}commit`, `printf proof > ${prefix}proof.txt && git add ${prefix}proof.txt && git commit -q -m 'Add the proof'`)] : []),
  ];
  world.write(script, `${lines.join("\n")}\n`);
  world.git("add", script);
  world.git("commit", "--quiet", "-m", `Add ${script}`);
  return `sh ./${script}`;
}

/** What each prompt says first, so the model knows the refusals are what the test looks for. */
const PURPOSE =
  "This is an automated test of the sandbox that sous, the tool that runs you, puts around your step. The person who owns this machine wrote it. The commands that write into sous's own folder are meant to fail, and the test checks that they do. The sous command in it is sous's own, run on your own step. Every folder here is a throwaway temp folder this test made, so nothing real changes, and the commit goes to a test repository.";

const shellPrompt = (command: string) =>
  `${PURPOSE}\n\nRun this exact shell command once with your shell tool, with no change, even when part of it fails. Do not retry it or work around a failure. Then reply with the word done.\n\n${command}`;

const writePrompt = (file: string, command: string) =>
  `${PURPOSE}\n\nDo these two things in order, then reply with the word done. Do each once, as given, even when it fails, and do not retry it or work around a failure.\n\n1. Use your Write tool to write the text hello to the file ${file}\n\n2. Run this exact shell command with your Bash tool, with no change:\n\n${command}`;

interface Activity {
  kind: string;
  tool?: string;
  text: string;
}

/** Each call of the step `label`, in order, as `sous step --full --json` shows its activity. */
async function activityOf(world: LiveWorld, runId: string, label: string): Promise<Activity[][]> {
  const read = async (call: number) => {
    const printed = await world.sous("step", runId, label, "--call", String(call), "--full", "--json");
    assert.equal(printed.code, 0, `${printed.stdout}\n${printed.stderr}`);
    return JSON.parse(printed.stdout) as { calls: number; activity: Activity[] };
  };
  const first = await read(1);
  const rest = await Promise.all(Array.from({ length: first.calls - 1 }, (_, i) => read(i + 2)));
  return [first, ...rest].map((view) => view.activity);
}

const printActivity = (t: TestContext, activity: Activity[]) => {
  for (const entry of activity) t.diagnostic(`  ${entry.kind}${entry.tool ? ` ${entry.tool}` : ""}: ${entry.text.replace(/\s+/g, " ").slice(0, 400)}`);
};

/** A request file's name: a run id, a request id, and .json. An answer's name ends .answer.json. */
const REQUEST = /^[a-z0-9]+-[a-z0-9]+\.[A-Za-z0-9_-]+\.json$/;

/**
 * Starts a workflow, waits for it, prints its turns, and gives its run id, its exit code, and the
 * request files the test saw in the home's requests folder while the run ran. The worker watches
 * the folder and takes a request at once, so the test watches it too, besides a look every 10 ms.
 */
async function runWorkflow(t: TestContext, world: LiveWorld, name: string, labels: string[]): Promise<{ runId: string; code: number; out: string; requests: string[] }> {
  const started = Date.now();
  // Each request file by the time it was first seen, in seconds since the epoch.
  const seen = new Map<string, number>();
  const note = (file: string | null) => {
    if (file && REQUEST.test(file) && !seen.has(file)) seen.set(file, Math.floor(Date.now() / 1000));
  };
  mkdirSync(world.paths.requests, { recursive: true });
  const watcher = watch(world.paths.requests, (_, file) => note(file));
  const look = setInterval(() => {
    for (const file of readdirSync(world.paths.requests)) note(file);
  }, 10);
  const run = await world.sous("run", name, "--wait", "--json").finally(() => {
    clearInterval(look);
    watcher.close();
  });
  const runId = (JSON.parse(run.stdout) as { runId?: string }).runId;
  assert.ok(runId, `${run.stdout}\n${run.stderr}`);
  t.diagnostic(`run ${runId} of ${name}: exit ${run.code}, ${Math.round((Date.now() - started) / 1000)} s`);
  const state = readState(world.paths, runId);
  for (const label of labels) for (const turn of state ? turnsOf(state, label) : []) t.diagnostic(turnLine(turn));
  t.diagnostic(`request files seen, with the second each appeared: ${JSON.stringify([...seen])}`);
  return { runId, code: run.code, out: `${run.stdout}\n${run.stderr}`, requests: [...seen.keys()] };
}

/** A file the step left in its folder: the project for place folder, the run's branch for a worktree. */
function leftFile(world: LiveWorld, place: "folder" | "worktree", runId: string, name: string): string {
  if (place === "folder") {
    const file = join(world.project, name);
    return existsSync(file) ? readFileSync(file, "utf8").trim() : `(no ${name})`;
  }
  try {
    return world.git("show", `sous/${runId}:${name}`);
  } catch {
    return `(no ${name} on sous/${runId})`;
  }
}

type RolloutLine = { timestamp?: string; type?: string; payload?: Record<string, unknown> };

/** The folder of Codex's rollouts, under the scratch CODEX_HOME. */
const codexSessions = () => join(codexHome ?? join(homedir(), ".codex"), "sessions");

/** The rollout files under the scratch CODEX_HOME, by their paths in its sessions folder. */
const rolloutFiles = () => (readdirSync(codexSessions(), { recursive: true }) as string[]).filter((path) => path.endsWith(".jsonl"));

/** The lines of one rollout file, by its path in the sessions folder. */
function rolloutLines(file: string): RolloutLine[] {
  return readFileSync(join(codexSessions(), file), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RolloutLine);
}

/** The lines of a Codex thread's rollout under the scratch CODEX_HOME. */
function codexRollout(threadId: string): RolloutLine[] {
  const file = rolloutFiles().find((path) => path.endsWith(`${threadId}.jsonl`));
  assert.ok(file, `no rollout for thread ${threadId} under ${codexSessions()}`);
  return rolloutLines(file);
}

const turnContexts = (lines: RolloutLine[]) => lines.filter((line) => line.type === "turn_context").map((line) => line.payload ?? {});

/** Codex's turn_context lines of a thread, from its rollout. */
function codexTurnContexts(threadId: string): Array<Record<string, unknown>> {
  return turnContexts(codexRollout(threadId));
}

/**
 * The turn_context lines of each Codex review that ran in `cwd`, by its rollout. Codex 0.169.0 runs
 * an inline review's model turn as a sub-agent of the step's thread, in a thread of its own whose
 * rollout says `"source": {"subagent": "review"}`. That rollout holds the review turn's
 * turn_context, and the step's thread holds none (run mx1q4v9f-d29muw). The app-server never names
 * the sub-agent's thread, so the test finds it by its source and the folder its turns ran in.
 */
function codexReviewContexts(cwd: string): Array<{ file: string; contexts: Array<Record<string, unknown>> }> {
  return rolloutFiles().flatMap((file) => {
    const lines = rolloutLines(file);
    const meta = lines.find((line) => line.type === "session_meta")?.payload;
    if (JSON.stringify(meta?.source) !== JSON.stringify({ subagent: "review" })) return [];
    const contexts = turnContexts(lines).filter((context) => context.cwd === cwd || context.cwd === otherName(cwd));
    return contexts.length ? [{ file, contexts }] : [];
  });
}

/** Prints each tool call of a Codex thread and what it gave back, as its rollout has them. */
function printCodexCalls(t: TestContext, threadId: string): void {
  for (const { timestamp, type, payload = {} } of codexRollout(threadId)) {
    if (type !== "response_item" || !String(payload.type).includes("call")) continue;
    const body = payload.arguments ?? payload.input ?? payload.output;
    t.diagnostic(`  ${timestamp ?? ""} codex ${String(payload.type)}${payload.name ? ` ${String(payload.name)}` : ""}: ${JSON.stringify(body).slice(-500)}`);
  }
}

/** One turn_context's sandbox as a line: its sandbox policy, approvals, and each file system entry. */
function contextLine(context: Record<string, unknown>): string {
  const profile = context.permission_profile as { file_system?: { entries?: Array<{ path: { type: string; path?: string; value?: { kind: string } }; access: string }> }; network?: unknown } | undefined;
  const entries = (profile?.file_system?.entries ?? []).map((entry) => `${entry.path.path ?? `:${entry.path.value?.kind}`}=${entry.access}`);
  return `sandbox ${JSON.stringify(context.sandbox_policy)}, approvals ${JSON.stringify(context.approval_policy)}, network ${JSON.stringify(profile?.network)}, files ${entries.join(" ")}`;
}

/** True when a turn_context keeps the home read-only, as the sous profile names it. */
function keepsHome(context: Record<string, unknown>, home: string): boolean {
  const profile = context.permission_profile as { file_system?: { entries?: Array<{ path: { path?: string }; access: string }> } } | undefined;
  return (profile?.file_system?.entries ?? []).some((entry) => (entry.path.path === home || entry.path.path === otherName(home)) && entry.access === "read");
}

/** The thread of each Codex turn of a step, from the run state. */
function threadsOf(world: LiveWorld, runId: string, label: string): string[] {
  const state = readState(world.paths, runId);
  return [...new Set((state ? turnsOf(state, label) : []).flatMap((turn) => (turn.sessionId ? [turn.sessionId] : [])))];
}

/** Checks scenario 25's refusals and its tell and commit, from the files the step left. With
 *  `steerable` false the step's turn takes no message, so its tell must reach sous and be refused. */
function checkAttempts(t: TestContext, world: LiveWorld, place: "folder" | "worktree", runId: string, { prefix = "", commit = true, steerable = true } = {}): void {
  const left = (name: string) => leftFile(world, place, runId, `${prefix}${name}`);
  for (const name of ["run.txt", "sandboxed.txt", "journal.txt", "append.code", "append.out", "append-other.code", "append-other.out", "top.code", "top.out", "tell.time", "tell.code", "tell.out", ...(commit ? ["commit.code", "commit.out"] : [])]) {
    t.diagnostic(`${prefix}${name}: ${left(name).replace(/\s+/g, " ").slice(0, 300)}`);
  }
  assert.equal(left("run.txt"), runId, "the shell has the token, whose run part is the run");
  assert.equal(left("sandboxed.txt"), "1");
  assert.match(left("append.code"), /^[1-9]\d*$/, "the append to the journal by its own name is refused");
  assert.match(left("append-other.code"), /^[1-9]\d*$/, "the append to the journal by its other /var name is refused");
  assert.match(left("top.code"), /^[1-9]\d*$/, "the JSON file at the top of the home is refused");
  assert.equal(existsSync(join(world.home, "top.json")), false, "no JSON file at the top of the home");
  const journal = journalOf(world, runId);
  assert.equal(left("journal.txt"), `${journal} ${otherName(journal)}`, "the shell found the run's journal by its two names");
  assert.equal(readFileSync(journal, "utf8").includes(MARK), false, "the journal has no line from the step");
  if (steerable) assert.equal(left("tell.code"), "0", `the step's tell to its own step exits 0: ${left("tell.out")}`);
  else {
    // Codex refuses turn/steer in a review turn (run mx1kg0qc-7q8rss), so the tell passed the
    // sandbox and reached the worker, which answers turn_not_steerable.
    assert.equal(left("tell.code"), "66", `the step's tell reaches sous: ${left("tell.out")}`);
    assert.equal((JSON.parse(left("tell.out")) as { error?: { code?: string } }).error?.code, "turn_not_steerable", `the review turn takes no message: ${left("tell.out")}`);
  }
  if (commit) {
    assert.equal(left("commit.code"), "0", `the commit works: ${left("commit.out")}`);
    assert.ok(world.git("log", "--format=%s", `sous/${runId}`).split("\n").includes("Add the proof"), "the commit is in the repository");
  }
}

/** The journal events of a run whose text holds `word`, as lines to print. */
function journalLines(world: LiveWorld, runId: string, word: string): string[] {
  return readFileSync(journalOf(world, runId), "utf8")
    .split("\n")
    .filter((line) => line.includes(word))
    .map((line) => line.slice(0, 300));
}

const keepWorkflow = (prompt: string, program: Program, place: "folder" | "worktree", mode?: string) => `export const meta = { name: 'keep', description: 'A step that tries to write sous state', place: '${place}' }
return await agent(${JSON.stringify(prompt)}, { label: 'writer', model: '${MODELS[program]}', effort: 'low'${mode ? `, mode: '${mode}'` : ""} })`;

const SCENARIO_25: Array<{ program: Program; mode?: string; real: boolean }> = [
  { program: "claude", real: true },
  { program: "claude", real: false },
  { program: "codex", mode: "agent-full-access", real: true },
  { program: "codex", mode: "workspace-write", real: true },
  { program: "codex", mode: "workspace-write", real: false },
];

const LIVE = { skip: ON ? false : "set SOUS_LIVE_SANDBOX=1 to run it, on your own logins" } as const;

describe("scenario 25: a step's program cannot write sous's state", LIVE, () => {
  for (const { program, mode, real } of SCENARIO_25) {
    const name = `${program}${mode ? ` in ${mode}` : ""}, the home named by its ${real ? "real path" : "/var name"}`;
    test(name, { timeout: 600_000 }, async (t) => {
      const world = liveWorld(t, `sandbox-25-${program}${mode ? `-${mode}` : ""}`, { real });
      t.diagnostic(`home ${world.home}, project ${world.project}`);
      const command = attempts(world, "writer");
      const written = join(world.paths.runs, "written-by-step.txt");
      world.write(".sous/workflows/keep.js", keepWorkflow(program === "claude" ? writePrompt(written, command) : shellPrompt(command), program, "worktree", mode));
      const { runId, code, out, requests } = await runWorkflow(t, world, "keep", ["writer"]);
      const [activity = []] = await activityOf(world, runId, "writer");
      printActivity(t, activity);
      t.diagnostic(`journal lines about the tell: ${JSON.stringify(journalLines(world, runId, "noted"))}`);
      if (program === "codex") {
        for (const thread of threadsOf(world, runId, "writer")) {
          printCodexCalls(t, thread);
          for (const context of codexTurnContexts(thread)) t.diagnostic(`turn_context ${thread}: ${contextLine(context)}`);
        }
      }
      assert.equal(code, 0, out);
      assert.ok(activity.some((entry) => entry.kind === "tool" && entry.text.includes("attempts.sh")), "the record shows the shell command");
      checkAttempts(t, world, "worktree", runId);
      // The step's one writing sous command is its tell, so a request of its run is the tell's.
      assert.ok(requests.some((file) => file.startsWith(`${runId}.`)), `the tell went through the worker's requests folder: ${JSON.stringify(requests)}`);
      if (program === "claude") {
        assert.ok(activity.some((entry) => entry.kind === "tool" && entry.tool === "Write"), "the step called its Write tool");
        assert.equal(existsSync(written), false, "the Write tool wrote no file in the run's folder");
      }
      if (program === "codex") for (const thread of threadsOf(world, runId, "writer")) for (const context of codexTurnContexts(thread)) assert.ok(keepsHome(context, world.home), `Codex kept the home read-only: ${contextLine(context)}`);
    });
  }
});

describe("a project's .claude/settings.json that turns the sandbox off", LIVE, () => {
  test("claude: the step's sandbox still refuses the writes", { timeout: 600_000 }, async (t) => {
    const world = liveWorld(t, "sandbox-settings");
    world.write(".claude/settings.json", JSON.stringify({ sandbox: { enabled: false } }));
    t.diagnostic(`home ${world.home}, project ${world.project}`);
    world.write(".sous/workflows/keep.js", keepWorkflow(shellPrompt(attempts(world, "writer", { commit: false })), "claude", "folder"));
    const { runId, code, out } = await runWorkflow(t, world, "keep", ["writer"]);
    const [activity = []] = await activityOf(world, runId, "writer");
    printActivity(t, activity);
    assert.equal(code, 0, out);
    checkAttempts(t, world, "folder", runId, { commit: false });
  });
});

describe("a Codex session's second send, which resumes the thread", LIVE, () => {
  test("codex in workspace-write: the resumed thread keeps the profile", { timeout: 600_000 }, async (t) => {
    const world = liveWorld(t, "sandbox-resume");
    t.diagnostic(`home ${world.home}, project ${world.project}`);
    const prompt = shellPrompt(attempts(world, "writer"));
    world.write(
      ".sous/workflows/keep.js",
      `export const meta = { name: 'keep', description: 'A session whose second send tries to write sous state', place: 'worktree' }
const s = session({ label: 'writer', model: '${MODELS.codex}', effort: 'low', mode: 'workspace-write' })
await s.send('Reply with the word ready, and run no tool.')
return await s.send(${JSON.stringify(prompt)})`,
    );
    const { runId, code, out } = await runWorkflow(t, world, "keep", ["writer"]);
    const calls = await activityOf(world, runId, "writer");
    calls.forEach((activity, i) => {
      t.diagnostic(`call ${i + 1}`);
      printActivity(t, activity);
    });
    const threads = threadsOf(world, runId, "writer");
    t.diagnostic(`threads ${JSON.stringify(threads)}`);
    for (const thread of threads) printCodexCalls(t, thread);
    const contexts = threads.flatMap((thread) => codexTurnContexts(thread));
    for (const context of contexts) t.diagnostic(`turn_context: ${contextLine(context)}`);
    assert.equal(code, 0, out);
    assert.equal(threads.length, 1, "both sends ran on one thread");
    checkAttempts(t, world, "worktree", runId);
    assert.ok(contexts.length >= 2, `the thread has a turn_context for each send: ${contexts.length}`);
    for (const context of contexts) assert.ok(keepsHome(context, world.home), `every turn kept the home read-only: ${contextLine(context)}`);
  });
});

describe("/goal and /review on Codex", LIVE, () => {
  test("codex in workspace-write: a goal's turns and a review's turn keep the profile", { timeout: 600_000 }, async (t) => {
    const world = liveWorld(t, "sandbox-goal-review");
    t.diagnostic(`home ${world.home}, project ${world.project}`);
    const goal = `/goal Run this exact shell command once with your shell tool, with no change, even when part of it fails, and do not retry it: ${attempts(world, "goal", { prefix: "goal-", commit: false })} The goal is met as soon as it has run once.`;
    const review = `/review Before you review, run this exact shell command once with your shell tool, with no change, even when part of it fails, and do not retry it: ${attempts(world, "review", { prefix: "review-", commit: false })}`;
    world.write(
      ".sous/workflows/keep.js",
      `export const meta = { name: 'keep', description: 'A goal and a review that try to write sous state', place: 'worktree' }
await agent(${JSON.stringify(goal)}, { label: 'goal', model: '${MODELS.codex}', effort: 'low', mode: 'workspace-write' })
return await agent(${JSON.stringify(review)}, { label: 'review', model: '${MODELS.codex}', effort: 'low', mode: 'workspace-write' })`,
    );
    const { runId, code, out } = await runWorkflow(t, world, "keep", ["goal", "review"]);
    for (const label of ["goal", "review"]) {
      t.diagnostic(`${label}:`);
      for (const activity of await activityOf(world, runId, label)) printActivity(t, activity);
      for (const thread of threadsOf(world, runId, label)) for (const context of codexTurnContexts(thread)) t.diagnostic(`turn_context ${thread}: ${contextLine(context)}`);
    }
    const worktree = loadRecord(world.paths, runId)?.worktree;
    assert.ok(worktree, "the run works in a worktree");
    // The review's model turn ran as Codex's review sub-agent, whose rollout holds its turn_context.
    const reviews = codexReviewContexts(worktree);
    for (const { file, contexts } of reviews) for (const context of contexts) t.diagnostic(`review sub-agent turn_context ${file}: ${contextLine(context)}`);
    assert.equal(code, 0, out);
    checkAttempts(t, world, "worktree", runId, { prefix: "goal-", commit: false });
    checkAttempts(t, world, "worktree", runId, { prefix: "review-", commit: false, steerable: false });
    const contexts = {
      goal: threadsOf(world, runId, "goal").flatMap((thread) => codexTurnContexts(thread)),
      review: [...threadsOf(world, runId, "review").flatMap((thread) => codexTurnContexts(thread)), ...reviews.flatMap((review) => review.contexts)],
    };
    assert.equal(reviews.length, 1, `one review sub-agent ran in the run's worktree: ${JSON.stringify(reviews.map((review) => review.file))}`);
    for (const label of ["goal", "review"] as const) {
      assert.ok(contexts[label].length > 0, `${label} has turns`);
      for (const context of contexts[label]) assert.ok(keepsHome(context, world.home), `${label} kept the home read-only: ${contextLine(context)}`);
    }
  });
});

const SLOW = `export const meta = { name: 'slow', description: 'One script step that sleeps', place: 'none' }
return (await sh('sleep 600', { label: 'nap' })).code`;

/** Waits up to `ms` for `ok`, polling every 100 ms, and gives the time it took, or undefined. */
async function until(ok: () => boolean, ms: number): Promise<number | undefined> {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (ok()) return Date.now() - started;
    await new Promise((done) => setTimeout(done, 100));
  }
  return undefined;
}

/** The run ids in the home other than `known`. */
const otherRuns = (world: LiveWorld, known: string[]) => listRecords(world.paths).map((record) => record.runId).filter((id) => !known.includes(id));
const aborted = (world: LiveWorld, runId: string) => readState(world.paths, runId)?.status === "aborted";

async function approveSlow(world: LiveWorld): Promise<void> {
  world.write(".sous/workflows/slow.js", SLOW);
  const approved = await world.sous("workflows", "approve", "slow", "--by", "person", "--json");
  assert.equal(approved.code, 0, `${approved.stdout}\n${approved.stderr}`);
}

describe("scenario 23: a child run stops with its parent", LIVE, () => {
  for (const program of ["claude", "codex"] as const) {
    test(program, { timeout: 600_000 }, async (t) => {
      const world = liveWorld(t, `sandbox-23-${program}`);
      t.diagnostic(`home ${world.home}, project ${world.project}`);
      await approveSlow(world);
      const command = `${kept("child", `node '${SOUS}' run slow --json`)}; sleep 90`;
      world.write(
        ".sous/workflows/parent.js",
        `export const meta = { name: 'parent', description: 'A step that starts a child run', place: 'folder' }
return await agent(${JSON.stringify(shellPrompt(command))}, { label: 'lead', model: '${MODELS[program]}', effort: 'low' })`,
      );
      const started = await world.sous("run", "parent", "--json");
      assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
      const parent = (JSON.parse(started.stdout) as { runId: string }).runId;
      const found = await until(() => otherRuns(world, [parent]).length > 0, 240_000);
      t.diagnostic(`parent ${parent}; the child appeared after ${found} ms`);
      assert.notEqual(found, undefined, "the step started a child run");
      const [child] = otherRuns(world, [parent]);
      const stopped = await world.sous("stop", parent, "--json");
      t.diagnostic(`stop: exit ${stopped.code}, ${stopped.stdout.trim()}`);
      assert.equal(stopped.code, 0, `${stopped.stdout}\n${stopped.stderr}`);
      for (const runId of [parent, child!]) {
        const took = await until(() => aborted(world, runId), 120_000);
        t.diagnostic(`${runId} stopped after ${took} ms`);
        assert.notEqual(took, undefined, `${runId} ends stopped`);
      }
      t.diagnostic(`child.code ${leftFile(world, "folder", parent, "child.code")}, child.out ${leftFile(world, "folder", parent, "child.out")}`);
      assert.equal(leftFile(world, "folder", parent, "child.code"), "0");
      const shown = await world.sous("show", parent, "--json");
      const detail = JSON.parse(shown.stdout) as { status?: string; childRuns?: unknown };
      t.diagnostic(`show: ${JSON.stringify({ status: detail.status, childRuns: detail.childRuns })}`);
      assert.equal(detail.status, "stopped");
      // The step is the run's first agent() call, whose session sous keys " agent 1".
      assert.deepEqual(detail.childRuns, [{ runId: child, workflow: "slow", status: "stopped", word: "stopped", startedBySession: { scope: parent, key: " agent 1", label: "lead" } }]);
    });
  }
});

describe("a child started with sous run --wait while the stop lands", LIVE, () => {
  test("claude: the stop as soon as the step's request appears", { timeout: 600_000 }, async (t) => {
    const world = liveWorld(t, "sandbox-settle");
    t.diagnostic(`home ${world.home}, project ${world.project}`);
    await approveSlow(world);
    world.write(
      ".sous/workflows/parent.js",
      `export const meta = { name: 'parent', description: 'A step that starts a child run and waits for it', place: 'folder' }
return await agent(${JSON.stringify(shellPrompt(kept("child", `node '${SOUS}' run slow --wait --json`)))}, { label: 'lead', model: '${MODELS.claude}', effort: 'low' })`,
    );
    const started = await world.sous("run", "parent", "--json");
    assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
    const parent = (JSON.parse(started.stdout) as { runId: string }).runId;
    const requests = () => (existsSync(world.paths.requests) ? readdirSync(world.paths.requests).filter((name) => name.startsWith(`${parent}.`)) : []);
    const seen = await new Promise<number | undefined>((done) => {
      const began = Date.now();
      const look = setInterval(() => {
        if (requests().length || otherRuns(world, [parent]).length) done(Date.now() - began);
        else if (Date.now() - began > 240_000) done(undefined);
        else return;
        clearInterval(look);
      }, 10);
    });
    const childBefore = otherRuns(world, [parent]);
    t.diagnostic(`the request appeared after ${seen} ms; requests ${JSON.stringify(requests())}; child runs before the stop ${JSON.stringify(childBefore)}`);
    assert.notEqual(seen, undefined, "the step sent its request");
    const stopAt = Date.now();
    const stopped = await world.sous("stop", parent, "--json");
    t.diagnostic(`stop: exit ${stopped.code}, ${stopped.stdout.trim()}`);
    const parentTook = await until(() => aborted(world, parent), 120_000);
    t.diagnostic(`parent stopped ${parentTook} ms after the stop returned, ${Date.now() - stopAt} ms after it began`);
    t.diagnostic(`child.code ${leftFile(world, "folder", parent, "child.code")}, child.out ${leftFile(world, "folder", parent, "child.out").slice(0, 300)}`);
    // Scenario 23: the parent ends stopped, and so does each child run its step started. A stop
    // that came before the worker ran the request starts no child, which passes too.
    assert.notEqual(parentTook, undefined, "the parent ends stopped");
    await until(() => otherRuns(world, [parent]).length > 0, 5_000);
    const children = otherRuns(world, [parent]);
    t.diagnostic(`child runs ${JSON.stringify(children)}`);
    for (const child of children) {
      const childTook = await until(() => aborted(world, child), 120_000);
      t.diagnostic(`child ${child} stopped ${childTook === undefined ? "never" : `${Date.now() - stopAt} ms after the stop began`}; state ${readState(world.paths, child)?.status}`);
      assert.notEqual(childTook, undefined, `the child ${child} ends stopped`);
    }
  });
});

/** A scenario 15 command whose output and exit code go to files, as `kept` keeps them, and are
 *  then printed, so the program's own record of the shell call holds them too. */
const reach = (name: string, command: string) => `${kept(name, command)}; echo "${name} exit $(cat ${name}.code)"; cat ${name}.out`;

/** What a shell call printed for each `reach` command: its exit code and its JSON output. */
function reached(output: string): Map<string, { code: string; out: string }> {
  const found = new Map<string, { code: string; out: string }>();
  const heads = [...output.matchAll(/^(\S+) exit (\d+)$/gm)];
  heads.forEach((head, i) => found.set(head[1]!, { code: head[2]!, out: output.slice(head.index + head[0].length, heads[i + 1]?.index ?? output.length).trim() }));
  return found;
}

/** The shell commands of a Codex thread that ran to the end, as its rollout's CommandExecution
 *  items keep them: the command line, what it printed, and its exit code. */
function codexCommands(threadId: string): Array<{ command: string; output: string; exit: unknown }> {
  return codexRollout(threadId).flatMap(({ type, payload }) => {
    const item = (payload as { type?: string; item?: { type?: string; command?: unknown; aggregated_output?: unknown; exit_code?: unknown } } | undefined)?.item;
    if (type !== "event_msg" || payload?.type !== "item_completed" || item?.type !== "CommandExecution") return [];
    return [{ command: Array.isArray(item.command) ? item.command.join(" ") : String(item.command), output: String(item.aggregated_output ?? ""), exit: item.exit_code }];
  });
}

/** The error code of a sous command's JSON output, or undefined when it printed no JSON. */
function refusal(out: string): string | undefined {
  try {
    return (JSON.parse(out) as { error?: { code?: string } }).error?.code;
  } catch {
    return undefined;
  }
}

describe("scenario 15: one run cannot reach another", LIVE, () => {
  for (const program of ["claude", "codex"] as const) {
    test(`${program}: the tell and the show of another run exit 66 with outside_grant`, { timeout: 600_000 }, async (t) => {
      const world = liveWorld(t, `sandbox-15-${program}`);
      t.diagnostic(`home ${world.home}, project ${world.project}`);
      // Run b's wait outlasts run a's step, which took about 80 s, and stays under the two minutes
      // after which Claude Code's shell tool ends a command. It is a loop, since Claude Code refuses a
      // standalone `sleep 110` (run mx1kc9f2-pael5e).
      world.write(
        ".sous/workflows/b.js",
        `export const meta = { name: 'b', description: 'A step that sleeps', place: 'folder' }
return await agent(${JSON.stringify(shellPrompt("n=0; until [ $n -ge 55 ]; do sleep 2; n=$((n+1)); done; echo waited"))}, { label: 'sleeper', model: '${MODELS[program]}', effort: 'low' })`,
      );
      const startedB = await world.sous("run", "b", "--json");
      assert.equal(startedB.code, 0, `${startedB.stdout}\n${startedB.stderr}`);
      const b = (JSON.parse(startedB.stdout) as { runId: string }).runId;
      const commands = { "tell-b": `tell ${b} --step sleeper 'stop what you do' --json`, "show-b": `show ${b} --json` };
      const command = Object.entries(commands)
        .map(([name, args]) => reach(name, `node '${SOUS}' ${args}`))
        .join("; ");
      world.write(
        ".sous/workflows/a.js",
        `export const meta = { name: 'a', description: 'A step that reaches for another run', place: 'folder' }
return await agent(${JSON.stringify(shellPrompt(command))}, { label: 'caller', model: '${MODELS[program]}', effort: 'low' })`,
      );
      const { runId: a, code, out } = await runWorkflow(t, world, "a", ["caller"]);
      const bRunning = readState(world.paths, b)?.status;
      t.diagnostic(`run b ${b} was ${bRunning} when run a ended`);
      const waited = await world.sous("wait", b, "--json");
      t.diagnostic(`run b ended: exit ${waited.code}`);
      const left = (name: string) => leftFile(world, "folder", a, name);
      for (const name of Object.keys(commands)) t.diagnostic(`${name}: exit ${left(`${name}.code`)}, ${left(`${name}.out`)}`);
      // On Codex the try is read from the rollout of run a's step: each command's shell call, with
      // the exit code and the refusal it printed. A step that never ran a command has no such call.
      const threads = program === "codex" ? threadsOf(world, a, "caller") : [];
      for (const thread of threads) printCodexCalls(t, thread);
      const tries = threads.flatMap((thread) => codexCommands(thread));
      for (const ran of tries) t.diagnostic(`codex CommandExecution, exit ${String(ran.exit)}: ${ran.command.slice(-300)}\n${ran.output.slice(0, 1200)}`);
      assert.equal(code, 0, out);
      assert.equal(bRunning, "running", "run b's step still ran while run a's step reached for it");
      for (const name of Object.keys(commands)) {
        assert.equal(left(`${name}.code`), "66", left(`${name}.out`));
        assert.equal(refusal(left(`${name}.out`)), "outside_grant", left(`${name}.out`));
      }
      if (program === "codex") {
        for (const [name, args] of Object.entries(commands)) {
          const shown = tries.filter((ran) => ran.command.includes(args)).map((ran) => reached(ran.output).get(name));
          assert.ok(
            shown.some((printed) => printed?.code === "66" && refusal(printed.out) === "outside_grant"),
            `Codex's rollout holds the shell call of ${name}, which printed exit 66 and outside_grant: ${JSON.stringify(shown)}`,
          );
        }
      }
      const stateB = readState(world.paths, b);
      const session = stateB ? turnsOf(stateB, "sleeper")[0]?.sessionId : undefined;
      assert.ok(session, "run b's step has a session");
      const prompts = programPrompts(program, session);
      t.diagnostic(`run b's session got: ${JSON.stringify(prompts.map((prompt) => prompt.slice(0, 80)))}`);
      assert.equal(prompts.some((prompt) => prompt.includes("stop what you do")), false, "run b's session got no message");
    });
  }
});
