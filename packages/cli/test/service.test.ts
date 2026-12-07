// sous service: the launchd agent on macOS and the systemd user unit on Linux that run sous serve
// at each login. Each test calls service.ts for one platform with a user home, a sous home and an
// XDG_CONFIG_HOME of its own, under a temporary folder. This process's PATH holds only a folder of
// stand-in launchctl and systemctl scripts, which log their arguments and give a set answer, so no
// test reaches a real launchctl or systemctl, loads a real service or writes into the real home.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Problem } from "../src/errors.js";
import { homePaths } from "../src/home.js";
import { installService, serviceInstalled, serviceSetup, serviceStatus, uninstallService, type ServiceSetup } from "../src/service.js";

/** The program main.ts would pass. */
const PROGRAM = ["/path/to/node", "/path/to/cli.js", "serve", "--no-open"];

// Before any test makes its stand-ins, PATH is an empty folder, so nothing real is ever in reach.
const NOTHING = mkdtempSync(join(tmpdir(), "sous-service-nothing-"));
process.env.PATH = NOTHING;
after(() => rmSync(NOTHING, { recursive: true, force: true }));

/** The variables a test sets in this process. Each test puts them back as they are here. */
const NAMES = ["PATH", "SOUS_HOME", "XDG_CONFIG_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"];
const ORIGINAL = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));

type Platform = "darwin" | "linux" | "win32";
type Tool = "launchctl" | "systemctl";

/** What a stand-in does for one verb: what it prints, its exit code, and whether it fails only its first call. */
interface Answer {
  out?: string;
  err?: string;
  code?: number;
  failOnce?: boolean;
}

interface Place {
  dir: string;
  user: string;
  sous: string;
  config: string;
  claude: string;
  codex: string;
  bin: string;
  setup: ServiceSetup;
  /** The stand-ins' calls so far, one line each: the program, then its arguments. */
  calls(): string[];
  /** Sets what the stand-in for `tool` does for `verb`: bootstrap, bootout, print, daemon-reload, enable, disable, is-active. */
  answer(tool: Tool, verb: string, answer: Answer): void;
  /** Removes the stand-in for `tool`, so the command is missing. */
  remove(tool: Tool): void;
}

const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** A /bin/sh stand-in that logs its call and answers each verb as `answers` says, else exits 0. */
function standIn(tool: Tool, log: string, marks: string, answers: Record<string, Answer>): string {
  const cases = Object.entries(answers).map(([verb, answer], at) => {
    const said = [
      ...(answer.out === undefined ? [] : [`printf '%s' ${quote(answer.out)}`]),
      ...(answer.err === undefined ? [] : [`printf '%s' ${quote(answer.err)} >&2`]),
    ];
    const mark = quote(join(marks, `${tool}-${at}`));
    const body = answer.failOnce
      ? [`if [ ! -e ${mark} ]; then : > ${mark}; ${[...said, "exit 1"].join("; ")}; fi`]
      : [...said, `exit ${answer.code ?? 0}`];
    return `  ${verb}) ${body.join("; ")} ;;`;
  });
  return [
    "#!/bin/sh",
    `printf '%s\\n' "${tool} $*" >> ${quote(log)}`,
    'verb="$1"',
    'if [ "$verb" = "--user" ]; then verb="$2"; fi',
    'case "$verb" in',
    ...cases,
    "esac",
    "exit 0",
    "",
  ].join("\n");
}

