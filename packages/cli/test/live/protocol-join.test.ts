// Live engine-protocol scenario 16: stepping in. A run has two branches in `parallel`. The step
// asker asks the person which color they like best. The other branch waits for a file the test
// writes, then runs the step short, a one-line task. The person runs `sous join <run> asker` in a
// tmux session of the test's own, lists the program's MCP tools with `/mcp` (`/mcp verbose` on
// Codex), answers, tells the agent to call report and finish, waits until short has ended, and
// leaves. Each scenario runs on Claude Code, and again on Codex.
//
// The checks are a script's. `/mcp` in the joined program shows the server sous with its tool
// report. The joined calls, saved under the stepped-into turn's journal row as `joined`, hold an
// accepted done report, and the step's result is that report's result. The program's own session
// file shows it got the person's answer and never got "Continue the task.", which the engine's
// call after the leave keeps as its prompt. short ended after the person's join and before their
// leave, as events.jsonl times them. While the joined program runs, `ps -o command=` of the program and of
// each process under it holds neither its endpoint token, SOUS_TOKEN, nor its CLI token,
// SOUS_SESSION_TOKEN, which the test reads from the program's environment with `ps -E`. On Claude
// Code, the MCP config file the program was given holds the header as `Bearer ${SOUS_TOKEN}`, and
// no token.
//
// It is off by default. It needs tmux, Claude Code and Codex and your own logins, so run it from
// packages/cli without test/with-temp-home.mjs, after pnpm build:
//
//   env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID SOUS_LIVE_PROTOCOL=1 ../../node_modules/.bin/tsx --test test/live/protocol-join.test.ts
//
// Claude Code runs on haiku at low effort, and Codex on gpt-6-luna at low effort. Codex runs on a
// scratch CODEX_HOME that holds only a copy of your auth.json and a config with the update check
// off, and the test removes that folder when it ends. Claude Code runs on your own config folder,
// where answering its trust question for the run's folder adds that folder to its list. Each
// program asks whether to trust the run's folder, and the test answers yes by reading the pane.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { readRun } from "@sous-run/engine";
import { readActions, readState } from "@sous-run/engine/testing";
import { liveWorld, programPrompts, turnLine, turnsOf, type LiveWorld, type RunState } from "../helpers/live-run.js";

const ON = process.env.SOUS_LIVE_PROTOCOL === "1";
const MODELS = { claude: "claude/haiku", codex: "codex/gpt-6-luna" } as const;
type Program = keyof typeof MODELS;
const TMUX = "/opt/homebrew/bin/tmux";
const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** The built sous command, the cli package's bin. */
const SOUS = join(PACKAGE, (JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { bin: { sous: string } }).bin.sous);

/** The person's answer. */
const COLOR = "ochre";
const ASK =
  "Ask the person which color they like best, and wait for their answer. Do not pick a color yourself and do not look in any file. Once they have answered, report done with the result {\"color\": \"<their color>\"}.";
const SHORT = "Reply with the single word ready, then report done.";
const SCHEMA = "{ type: 'object', properties: { color: { type: 'string' } }, required: ['color'] }";
const ANSWER = `I like ${COLOR} best.`;
const FINISH = `That is all I need. Call mcp__sous__report now with status "done" and result {"color": "${COLOR}"}, then end your turn.`;
const CONTINUE = "Continue the task.";

/** The workflow: asker asks, while the other branch waits for the file `go`, then runs short. */
const WORKFLOW = (program: Program, go: string) => `export const meta = { name: 'asks', description: 'A step that asks the person, beside a short task', place: 'folder' }
const [asked, short] = await parallel([
  () => agent(${JSON.stringify(ASK)}, { label: 'asker', model: '${MODELS[program]}', effort: 'low', schema: ${SCHEMA} }),
  async () => {
    await sh(${JSON.stringify(`until [ -f '${go}' ]; do sleep 1; done`)}, { label: 'wait' })
    return await agent(${JSON.stringify(SHORT)}, { label: 'short', model: '${MODELS[program]}', effort: 'low' })
  },
])
return { asked, short }`;

