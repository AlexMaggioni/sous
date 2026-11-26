// sous schedule and daemon: the service that starts runs on its own.

import { join, resolve } from "node:path";
import {
  cronMatches,
  daemonLog,
  daemonMain,
  daemonPid,
  fileSchedules,
  isPlace,
  loadSchedules,
  mayStart,
  nextRun,
  parseCron,
  recordAction,
  Refusal,
  rememberProject,
  resolveWorkflow,
  saveSchedules,
  type Place,
  type Schedule,
} from "@sous-run/engine";
import { str, Usage, type Parsed } from "../args.js";
import { reply, type Next, type Reply } from "../reply.js";
import { projectDir } from "./common.js";
import type { Ctx } from "./index.js";

export function cmdSchedule(args: Parsed, ctx: Ctx): Reply<object> {
  const paths = ctx.paths;
  const dir = projectDir(args);
  const text: string[] = [];
  const out = (line: string) => text.push(line);
  // With --json the text is left out, so each action gives what it did as data.
  const done = (data: object = {}, notes: string[] = []) => reply(data, { text, notes: ctx.json ? notes : [] });
  const [action, name, workflow] = args.positional;
  const schedules = loadSchedules(paths);
  if (action === "list" || action === undefined || action === "test") rememberProject(paths, dir);
  const inFiles = fileSchedules(paths);
  const home = ctx.env.HOME;
  const tilde = (path: string) => (home && path.startsWith(home) ? `~${path.slice(home.length)}` : path);
  const find = (all = false) => {
    const found = schedules.find((schedule) => schedule.name === name) ?? (all ? inFiles.find((schedule) => schedule.name === resolve(name ?? "")) : undefined);
    if (found) return found;
    const fromFile = inFiles.find((schedule) => schedule.name === resolve(name ?? ""));
    if (fromFile) throw new Error(`the schedule of ${tilde(fromFile.workflow)} is set in its meta. Change or remove meta.schedule there.`);
    throw new Refusal("no_such_schedule", `no schedule "${name}".`, "Name a schedule that sous schedule list shows.", "sous schedule list --json");
  };
  switch (action) {
    case "add": {
      const cron = str(args.flags.cron);
      if (!name || !workflow || !cron) throw new Usage('sous schedule add <name> <workflow> --cron "0 9 * * 1-5" [--name value ...]');
      if (schedules.some((schedule) => schedule.name === name)) throw new Error(`a schedule "${name}" exists. Remove it first.`);
      parseCron(cron);
      const resolved = resolveWorkflow(paths, dir, workflow);
      // A schedule starts the workflow with no one at the terminal, so an agent may not add one
      // for a workflow people start.
      mayStart(resolved, ctx.who, ctx.command);
      const place = str(args.flags.place);
      if (place !== undefined && !isPlace(place)) throw new Usage(`--place is worktree, folder or none, got "${place}"`);
      const schedule: Schedule = {
        name,
        workflow: resolved.file,
        projectDir: dir,
        cron,
        inputs: args.inputs,
        ...(place ? { place: place as Place } : {}),
        enabled: true,
        createdAt: ctx.now().toISOString(),
      };
      saveSchedules(paths, [...schedules, schedule]);
      recordAction(paths, { act: "schedule-add", ...ctx.who, schedule: name, workflow: resolved.name, value: { cron } });
      const next = nextRun(parseCron(cron));
      out(`schedule ${name}: ${resolved.name} at "${cron}"${next ? `, next ${next.toLocaleString()}` : ""}`);
      const notes: string[] = [];
      if (resolved.extras.schedule) {
        notes.push(`${resolved.name} also sets "${resolved.extras.schedule.cron}" in its meta, and both start it`);
        out(`note: ${notes.at(-1)}`);
      }
      if (!daemonPid(paths)) {
        notes.push("the service is not running, so nothing will start: sous daemon start");
        out(notes.at(-1)!);
      }
      return done({ schedule, nextAt: next?.toISOString() }, notes);
    }
    case "list":
    case undefined: {
      const all = [...schedules, ...inFiles];
      if (ctx.json) return reply({ schedules: all });
      if (!all.length) {
        out("no schedules");
        return done();
      }
      for (const schedule of all) {
        const next = schedule.enabled ? nextRun(parseCron(schedule.cron)) : undefined;
        const when = schedule.enabled ? (next ? `next ${next.toLocaleString()}` : "") : "disabled";
        if (schedule.fromFile) out(`${tilde(schedule.workflow)}  ${schedule.cron}  set in the file  ${when}`);
        else out(`${schedule.name}  ${schedule.cron}  ${tilde(schedule.workflow)}  ${when}`);
      }
      if (!daemonPid(paths)) out("\nthe service is not running: sous daemon start");
      return done();
    }
    case "remove":
      find();
      saveSchedules(paths, schedules.filter((schedule) => schedule.name !== name));
      recordAction(paths, { act: "schedule-remove", ...ctx.who, schedule: name });
      out(`removed ${name}`);
      return done({ removed: name });
    case "enable":
    case "disable": {
      const schedule = find();
      const enabled = action === "enable";
      // Enabling starts the workflow again with no one at the terminal, as adding does.
      if (enabled) mayStart(resolveWorkflow(paths, schedule.projectDir, schedule.workflow), ctx.who, ctx.command);
      // A schedule already in that state changes nothing, so nothing is recorded.
      if (schedule.enabled !== enabled) {
        schedule.enabled = enabled;
        saveSchedules(paths, schedules);
        recordAction(paths, { act: `schedule-${action}`, ...ctx.who, schedule: schedule.name });
      }
      out(`${action}d ${name}`);
      return done({ name, enabled });
    }
    case "test": {
      const schedule = find(true);
      const cron = parseCron(schedule.cron);
      const matches = cronMatches(cron, ctx.now());
      const next = nextRun(cron);
      out(`${tilde(schedule.name)} ${matches ? "matches" : "does not match"} now; next ${next?.toLocaleString() ?? "never"}`);
      return done({ name: schedule.name, matches, nextAt: next?.toISOString() });
    }
    default:
      throw new Usage("sous schedule add|list|remove|enable|disable|test");
  }
}