/** A temporary folder for one test, with its stand-ins, its variables in this process and a setup for `platform`. */
function place(t: { after(fn: () => void): void }, platform: Platform, options: { binName?: string; userName?: string; configName?: string; env?: Record<string, string> } = {}): Place {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sous-service-")));
  const user = join(dir, options.userName ?? "user");
  const sous = join(dir, "sous");
  const config = join(dir, options.configName ?? "config");
  const bin = join(dir, options.binName ?? "bin");
  const marks = join(dir, "marks");
  for (const folder of [user, sous, config, bin, marks]) mkdirSync(folder, { recursive: true });
  const log = join(dir, "calls.log");
  const claude = join(dir, "claude-login");
  const codex = join(dir, "codex-login");

  t.after(() => {
    for (const name of NAMES) {
      if (ORIGINAL[name] === undefined) delete process.env[name];
      else process.env[name] = ORIGINAL[name];
    }
    rmSync(dir, { recursive: true, force: true });
  });
  for (const name of NAMES) delete process.env[name];
  Object.assign(process.env, { PATH: bin, SOUS_HOME: sous, XDG_CONFIG_HOME: config, CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex }, options.env);

  const answers: Record<Tool, Record<string, Answer>> = { launchctl: {}, systemctl: {} };
  const write = (tool: Tool) => {
    writeFileSync(join(bin, tool), standIn(tool, log, marks, answers[tool]));
    chmodSync(join(bin, tool), 0o755);
  };
  write("launchctl");
  write("systemctl");

  const setup: ServiceSetup = { ...serviceSetup(homePaths(sous), PROGRAM), platform, userHome: user };
  return {
    dir,
    user,
    sous,
    config,
    claude,
    codex,
    bin,
    setup,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []),
    answer(tool, verb, answer) {
      answers[tool][verb] = answer;
      write(tool);
    },
    remove: (tool) => rmSync(join(bin, tool)),
  };
}

const plistFile = (p: Place) => join(p.user, "Library", "LaunchAgents", "run.sous.serve.plist");
const unitFile = (p: Place) => join(p.config, "systemd", "user", "sous-serve.service");
const fileOf = (p: Place) => (p.setup.platform === "darwin" ? plistFile(p) : unitFile(p));
const oldFileOf = (p: Place) =>
  p.setup.platform === "darwin" ? join(p.user, "Library", "LaunchAgents", "run.sous.daemon.plist") : join(p.config, "systemd", "user", "sous.service");

/** What a call printed, one entry per out() call. */
function printed(): { lines: string[]; out: (text: string) => void } {
  const lines: string[] = [];
  return { lines, out: (text) => lines.push(text) };
}

const installLine = (file: string) => `The sous service runs sous serve at each login, and runs now. Its file is ${file}.`;
const removedLine = (file: string) => `The sous service is removed. Its file was ${file}.`;

/** Installs on `p` and checks it worked. */
async function installed(p: Place): Promise<void> {
  const said = printed();
  assert.equal(await installService(p.setup, false, said.out), 0, said.lines.join("\n"));
}

/** Asserts that `call` fails as a Problem with exactly `message`. */
async function refused(call: () => unknown, message: string): Promise<void> {
  await assert.rejects(async () => call(), (error: unknown) => {
    assert.ok(error instanceof Problem, `a Problem, so sous exits 1, not ${String(error)}`);
    assert.equal(error.message, message);
    return true;
  });
}

const uidOf = () => process.getuid!();

test("serviceSetup names the label, the program, the uid, the homes and the kept variables", (t) => {
  const p = place(t, "darwin");
  const setup = serviceSetup(homePaths(p.sous), PROGRAM);
  assert.equal(setup.label, "run.sous.serve");
  assert.deepEqual(setup.program, PROGRAM);
  assert.equal(setup.uid, uidOf());
  assert.equal(setup.platform, process.platform);
  assert.equal(setup.sousHome, p.sous);
  // test/with-temp-home.mjs points HOME at a temporary folder.
  assert.equal(setup.userHome, process.env.HOME);
  assert.deepEqual(setup.env, { PATH: p.bin, SOUS_HOME: p.sous, XDG_CONFIG_HOME: p.config, CLAUDE_CONFIG_DIR: p.claude, CODEX_HOME: p.codex });
});