/**
 * Variables of this process that would make the person's program, or a step's, think it runs
 * inside the session that runs this test, or inside a terminal app's wrapper. CLAUDE_CONFIG_DIR
 * stays, since it holds the login.
 */
const dropped = (name: string) =>
  ["CLAUDECODE", "CLAUDE_PID", "AI_AGENT", "NODE_TEST_CONTEXT", "SOUS_HOME", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CODEX_THREAD_ID"].includes(name) ||
  /^(CLAUDE_CODE_|SUPERSET_|PARADEV_)/.test(name);
for (const name of Object.keys(process.env)) if (dropped(name)) delete process.env[name];

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until<T>(check: () => T | undefined | false, ms: number, what: () => string): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) assert.fail(what());
    await pause(500);
  }
}

const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** A tmux session of the test's own, on a socket of its own, so killing it touches nothing else. */
function tmuxSession(name: string) {
  const env = { ...process.env };
  const run = (...args: string[]) => {
    const out = spawnSync(TMUX, ["-L", name, ...args], { env, encoding: "utf8" });
    if (out.status !== 0) throw new Error(`tmux ${args[0]} failed: ${out.stderr}`);
    return out.stdout;
  };
  return {
    start: (cwd: string, command: string) => run("new-session", "-d", "-s", name, "-x", "200", "-y", "50", "-c", cwd, command),
    /** The visible screen. */
    screen: () => run("capture-pane", "-p", "-t", name),
    /** The screen and its scrollback, with wrapped lines joined. */
    history: () => run("capture-pane", "-p", "-J", "-S", "-2000", "-t", name),
    pid: () => Number(run("display-message", "-p", "-t", name, "#{pane_pid}").trim()),
    /** Types text, then Enter a second later. Codex takes a fast Enter as part of a paste. */
    type: async (text: string) => {
      run("send-keys", "-t", name, "-l", text);
      await pause(1_000);
      run("send-keys", "-t", name, "Enter");
    },
    keys: (...keys: string[]) => run("send-keys", "-t", name, ...keys),
    kill: () => spawnSync(TMUX, ["-L", name, "kill-session", "-t", name], { env }),
  };
}
type Tmux = ReturnType<typeof tmuxSession>;

/** Every process under `root`, with its parent and its command line, root excluded. */
function processesUnder(root: number): Array<{ pid: number; command: string }> {
  const rows = spawnSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,command="], { encoding: "utf8" })
    .stdout.split("\n")
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3]! }] : [];
    });
  const found: Array<{ pid: number; command: string }> = [];
  const walk = (parent: number) => {
    for (const row of rows.filter((each) => each.ppid === parent)) {
      found.push({ pid: row.pid, command: row.command });
      walk(row.pid);
    }
  };
  walk(root);
  return found;
}

