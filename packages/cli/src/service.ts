// sous service: a launchd agent on macOS or a systemd user unit on Linux that runs sous serve at
// each login and again after a crash, so schedules fire with no terminal open. install writes the
// file and loads it, uninstall unloads it and removes the file, and status reads the file,
// serve.json and the system's answer. launchctl and systemctl run with this process's own
// environment, since systemctl --user needs the session's bus. The file gets only the variables
// that serviceSetup keeps, never a token or a key.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { folderVariables } from "@sous-run/harnesses";
import { Problem } from "./errors.js";
import { homePaths, keptEnv, userHome, type HomePaths } from "./home.js";
import { awake } from "./schedules.js";

/** What the service commands work on. Tests give their own, with temporary folders. */
export interface ServiceSetup {
  platform: NodeJS.Platform;
  /** The user's id, for launchd's gui/<uid> domain. */
  uid: number;
  /** The launchd label. The plist's name is <label>.plist. */
  label: string;
  /** The command the service runs: node, its flags, the cli's real path, serve and --no-open. */
  program: string[];
  /** The variables the file sets: PATH, SOUS_HOME, XDG_CONFIG_HOME and the login-folder variables, when set. */
  env: Record<string, string>;
  /** The person's home folder, the service's working folder. */
  userHome: string;
  /** sous's home, where serve.json and serve.log are. */
  sousHome: string;
}

const LABEL = "run.sous.serve";
const UNIT = "sous-serve.service";
/** The names 0.1.0 used, which sous never removes itself. */
const OLD_LABEL = "run.sous.daemon";
const OLD_UNIT = "sous.service";
const ELSEWHERE = "sous service works on macOS and Linux.";

/** A word as a shell reads it: as it is when it has only safe characters, else in single quotes. */
const shellWord = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

/** The setup of this process: its platform and uid, the label, `program`, the kept variables and the two homes. */
export function serviceSetup(home: HomePaths, program: string[]): ServiceSetup {
  return {
    platform: process.platform,
    uid: process.getuid?.() ?? 0,
    label: LABEL,
    program,
    env: keptEnv(["PATH", "SOUS_HOME", "XDG_CONFIG_HOME", ...folderVariables()]),
    userHome: userHome(),
    sousHome: home.home,
  };
}

/** The service on one platform: its file, the 0.1.0 file, and the commands that load, unload and ask about it. */
interface Machine {
  file: string;
  old: string;
  text(): string;
  load: string[][];
  unload: string[];
  /** On macOS a bootstrap right after a bootout is tried once more, since the old job may still be winding down. */
  retry: boolean;
  /** The two commands that remove the 0.1.0 service, ready to paste into a shell. */
  removeOld: string[];
  ask: string[];
  /** Whether the answer to `ask`, which exited 0, says the job runs. */
  runs(answer: string): boolean;
  /** The PATH a file sous wrote holds, or undefined. */
  pathIn(text: string): string | undefined;
}