test("a macOS install writes the launchd agent of the design and bootstraps it", async (t) => {
  const p = place(t, "darwin");
  const said = printed();
  assert.equal(await installService(p.setup, false, said.out), 0);
  const file = plistFile(p);
  const expected = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    `  <key>Label</key><string>run.sous.serve</string>`,
    `  <key>ProgramArguments</key>`,
    `  <array><string>/path/to/node</string><string>/path/to/cli.js</string><string>serve</string><string>--no-open</string></array>`,
    `  <key>EnvironmentVariables</key>`,
    `  <dict><key>PATH</key><string>${p.bin}</string><key>SOUS_HOME</key><string>${p.sous}</string><key>XDG_CONFIG_HOME</key><string>${p.config}</string><key>CLAUDE_CONFIG_DIR</key><string>${p.claude}</string><key>CODEX_HOME</key><string>${p.codex}</string></dict>`,
    `  <key>WorkingDirectory</key><string>${p.user}</string>`,
    `  <key>RunAtLoad</key><true/>`,
    `  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>`,
    `  <key>ThrottleInterval</key><integer>10</integer>`,
    `  <key>StandardOutPath</key><string>${p.sous}/serve.log</string>`,
    `  <key>StandardErrorPath</key><string>${p.sous}/serve.log</string>`,
    `</dict>`,
    `</plist>`,
    ``,
  ].join("\n");
  assert.equal(readFileSync(file, "utf8"), expected);
  assert.deepEqual(p.calls(), [`launchctl bootstrap gui/${uidOf()} ${file}`]);
  assert.deepEqual(said.lines, [installLine(file)]);
});

test("a second macOS install boots the old job out before it bootstraps the new one", async (t) => {
  const p = place(t, "darwin");
  await installed(p);
  await installed(p);
  const file = plistFile(p);
  const uid = uidOf();
  assert.deepEqual(p.calls(), [`launchctl bootstrap gui/${uid} ${file}`, `launchctl bootout gui/${uid}/run.sous.serve`, `launchctl bootstrap gui/${uid} ${file}`]);
});