export async function cmdDaemon(args: Parsed, ctx: Ctx): Promise<Reply<object>> {
  const { paths, machine } = ctx;
  const action = args.positional[0] ?? "status";
  const pid = daemonPid(paths);
  const log = daemonLog(paths);
  // The text line says it all, so notes are for --json alone.
  const said = (line: string, running: number | null, notes: string[] = [], next: Next[] = []) =>
    reply({ running: running !== null, pid: running, log }, { text: [line], notes: ctx.json ? notes : [], next });
  const start: Next = { call: "sous daemon start --json", does: "starts the service" };
  switch (action) {
    case "run":
      await daemonMain(paths, ctx.launch, { shipped: machine.sourcesDir });
      return reply({});
    case "install":
      return installService(ctx, pid);
    case "uninstall":
      return uninstallService(ctx);
    case "start": {
      if (pid) return said(`the service runs already (pid ${pid})`, pid, ["the service runs already, so nothing started."]);
      const started = machine.spawnDaemon(paths);
      return said(`the service started (pid ${started}). Log: ${log}`, started ?? null);
    }
    case "stop":
      if (!pid) return said("the service is not running", null, ["the service is not running, so nothing stops."]);
      machine.kill(pid);
      return said(`stopping the service (pid ${pid})`, pid, ["the service got SIGTERM and stops in a moment."], [{ call: "sous daemon status --json", does: "says whether the service still runs" }]);
    case "status":
      // A service that does not run is a state, not a failure.
      return pid ? said(`the service runs (pid ${pid}). Log: ${log}`, pid) : said("the service is not running: sous daemon start", null, ["the service is not running"], [start]);
    default:
      throw new Usage("sous daemon start|stop|status|install|uninstall|run");
  }
}

/** The name launchd and systemd know the service by. */
const LABEL = "run.sous.daemon";

/** Where the service's login file goes, and the commands that load and unload it. */
function serviceFiles(ctx: Ctx): { file: string; text: (command: string[]) => string; load: string[][]; unload: string[][] } {
  const home = ctx.env.HOME;
  if (!home) throw new Error("HOME is not set, so sous cannot find where the service's login file goes");
  const uid = process.getuid?.() ?? 0;
  if (ctx.machine.platform === "darwin") {
    const file = join(home, "Library", "LaunchAgents", `${LABEL}.plist`);
    return { file, text: (command) => plist(command, ctx.env), load: [["launchctl", "bootstrap", `gui/${uid}`, file]], unload: [["launchctl", "bootout", `gui/${uid}/${LABEL}`]] };
  }
  if (ctx.machine.platform === "linux") {
    const file = join(ctx.env.XDG_CONFIG_HOME || join(home, ".config"), "systemd", "user", "sous.service");
    return {
      file,
      text: (command) => unit(command, ctx.env),
      load: [["systemctl", "--user", "daemon-reload"], ["systemctl", "--user", "enable", "--now", "sous.service"]],
      unload: [["systemctl", "--user", "disable", "--now", "sous.service"]],
    };
  }
  throw new Error("sous daemon install works on macOS and Linux. Start the service with sous daemon start.");
}