/** The service of `setup`'s platform. Another platform throws a Problem. */
function machineOf(setup: ServiceSetup): Machine {
  if (setup.platform === "darwin") {
    const folder = join(setup.userHome, "Library", "LaunchAgents");
    const file = join(folder, `${setup.label}.plist`);
    const old = join(folder, `${OLD_LABEL}.plist`);
    const domain = `gui/${setup.uid}`;
    return {
      file,
      old,
      text: () => plist(setup),
      load: [["launchctl", "bootstrap", domain, file]],
      unload: ["launchctl", "bootout", `${domain}/${setup.label}`],
      retry: true,
      removeOld: [`launchctl bootout ${domain}/${OLD_LABEL}`, `rm ${shellWord(old)}`],
      ask: ["launchctl", "print", `${domain}/${setup.label}`],
      runs: (answer) => /^\s*state = running\s*$/m.test(answer),
      pathIn: (text) => {
        const found = /<key>PATH<\/key><string>([^<]*)<\/string>/.exec(text);
        return found ? unxml(found[1]!) : undefined;
      },
    };
  }
  if (setup.platform === "linux") {
    const folder = join(setup.env.XDG_CONFIG_HOME || join(setup.userHome, ".config"), "systemd", "user");
    const file = join(folder, UNIT);
    const old = join(folder, OLD_UNIT);
    return {
      file,
      old,
      text: () => unit(setup),
      load: [["systemctl", "--user", "daemon-reload"], ["systemctl", "--user", "enable", "--now", UNIT]],
      unload: ["systemctl", "--user", "disable", "--now", UNIT],
      retry: false,
      removeOld: [`systemctl --user disable --now ${OLD_UNIT}`, `rm ${shellWord(old)}`],
      ask: ["systemctl", "--user", "is-active", UNIT],
      runs: (answer) => answer.trim() === "active",
      pathIn: (text) => {
        const found = /^Environment="PATH=((?:[^"\\]|\\.)*)"$/m.exec(text);
        return found ? unquote(found[1]!) : undefined;
      },
    };
  }
  throw new Problem(ELSEWHERE);
}

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unxml = (text: string) => text.replace(/&(amp|lt|gt);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">" })[name]!);

/** The launchd agent: it starts at load and at login, and again 10 seconds after a failure. */
function plist(setup: ServiceSetup): string {
  const log = join(setup.sousHome, "serve.log");
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    `  <key>Label</key><string>${xml(setup.label)}</string>`,
    `  <key>ProgramArguments</key>`,
    `  <array>${setup.program.map((word) => `<string>${xml(word)}</string>`).join("")}</array>`,
    `  <key>EnvironmentVariables</key>`,
    `  <dict>${Object.entries(setup.env).map(([name, value]) => `<key>${xml(name)}</key><string>${xml(value)}</string>`).join("")}</dict>`,
    `  <key>WorkingDirectory</key><string>${xml(setup.userHome)}</string>`,
    `  <key>RunAtLoad</key><true/>`,
    `  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>`,
    `  <key>ThrottleInterval</key><integer>10</integer>`,
    `  <key>StandardOutPath</key><string>${xml(log)}</string>`,
    `  <key>StandardErrorPath</key><string>${xml(log)}</string>`,
    `</dict>`,
    `</plist>`,
  ];
  return `${lines.join("\n")}\n`;
}

/** A word in double quotes, as systemd reads it: a backslash starts a C escape and % a specifier. */
const quote = (word: string) => `"${word.replace(/[\\"]/g, "\\$&").replace(/%/g, "%%")}"`;
/** quote's reverse. */
const unquote = (text: string) => text.replace(/\\(.)|%%/g, (_, escaped: string | undefined) => escaped ?? "%");

/**
 * The systemd user unit, with the same rules as the launchd agent. systemd reads $ in ExecStart as
 * a variable, so a $ there is doubled. It expands no variable in Environment=, so a $ there stays.
 */
function unit(setup: ServiceSetup): string {
  const lines = [
    "[Unit]",
    "Description=sous serve, which fires sous schedules",
    "",
    "[Service]",
    `ExecStart=${setup.program.map((word) => quote(word).replace(/\$/g, "$$$$")).join(" ")}`,
    ...Object.entries(setup.env).map(([name, value]) => `Environment=${quote(`${name}=${value}`)}`),
    "WorkingDirectory=%h",
    "Restart=on-failure",
    "RestartSec=10",
    "",
    "[Install]",
    "WantedBy=default.target",
  ];
  return `${lines.join("\n")}\n`;
}

/** What a command's run gave: undefined when it exited 0, else what went wrong, the command first. */
function failure(result: ReturnType<typeof spawnSync>, command: string[]): string | undefined {
  if (result.status === 0) return undefined;
  const said = command.join(" ");
  if (result.error) return `${said} could not run: ${result.error.message}`;
  const err = String(result.stderr ?? "").trim();
  return `${said} exited with ${result.status ?? result.signal}${err ? `: ${err}` : ""}`;
}