test("a Linux install writes the user unit of the design, reloads systemd and enables it", async (t) => {
  const p = place(t, "linux");
  const said = printed();
  assert.equal(await installService(p.setup, false, said.out), 0);
  const file = unitFile(p);
  const expected = [
    "[Unit]",
    "Description=sous serve, which fires sous schedules",
    "",
    "[Service]",
    `ExecStart="/path/to/node" "/path/to/cli.js" "serve" "--no-open"`,
    `Environment="PATH=${p.bin}"`,
    `Environment="SOUS_HOME=${p.sous}"`,
    `Environment="XDG_CONFIG_HOME=${p.config}"`,
    `Environment="CLAUDE_CONFIG_DIR=${p.claude}"`,
    `Environment="CODEX_HOME=${p.codex}"`,
    "WorkingDirectory=%h",
    "Restart=on-failure",
    "RestartSec=10",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
  assert.equal(readFileSync(file, "utf8"), expected);
  assert.deepEqual(p.calls(), ["systemctl --user daemon-reload", "systemctl --user enable --now sous-serve.service"]);
  assert.deepEqual(said.lines, [installLine(file)]);
});

test("a 0.1.0 service file stops the install with the commands that remove it, and nothing changes", async (t) => {
  for (const platform of ["darwin", "linux"] as const) {
    const p = place(t, platform);
    const old = oldFileOf(p);
    mkdirSync(join(old, ".."), { recursive: true });
    writeFileSync(old, "the 0.1.0 file\n");
    const commands =
      platform === "darwin" ? [`launchctl bootout gui/${uidOf()}/run.sous.daemon`, `rm ${old}`] : ["systemctl --user disable --now sous.service", `rm ${old}`];
    const said = printed();
    await refused(() => installService(p.setup, false, said.out), [`A sous 0.1.0 service is still installed at ${old}. Remove it first:`, ...commands.map((c) => `  ${c}`)].join("\n"));
    assert.deepEqual(said.lines, [], platform);
    assert.deepEqual(p.calls(), [], `${platform}: no stand-in ran`);
    assert.equal(existsSync(fileOf(p)), false, `${platform}: no new file`);
    assert.equal(readFileSync(old, "utf8"), "the 0.1.0 file\n", `${platform}: the old file stays`);
  }
});

test("the 0.1.0 refusal quotes a path with a space or a quote, so its rm line works pasted into a shell", async (t) => {
  const cases = [
    { platform: "darwin" as const, options: { userName: "user home" }, rm: (dir: string) => `rm '${dir}/user home/Library/LaunchAgents/run.sous.daemon.plist'` },
    { platform: "linux" as const, options: { configName: "it's config" }, rm: (dir: string) => `rm '${dir}/it'\\''s config/systemd/user/sous.service'` },
  ];
  for (const { platform, options, rm } of cases) {
    const p = place(t, platform, options);
    const old = oldFileOf(p);
    mkdirSync(join(old, ".."), { recursive: true });
    writeFileSync(old, "the 0.1.0 file\n");
    const first = platform === "darwin" ? `launchctl bootout gui/${uidOf()}/run.sous.daemon` : "systemctl --user disable --now sous.service";
    const message = [`A sous 0.1.0 service is still installed at ${old}. Remove it first:`, `  ${first}`, `  ${rm(p.dir)}`].join("\n");
    await refused(() => installService(p.setup, false, () => {}), message);
    // The rm line, run by sh as the refusal prints it, removes the 0.1.0 file and leaves its folder.
    const pasted = spawnSync("/bin/sh", ["-c", rm(p.dir)], { env: { PATH: "/bin:/usr/bin" }, encoding: "utf8" });
    assert.equal(pasted.status, 0, `${platform}: ${pasted.stderr}`);
    assert.equal(existsSync(old), false, `${platform}: the pasted rm removed the 0.1.0 file`);
    assert.ok(existsSync(join(old, "..")), `${platform}: its folder stays`);
  }
});

test("uninstall unloads the service and removes its file, and with no file says so and runs nothing", async (t) => {
  const unload = { darwin: `launchctl bootout gui/${uidOf()}/run.sous.serve`, linux: "systemctl --user disable --now sous-serve.service" };
  for (const platform of ["darwin", "linux"] as const) {
    const p = place(t, platform);
    const none = printed();
    assert.equal(uninstallService(p.setup, false, none.out), 0);
    assert.deepEqual(none.lines, ["No sous service is installed."], platform);
    assert.deepEqual(p.calls(), [], `${platform}: nothing ran with no file`);

    await installed(p);
    const before = p.calls().length;
    const said = printed();
    assert.equal(uninstallService(p.setup, false, said.out), 0);
    assert.deepEqual(p.calls().slice(before), [unload[platform]], platform);
    assert.equal(existsSync(fileOf(p)), false, `${platform}: the file is gone`);
    assert.deepEqual(said.lines, [removedLine(fileOf(p))], platform);
  }
});

test("a failed unload is ignored: uninstall still removes the file, and install still loads", async (t) => {
  for (const platform of ["darwin", "linux"] as const) {
    const p = place(t, platform);
    await installed(p);
    if (platform === "darwin") p.answer("launchctl", "bootout", { code: 1, err: "Boot-out failed: 3: No such process" });
    else p.answer("systemctl", "disable", { code: 1, err: "Failed to disable unit" });
    const before = p.calls().length;
    await installed(p);
    const unload = platform === "darwin" ? `launchctl bootout gui/${uidOf()}/run.sous.serve` : "systemctl --user disable --now sous-serve.service";
    const load = platform === "darwin" ? [`launchctl bootstrap gui/${uidOf()} ${plistFile(p)}`] : ["systemctl --user daemon-reload", "systemctl --user enable --now sous-serve.service"];
    assert.deepEqual(p.calls().slice(before), [unload, ...load], `${platform}: the load ran after the failed unload`);

    const said = printed();
    assert.equal(uninstallService(p.setup, false, said.out), 0);
    assert.equal(existsSync(fileOf(p)), false, `${platform}: the file is gone`);
    assert.deepEqual(said.lines, [removedLine(fileOf(p))], platform);
  }
});

test("a load that fails exits 1 with the command and its stderr, and keeps the file", async (t) => {
  const mac = place(t, "darwin");
  mac.answer("launchctl", "bootstrap", { code: 5, err: "Bootstrap failed: 5: Input/output error\n" });
  const plist = plistFile(mac);
  await refused(() => installService(mac.setup, false, () => {}), `sous wrote ${plist}, and launchctl bootstrap gui/${uidOf()} ${plist} exited with 5: Bootstrap failed: 5: Input/output error`);
  assert.ok(existsSync(plist), "the plist stays");
  assert.deepEqual(mac.calls(), [`launchctl bootstrap gui/${uidOf()} ${plist}`], "a bootstrap with no bootout before it is not tried again");

  const linux = place(t, "linux");
  linux.answer("systemctl", "enable", { code: 1, err: "Failed to enable unit: Unit file sous-serve.service does not exist." });
  const unit = unitFile(linux);
  await refused(
    () => installService(linux.setup, false, () => {}),
    `sous wrote ${unit}, and systemctl --user enable --now sous-serve.service exited with 1: Failed to enable unit: Unit file sous-serve.service does not exist.`,
  );
  assert.ok(existsSync(unit), "the unit stays");
});

test("on macOS a bootstrap that fails right after a bootout is tried once more", async (t) => {
  const p = place(t, "darwin");
  await installed(p);
  p.answer("launchctl", "bootstrap", { failOnce: true, err: "Bootstrap failed: 5: Input/output error" });
  const said = printed();
  assert.equal(await installService(p.setup, false, said.out), 0);
  const file = plistFile(p);
  const uid = uidOf();
  assert.deepEqual(p.calls().slice(1), [`launchctl bootout gui/${uid}/run.sous.serve`, `launchctl bootstrap gui/${uid} ${file}`, `launchctl bootstrap gui/${uid} ${file}`]);
  assert.deepEqual(said.lines, [installLine(file)]);
});

test("on macOS a bootstrap that fails on both tries after a bootout exits 1 after two bootstraps, and keeps the file", async (t) => {
  const p = place(t, "darwin");
  await installed(p);
  p.answer("launchctl", "bootstrap", { code: 5, err: "Bootstrap failed: 5: Input/output error\n" });
  const file = plistFile(p);
  const uid = uidOf();
  const said = printed();
  await refused(() => installService(p.setup, false, said.out), `sous wrote ${file}, and launchctl bootstrap gui/${uid} ${file} exited with 5: Bootstrap failed: 5: Input/output error`);
  assert.deepEqual(p.calls().slice(1), [`launchctl bootout gui/${uid}/run.sous.serve`, `launchctl bootstrap gui/${uid} ${file}`, `launchctl bootstrap gui/${uid} ${file}`]);
  assert.ok(existsSync(file), "the plist stays");
  assert.deepEqual(said.lines, []);
});

/** Writes the sous home's serve.json with a beat `age` milliseconds old. */
function beat(p: Place, age: number): void {
  writeFileSync(join(p.sous, "serve.json"), JSON.stringify({ pid: 4242, url: "http://127.0.0.1:4318", beat: new Date(Date.now() - age).toISOString() }));
}

test("status prints the file, its PATH, whether the job runs, whether the home is awake, and a 0.1.0 file", async (t) => {
  const uid = uidOf();
  const mac = place(t, "darwin");
  await installed(mac);
  mac.answer("launchctl", "print", { out: `gui/${uid}/run.sous.serve = {\n\tactive count = 1\n\tstate = running\n\tprogram = /path/to/node\n}\n` });
  beat(mac, 0);
  const running = printed();
  assert.equal(serviceStatus(mac.setup, false, running.out), 0);
  assert.deepEqual(running.lines, [`Service file: ${plistFile(mac)}`, `PATH: ${mac.bin}`, "Running: yes", "sous serve: awake at http://127.0.0.1:4318"]);
  assert.equal(mac.calls().at(-1), `launchctl print gui/${uid}/run.sous.serve`);

  // A job that is loaded and not running, then no launchctl at all, both read as not running.
  mac.answer("launchctl", "print", { out: `gui/${uid}/run.sous.serve = {\n\tstate = not running\n}\n` });
  beat(mac, 120_000);
  const stopped = printed();
  assert.equal(serviceStatus(mac.setup, false, stopped.out), 0);
  assert.deepEqual(stopped.lines, [`Service file: ${plistFile(mac)}`, `PATH: ${mac.bin}`, "Running: no", "sous serve: not awake"]);
  mac.remove("launchctl");
  const missing = printed();
  assert.equal(serviceStatus(mac.setup, false, missing.out), 0);
  assert.equal(missing.lines[2], "Running: no");

  const linux = place(t, "linux");
  await installed(linux);
  linux.answer("systemctl", "is-active", { out: "active\n" });
  const active = printed();
  assert.equal(serviceStatus(linux.setup, false, active.out), 0);
  assert.deepEqual(active.lines, [`Service file: ${unitFile(linux)}`, `PATH: ${linux.bin}`, "Running: yes", "sous serve: not awake"]);
  assert.equal(linux.calls().at(-1), "systemctl --user is-active sous-serve.service");
  linux.answer("systemctl", "is-active", { out: "inactive\n", code: 3 });
  const inactive = printed();
  assert.equal(serviceStatus(linux.setup, false, inactive.out), 0);
  assert.equal(inactive.lines[2], "Running: no");
});

test("status with no file says where it would be, and names a 0.1.0 file that is still there", (t) => {
  for (const platform of ["darwin", "linux"] as const) {
    const p = place(t, platform);
    const none = printed();
    assert.equal(serviceStatus(p.setup, false, none.out), 0);
    assert.deepEqual(none.lines, [`Service file: none, it would be ${fileOf(p)}`, "Running: no", "sous serve: not awake"], platform);

    mkdirSync(join(oldFileOf(p), ".."), { recursive: true });
    writeFileSync(oldFileOf(p), "the 0.1.0 file\n");
    beat(p, 1_000);
    const old = printed();
    assert.equal(serviceStatus(p.setup, false, old.out), 0);
    assert.deepEqual(
      old.lines,
      [`Service file: none, it would be ${fileOf(p)}`, "Running: no", "sous serve: awake at http://127.0.0.1:4318", `A sous 0.1.0 service is still installed at ${oldFileOf(p)}.`],
      platform,
    );
  }
});

test("status on a service file sous did not write says its PATH cannot be read, and exits 0", (t) => {
  for (const platform of ["darwin", "linux"] as const) {
    const p = place(t, platform);
    mkdirSync(join(fileOf(p), ".."), { recursive: true });
    writeFileSync(fileOf(p), "something else wrote this file\n");
    const said = printed();
    assert.equal(serviceStatus(p.setup, false, said.out), 0);
    assert.deepEqual(said.lines, [`Service file: ${fileOf(p)}`, "PATH: cannot be read", "Running: no", "sous serve: not awake"], platform);
  }
});

test("on another platform each command exits 1 with the platforms it works on, and runs nothing", async (t) => {
  const p = place(t, "win32");
  const message = "sous service works on macOS and Linux.";
  await refused(() => installService(p.setup, false, () => {}), message);
  await refused(() => uninstallService(p.setup, false, () => {}), message);
  await refused(() => serviceStatus(p.setup, false, () => {}), message);
  await refused(() => installService(p.setup, true, () => {}), message);
  assert.deepEqual(p.calls(), []);
});

/** The one object a --json call printed. */
function one(lines: string[]): unknown {
  assert.equal(lines.length, 1, `one print, got ${JSON.stringify(lines)}`);
  return JSON.parse(lines[0]!);
}

test("--json prints one object of the design's shape for install, status and uninstall", async (t) => {
  for (const platform of ["darwin", "linux"] as const) {
    const p = place(t, platform);
    const file = fileOf(p);
    const before = printed();
    assert.equal(serviceStatus(p.setup, true, before.out), 0);
    assert.deepEqual(one(before.lines), { installed: false, file, path: null, running: false, awake: false, url: null, old: null }, platform);

    const install = printed();
    assert.equal(await installService(p.setup, true, install.out), 0);
    assert.deepEqual(one(install.lines), { file, label: "run.sous.serve", program: PROGRAM, path: p.bin }, platform);

    if (platform === "darwin") p.answer("launchctl", "print", { out: "\tstate = running\n" });
    else p.answer("systemctl", "is-active", { out: "active\n" });
    beat(p, 0);
    mkdirSync(join(oldFileOf(p), ".."), { recursive: true });
    writeFileSync(oldFileOf(p), "the 0.1.0 file\n");
    const status = printed();
    assert.equal(serviceStatus(p.setup, true, status.out), 0);
    assert.deepEqual(one(status.lines), { installed: true, file, path: p.bin, running: true, awake: true, url: "http://127.0.0.1:4318", old: oldFileOf(p) }, platform);

    const uninstall = printed();
    assert.equal(uninstallService(p.setup, true, uninstall.out), 0);
    assert.deepEqual(one(uninstall.lines), { removed: file }, platform);
    const again = printed();
    assert.equal(uninstallService(p.setup, true, again.out), 0);
    assert.deepEqual(one(again.lines), { removed: null }, platform);
  }
});

test("a token or key in this process's environment never goes into either file", async (t) => {
  const secrets = { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-secret-token", ANTHROPIC_API_KEY: "sk-ant-api03-secret-key", OPENAI_API_KEY: "sk-proj-secret-key" };
  for (const platform of ["darwin", "linux"] as const) {
    const p = place(t, platform, { env: secrets });
    await installed(p);
    const text = readFileSync(fileOf(p), "utf8");
    for (const [name, value] of Object.entries(secrets)) {
      assert.ok(!text.includes(value), `${platform}: the value of ${name} is not in the file`);
      assert.ok(!text.includes(name), `${platform}: ${name} is not in the file`);
    }
    assert.ok(text.includes(p.bin), `${platform}: the PATH is in the file`);
  }
});

test("the plist escapes & < > and the unit escapes \" \\ % and $, and status reads the PATH back", async (t) => {
  const odd = ["/opt/a&b<c>d/node", "/path/to/cli.js", "serve", "--no-open"];
  const mac = place(t, "darwin", { binName: "bin &<>" });
  await installService({ ...mac.setup, program: odd }, false, () => {});
  const plist = readFileSync(plistFile(mac), "utf8");
  assert.ok(plist.includes("<string>/opt/a&amp;b&lt;c&gt;d/node</string>"), plist);
  assert.ok(plist.includes(`<key>PATH</key><string>${mac.dir}/bin &amp;&lt;&gt;</string>`), plist);
  const macStatus = printed();
  serviceStatus(mac.setup, false, macStatus.out);
  assert.equal(macStatus.lines[1], `PATH: ${mac.bin}`);

  const strange = ['/opt/q"b\\s%p$v/node', "/path/to/cli.js", "serve", "--no-open"];
  const linux = place(t, "linux", { binName: 'bin "\\%$' });
  await installService({ ...linux.setup, program: strange }, false, () => {});
  const unit = readFileSync(unitFile(linux), "utf8").split("\n");
  assert.ok(unit.includes(`ExecStart="/opt/q\\"b\\\\s%%p$$v/node" "/path/to/cli.js" "serve" "--no-open"`), unit.join("\n"));
  // systemd expands no $ in Environment=, so only ExecStart doubles it.
  assert.ok(unit.includes(`Environment="PATH=${linux.dir}/bin \\"\\\\%%$"`), unit.join("\n"));
  const linuxStatus = printed();
  serviceStatus(linux.setup, false, linuxStatus.out);
  assert.equal(linuxStatus.lines[1], `PATH: ${linux.bin}`);
});

test("serviceInstalled is false before install and true after, on each platform", async (t) => {
  for (const platform of ["darwin", "linux"] as const) {
    const p = place(t, platform);
    assert.equal(serviceInstalled(p.setup), false, `${platform} before install`);
    await installed(p);
    assert.equal(serviceInstalled(p.setup), true, `${platform} after install`);
  }
});

test("serviceInstalled is false on another platform, and runs nothing", (t) => {
  const p = place(t, "win32");
  assert.equal(serviceInstalled(p.setup), false);
  assert.deepEqual(p.calls(), []);
});