/** The environment the service keeps: the PATH that finds the programs its steps run, and the home. */
const kept = (env: NodeJS.ProcessEnv): Array<[string, string]> => (["PATH", "SOUS_HOME"] as const).flatMap((name) => (env[name] ? [[name, env[name]!] as [string, string]] : []));

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A launchd agent: it starts at login, and again when the service exits with a failure or a signal. */
function plist(command: string[], env: NodeJS.ProcessEnv): string {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    `  <key>Label</key><string>${LABEL}</string>`,
    `  <key>ProgramArguments</key>`,
    `  <array>${command.map((part) => `<string>${xml(part)}</string>`).join("")}</array>`,
    `  <key>EnvironmentVariables</key>`,
    `  <dict>${kept(env).map(([name, value]) => `<key>${name}</key><string>${xml(value)}</string>`).join("")}</dict>`,
    `  <key>RunAtLoad</key><true/>`,
    `  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>`,
    `  <key>ThrottleInterval</key><integer>10</integer>`,
    `</dict>`,
    `</plist>`,
  ];
  return `${lines.join("\n")}\n`;
}

/** A systemd user unit, with the same rules as the launchd agent. */
function unit(command: string[], env: NodeJS.ProcessEnv): string {
  // systemd reads C escapes inside double quotes, and % starts one of its own specifiers.
  const quote = (part: string) => `"${part.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`;
  const lines = [
    "[Unit]",
    "Description=sous, the service that starts runs",
    "",
    "[Service]",
    `ExecStart=${command.map(quote).join(" ")}`,
    ...kept(env).map(([name, value]) => `Environment=${quote(`${name}=${value}`)}`),
    "Restart=on-failure",
    "RestartSec=10",
    "",
    "[Install]",
    "WantedBy=default.target",
  ];
  return `${lines.join("\n")}\n`;
}

/** Run each command, and give the first that failed with its exit code. */
async function runAll(ctx: Ctx, commands: string[][]): Promise<string | undefined> {
  for (const command of commands) {
    const code = await ctx.machine.run(command);
    if (code !== 0) return `${command.join(" ")} exited with ${code}`;
  }
  return undefined;
}

/**
 * `sous daemon install`: a launchd agent on macOS or a systemd user unit on Linux, so the service
 * starts at login and again after a crash. A service that runs already is stopped first, so the
 * one the system starts takes its place.
 */
async function installService(ctx: Ctx, pid: number | undefined): Promise<Reply<object>> {
  const service = serviceFiles(ctx);
  const command = [process.execPath, ctx.machine.cliPath, "daemon", "run"];
  if (pid) {
    ctx.machine.kill(pid);
    for (let waited = 0; daemonPid(ctx.paths) && waited < 10_000; waited += 100) await ctx.machine.sleep(100);
    if (daemonPid(ctx.paths)) throw new Error(`the service (pid ${pid}) did not stop, so the installed one could not start. Run sous daemon stop, then install again.`);
  }
  if (ctx.machine.exists(service.file)) await runAll(ctx, service.unload);
  ctx.machine.writeText(service.file, service.text(command));
  const failed = await runAll(ctx, service.load);
  if (failed) throw new Error(`sous wrote ${service.file}, and ${failed}. Read the error above, then run sous daemon install again.`);
  const notes = [`the service starts at login and again after a crash. sous daemon uninstall removes ${service.file}.`];
  return reply({ installed: service.file, command }, { text: [`installed ${service.file}`], notes });
}

async function uninstallService(ctx: Ctx): Promise<Reply<object>> {
  const service = serviceFiles(ctx);
  if (!ctx.machine.exists(service.file)) return reply({ removed: null }, { text: ["the service is not installed"], notes: ctx.json ? ["the service is not installed, so nothing changed."] : [] });
  const failed = await runAll(ctx, service.unload);
  ctx.machine.remove(service.file);
  const notes = failed ? [`${failed}. The file is gone, so the service no longer starts at login.`] : [];
  return reply({ removed: service.file }, { text: [`removed ${service.file}. The service no longer starts at login.`], notes });
}