/** Runs a command with this process's environment, and gives what it printed and how it ended. */
const run = (command: string[]) => spawnSync(command[0]!, command.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * sous service install. A 0.1.0 file there throws a Problem with the commands that remove it, and
 * changes nothing. Its own file there is unloaded first, and a failed unload is ignored, since the
 * job may not be loaded. Then it writes the file and loads it. A load that fails throws a Problem
 * and keeps the file, so status shows it.
 */
export async function installService(setup: ServiceSetup, json: boolean, out: (text: string) => void): Promise<number> {
  const machine = machineOf(setup);
  if (existsSync(machine.old)) {
    throw new Problem([`A sous 0.1.0 service is still installed at ${machine.old}. Remove it first:`, ...machine.removeOld.map((line) => `  ${line}`)].join("\n"));
  }
  const unloaded = existsSync(machine.file);
  if (unloaded) run(machine.unload);
  mkdirSync(dirname(machine.file), { recursive: true });
  writeFileSync(machine.file, machine.text());
  for (const command of machine.load) {
    let failed = failure(run(command), command);
    if (failed !== undefined && unloaded && machine.retry) {
      await sleep(1000);
      failed = failure(run(command), command);
    }
    if (failed !== undefined) throw new Problem(`sous wrote ${machine.file}, and ${failed}`);
  }
  if (json) out(JSON.stringify({ file: machine.file, label: setup.label, program: setup.program, path: setup.env.PATH ?? null }, null, 2));
  else out(`The sous service runs sous serve at each login, and runs now. Its file is ${machine.file}.`);
  return 0;
}

/** sous service uninstall: unloads the service, ignoring a failure, then removes its file. With no file it says so. */
export function uninstallService(setup: ServiceSetup, json: boolean, out: (text: string) => void): number {
  const machine = machineOf(setup);
  const there = existsSync(machine.file);
  if (there) {
    run(machine.unload);
    rmSync(machine.file, { force: true });
  }
  if (json) out(JSON.stringify({ removed: there ? machine.file : null }, null, 2));
  else out(there ? `The sous service is removed. Its file was ${machine.file}.` : "No sous service is installed.");
  return 0;
}

/** Whether the service file of `setup`'s platform is there. On a platform with no service it is false, and it runs nothing. */
export function serviceInstalled(setup: ServiceSetup): boolean {
  if (setup.platform !== "darwin" && setup.platform !== "linux") return false;
  return existsSync(machineOf(setup).file);
}

/**
 * sous service status: the file and the PATH it holds, whether the system runs the job, whether
 * the home is awake, and a 0.1.0 file that is still there. A command that fails or is missing
 * reads as not running.
 */
export function serviceStatus(setup: ServiceSetup, json: boolean, out: (text: string) => void): number {
  const machine = machineOf(setup);
  const installed = existsSync(machine.file);
  let path: string | undefined;
  if (installed) {
    try {
      path = machine.pathIn(readFileSync(machine.file, "utf8"));
    } catch {
      // A file that cannot be read has no PATH sous can show.
    }
  }
  const answer = run(machine.ask);
  const running = answer.status === 0 && machine.runs(String(answer.stdout ?? ""));
  const up = awake(homePaths(setup.sousHome), new Date());
  const old = existsSync(machine.old) ? machine.old : null;
  if (json) {
    out(JSON.stringify({ installed, file: machine.file, path: path ?? null, running, awake: up !== null, url: up?.url ?? null, old }, null, 2));
    return 0;
  }
  out(installed ? `Service file: ${machine.file}` : `Service file: none, it would be ${machine.file}`);
  if (installed) out(`PATH: ${path ?? "cannot be read"}`);
  out(`Running: ${running ? "yes" : "no"}`);
  out(up ? `sous serve: awake at ${up.url}` : "sous serve: not awake");
  if (old) out(`A sous 0.1.0 service is still installed at ${old}.`);
  return 0;
}