/** A process's command line as `ps -o command=` prints it. */
const commandOf = (pid: number) => spawnSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
/** The value of `name` in a process's environment, which `ps -E` shows after its command line. */
function envOf(pid: number, name: string): string | undefined {
  const all = spawnSync("ps", ["-E", "-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
  const rest = all.slice(commandOf(pid).length);
  return new RegExp(`(?:^|\\s)${name}=(\\S+)`).exec(rest)?.[1];
}

/** A text with each token replaced by its name, to print. */
const redact = (text: string, tokens: Record<string, string>) => Object.entries(tokens).reduce((out, [name, token]) => out.split(token).join(`<${name}>`), text);

/** Whether the program shows that a turn runs. */
const busy = (screen: string) => /esc to interrupt|esc to cancel|Working \(/i.test(screen);

/** Waits `atLeast` ms, then until the program shows no running turn on three looks in a row. */
async function idle(person: Tmux, atLeast: number, ms: number): Promise<void> {
  await pause(atLeast);
  let quiet = 0;
  await until(() => (busy(person.screen()) ? ((quiet = 0), false) : ++quiet >= 3), ms, () => `the program stayed busy. The screen:\n${person.screen()}`);
}

/**
 * Answers the program's first-run questions, such as whether to trust the run's folder, until the
 * program's composer shows. Codex numbers its choices, and a notice of new hooks can come first,
 * which the test passes over without trusting them. Claude Code may put the cursor on "No, exit".
 */
async function openProgram(t: TestContext, person: Tmux, program: Program): Promise<void> {
  const answered = new Set<string>();
  // A resumed Codex session shows the earlier prompts as "›" lines too, so its composer is the
  // last "›" line, near the bottom of the screen.
  const composer = (screen: string) => {
    const lines = screen.split("\n").filter((line) => line.trim());
    const last = lines.map((line) => /^›\s/.test(line)).lastIndexOf(true);
    return last >= 0 && last >= lines.length - 4;
  };
  const ready = (screen: string) => (program === "claude" ? /^\s*❯\s/m.test(screen) && /\? for shortcuts|bypass|accept edits|plan mode|shift\+tab|─{20}/.test(screen) && !/trust/i.test(screen) : composer(screen) && !/trust|Booting|Starting MCP/i.test(screen));
  await until(
    () => {
      const screen = person.screen();
      if (/SOUS_JOIN_EXIT=/.test(screen)) assert.fail(`sous join ended before the program opened. The screen:\n${person.history()}`);
      if (answered.has(screen)) return false;
      if (/trust|hooks|Continue without/i.test(screen)) {
        // Claude Code lists "No, exit" above "Yes, I trust this folder", with no numbers.
        const numbered = /(\d)\.\s*(?:Yes|Skip\s*$|Continue without trusting)/m.exec(screen);
        let keys: string[] | undefined;
        if (/❯\s*(?:\d\.\s*)?No\b[^\n]*\n[^\n]*Yes/.test(screen)) keys = ["Down", "Enter"];
        else if (/❯\s*(?:\d\.\s*)?Yes/.test(screen)) keys = ["Enter"];
        else if (numbered) keys = [numbered[1]!, "Enter"];
        if (keys) {
          person.keys(...keys);
          t.diagnostic(`answered a first-run question with ${keys.join(" ")}:\n${screen.trim()}`);
          answered.add(screen);
          return false;
        }
      }
      return ready(screen);
    },
    120_000,
    () => `the program never showed its composer. The screen:\n${person.history()}`,
  );
  await idle(person, 2_000, 60_000);
}

/** The `/mcp` view of the program: the server sous and its tools. It leaves the composer empty. */
async function mcpTools(t: TestContext, person: Tmux, program: Program): Promise<string> {
  if (program === "codex") {
    // Codex 0.169.0 prints each server's tool count on /mcp, and its tool names only on
    // "/mcp verbose", as a "• Tools: a, b" line under the server's "• name: connected" line.
    const shown = () => person.history().split("MCP Tools").length - 1;
    const before = shown();
    for (let tries = 0; tries < 3; tries++) {
      // A command typed while the program still starts can vanish. Type it again, or send the
      // Enter it missed.
      if (/^›\s*\/mcp verbose\s*$/m.test(person.screen())) person.keys("Enter");
      else await person.type("/mcp verbose");
      const end = Date.now() + 15_000;
      while (shown() === before && Date.now() < end) await pause(500);
      if (shown() > before) break;
    }
    const block = () => {
      const seen = person.history();
      const from = seen.search(/•\s*sous:\s/);
      if (from < 0) return false;
      const rest = seen.slice(from);
      const next = rest.slice(1).search(/\n\s*•\s*[\w-]+:\s+(connected|failed|starting|disabled)/);
      const own = next < 0 ? rest : rest.slice(0, next + 1);
      return /Tools:/.test(own) ? own : false;
    };
    const own = await until(block, 60_000, () => `/mcp verbose showed no tools of sous. The screen:\n${person.history()}`);
    assert.match(own, /•\s*sous:\s*connected/, "the server sous is connected");
    return own;
  }
  await person.type("/mcp");
  // Claude Code lists the servers. The cursor goes to sous, Enter opens it, and "View tools" lists
  // its tools.
  await until(() => /\bsous\b/.test(person.screen()), 30_000, () => `/mcp listed no server sous. The screen:\n${person.screen()}`);
  for (let i = 0; i < 30 && !/❯[^\n]*\bsous\b/.test(person.screen()); i++) {
    person.keys("Down");
    await pause(300);
  }
  assert.match(person.screen(), /❯[^\n]*\bsous\b/, "the cursor reached sous");
  t.diagnostic(`/mcp:\n${person.screen().trim()}`);
  person.keys("Enter");
  await until(() => /View tools/i.test(person.screen()), 30_000, () => `sous showed no "View tools". The screen:\n${person.screen()}`);
  t.diagnostic(`sous in /mcp:\n${person.screen().trim()}`);
  for (let i = 0; i < 10 && !/❯[^\n]*View tools/i.test(person.screen()); i++) {
    person.keys("Down");
    await pause(300);
  }
  person.keys("Enter");
  const tools = await until(() => (/Tools for sous/i.test(person.screen()) ? person.screen() : false), 30_000, () => `sous listed no tools. The screen:\n${person.screen()}`);
  for (let i = 0; i < 4; i++) {
    person.keys("Escape");
    await pause(500);
  }
  return tools;
}

/** The asker's journal rows, oldest first. */
const askerRows = (state: RunState) => (state.journal ?? []).filter((row) => row.call?.kind === "agent" && row.call.label === "asker").sort((a, b) => a.index - b.index);
/** The calls of the joined session, from every asker row. */
const joinedCalls = (state: RunState | undefined) => (state ? askerRows(state).flatMap((row) => (row.joined ?? []).map((call) => ({ row: row.index, call }))) : []);
const isDone = (call: { tool: string; args: unknown; reply: { accepted: boolean } }) => call.tool === "report" && call.reply.accepted && (call.args as { status?: unknown }).status === "done";

for (const program of ["claude", "codex"] as const) {
  describe(`live stepping in on ${MODELS[program]}`, { skip: ON ? false : "set SOUS_LIVE_PROTOCOL=1 to run it, on your own logins" }, () => {
    test("the person joins a step that asked, answers, the joined report ends the step, and a parallel step finishes meanwhile", { timeout: 900_000 }, async (t) => {
      const world: LiveWorld = liveWorld(t, `protocol-join-${program}`);
      const dir = dirname(world.home);
      const go = join(dir, "go");
      world.write(".sous/workflows/asks.js", WORKFLOW(program, go));
      t.diagnostic(`home ${world.home}, project ${world.project}`);

      const scratchEnv: Record<string, string> = {};
      if (program === "codex") {
        const codexHome = join(dir, "codex-home");
        mkdirSync(codexHome);
        copyFileSync(join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "auth.json"), join(codexHome, "auth.json"));
        writeFileSync(join(codexHome, "config.toml"), "check_for_update_on_startup = false\n");
        scratchEnv.CODEX_HOME = codexHome;
        const before = process.env.CODEX_HOME;
        process.env.CODEX_HOME = codexHome;
        t.after(() => {
          if (before === undefined) delete process.env.CODEX_HOME;
          else process.env.CODEX_HOME = before;
          rmSync(codexHome, { recursive: true, force: true });
        });
      }

      const started = await world.sous("run", "asks", "--json");
      assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
      const runId = (JSON.parse(started.stdout) as { runId: string }).runId;
      t.diagnostic(`run ${runId}`);

      await until(() => readRun(world.paths, runId).status === "asks", 300_000, () => `the run never asked: ${JSON.stringify(readRun(world.paths, runId), null, 2)}`);
      t.diagnostic(`asked: ${JSON.stringify(readRun(world.paths, runId).questions)}`);

      const script = join(dir, "join.sh");
      const exports = Object.entries({ SOUS_HOME: world.home, ...scratchEnv })
        .map(([name, value]) => `export ${name}=${quote(value)}\n`)
        .join("");
      writeFileSync(script, `${exports}${quote(process.execPath)} ${quote(SOUS)} join ${runId} asker\necho "SOUS_JOIN_EXIT=$?"\nsleep 600\n`);
      const person = tmuxSession(`sous-live-join-${program}-${process.pid}-${Date.now()}`);
      t.after(() => void person.kill());
      person.start(world.project, `sh ${quote(script)}`);

      let tokens: Record<string, string> = {};
      let listed = "";
      let commands: Array<{ pid: number; command: string }> = [];
      let mcpConfig: string | undefined;
      let left = "";
      try {
        await openProgram(t, person, program);
        // The joined program and each process under it. sous join is the pane shell's child.
        const join = processesUnder(person.pid()).find((row) => row.command.includes(SOUS) && / join /.test(row.command));
        assert.ok(join, `no sous join under the pane: ${JSON.stringify(processesUnder(person.pid()))}`);
        commands = processesUnder(join.pid);
        assert.ok(commands.length > 0, "the joined program runs under sous join");
        for (const { pid } of commands) {
          const endpoint = envOf(pid, "SOUS_TOKEN");
          const cli = envOf(pid, "SOUS_SESSION_TOKEN");
          if (endpoint) tokens.SOUS_TOKEN ??= endpoint;
          if (cli) tokens.SOUS_SESSION_TOKEN ??= cli;
        }
        assert.ok(tokens.SOUS_TOKEN, "the joined program has SOUS_TOKEN in its environment");
        if (program === "claude") {
          const file = /--mcp-config\s+(\S+)/.exec(commands.map((row) => row.command).join("\n"))?.[1];
          assert.ok(file, "Claude Code got an MCP config file");
          mcpConfig = readFileSync(file, "utf8");
        }

        listed = await mcpTools(t, person, program);
        t.diagnostic(`the joined program's MCP tools:\n${listed.trim()}`);

        writeFileSync(go, "go\n");
        await person.type(ANSWER);
        await idle(person, 8_000, 180_000);
        await person.type(FINISH);
        await until(() => joinedCalls(readState(world.paths, runId)).some(({ call }) => isDone(call)), 240_000, () => `no done report from the joined session. The screen:\n${person.screen()}\nJoined: ${JSON.stringify(joinedCalls(readState(world.paths, runId)))}`);
        await idle(person, 2_000, 120_000);
        await until(() => turnsOf(readState(world.paths, runId)!, "short").length > 0, 300_000, () => `short never ended: ${JSON.stringify(readState(world.paths, runId)?.agents)}`);

        await person.type(program === "claude" ? "/exit" : "/quit");
        await until(() => /SOUS_JOIN_EXIT=/.test(person.history()), 30_000, () => {
          person.keys("C-c");
          person.keys("C-c");
          return `the program did not close. The screen:\n${person.screen()}`;
        });
        left = person.history();
      } finally {
        // The wait step ends either way, so no shell of the run outlives the test.
        writeFileSync(go, "go\n");
        if (!left) t.diagnostic(`the pane at the failure:\n${redact(person.history(), tokens)}`);
        person.kill();
      }
      const after = left.slice(left.lastIndexOf("SOUS_JOIN_EXIT=") - 2000);
      t.diagnostic(`sous join ended:\n${redact(after.slice(Math.max(0, after.indexOf("\n"))), tokens).trim()}`);

      const waited = await world.sous("wait", runId, "--timeout", "300", "--json");
      const state = readState(world.paths, runId)!;
      for (const label of ["asker", "short"]) for (const turn of turnsOf(state, label)) t.diagnostic(turnLine(turn));
      for (const { row, call } of joinedCalls(state)) t.diagnostic(`joined, under row ${row}: ${call.tool} ${JSON.stringify(call.args)} turn ${call.turn} id ${call.id ?? "none"} -> ${JSON.stringify(call.reply)}`);
      for (const row of commands) t.diagnostic(`ps ${row.pid}: ${redact(row.command, tokens)}`);
      if (mcpConfig) t.diagnostic(`Claude Code's MCP config:\n${redact(mcpConfig, tokens)}`);
      const actions = readActions(world.paths, { runId }).filter((action) => action.act === "join" || action.act === "leave");
      const short = state.agents.find((agent) => agent.label === "short");
      t.diagnostic(`join ${actions.find((a) => a.act === "join")?.at}, short ${short?.startedAt} to ${short?.endedAt}, leave ${actions.find((a) => a.act === "leave")?.at}`);
      assert.equal(waited.code, 0, `${waited.stdout}\n${waited.stderr}`);

      // The joined program lists the tool report of the server sous.
      assert.match(listed, /\breport\b/, "the joined program lists report");
      assert.match(listed, /\bsous\b/, "under the server sous");

      // The agent's report from the joined session ends the step.
      const calls = joinedCalls(state);
      const done = calls.filter(({ call }) => isDone(call));
      assert.ok(done.length > 0, `an accepted done report in the joined calls: ${JSON.stringify(calls)}`);
      const stepped = askerRows(state).find((row) => row.joined?.length)!;
      assert.ok(calls.every(({ row, call }) => row === stepped.index && call.turn === stepped.index), "each joined call is under the stepped-into turn");
      const report = (done.at(-1)!.call.args as { result?: { color?: string } }).result;
      assert.match(String(report?.color), new RegExp(COLOR, "i"));
      const result = (JSON.parse(waited.stdout) as { result?: { asked?: unknown; short?: unknown } }).result;
      assert.deepEqual(result?.asked, report, "the step returned the joined report's result");
      // The engine's call after the leave keeps "Continue the task." as its prompt, but the program
      // never got it: the session file holds every user message the program got. A turn that ended
      // on a working report before the join gets "Continue the task." by design, so only the
      // messages from the person's answer on count.
      const got = programPrompts(program, stepped.session!.sessionId);
      t.diagnostic(`asker's program got: ${JSON.stringify(got)}`);
      const answeredAt = got.findIndex((text) => text.includes(ANSWER));
      assert.ok(answeredAt >= 0, "the program got the person's answer");
      assert.ok(!got.slice(answeredAt).some((text) => text.includes(CONTINUE)), "no continuation went to asker's program after the answer");

      // The parallel step finished while the person was in.
      const joinedAt = Date.parse(actions.find((a) => a.act === "join")!.at);
      const leftAt = Date.parse(actions.find((a) => a.act === "leave")!.at);
      assert.ok(short?.endedAt, "short ended");
      const shortEnd = Date.parse(short.endedAt);
      assert.ok(joinedAt < shortEnd && shortEnd < leftAt, "short ended after the join and before the leave");

      // No token on the command line of the joined program or any process under it.
      for (const row of commands) {
        for (const [name, token] of Object.entries(tokens)) assert.ok(!row.command.includes(token), `${name} is on the command line of ${row.pid}`);
        assert.doesNotMatch(row.command, /Bearer\s+[A-Za-z0-9_-]{20,}/, `no bearer token on the command line of ${row.pid}`);
      }
      if (program === "claude") {
        const servers = (JSON.parse(mcpConfig!) as { mcpServers: Record<string, { headers?: Record<string, string> }> }).mcpServers;
        assert.equal(servers.sous?.headers?.Authorization, "Bearer ${SOUS_TOKEN}", "the config holds the header as ${SOUS_TOKEN}");
        for (const token of Object.values(tokens)) assert.ok(!mcpConfig!.includes(token), "the config holds no token");
      }
    });
  });
}
