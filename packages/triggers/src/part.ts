// The triggers part of the server (triggers design 2.1): its calls, its tick every second and its
// doctor checks. The tick reads on.json and each project's trigger file again when they change,
// fires the clock triggers whose minute came, and starts their run requests without waiting. It
// also starts the reports' work of each run they follow (reports.ts).

import { createClient, type DoctorCheck, type Part, type PartContext } from "@sous-run/sdk";
import { answer, type Context } from "./calls.js";
import { dueMinute, tickOf } from "./clock.js";
import { machineEnv, projectHash, triggerKey } from "./home.js";
import { createPipeline } from "./pipeline.js";
import { projectFiles } from "./projects.js";
import { createReports } from "./reports.js";
import type { Lanes } from "./runner.js";
import { openStore, type OnEntry } from "./store.js";

/** What the part shares with the connector calls: the named secrets and the lanes of the triggers. */
interface Connectors {
  secrets: () => Record<string, string>;
  lanes: Lanes;
}

/** The triggers part, on the server at `url` and the sous home `home`. */
export function makePart({ url, token, home }: PartContext, now: () => Date, { secrets, lanes }: Connectors): Part {
  const client = createClient({ url, token });
  const store = openStore(home);
  const reports = createReports({ client, store, now, secrets, base: machineEnv, lane: (key, call) => lanes.run(key, call) });
  const pipeline = createPipeline({ client, store, now, onRun: reports.follow });
  const context: Context = { client, store, files: projectFiles(), pipeline, now };
  let stopped = false;

  /** The on triggers of each project. */
  function byProject(): Map<string, OnEntry[]> {
    const projects = new Map<string, OnEntry[]>();
    for (const entry of store.on()) projects.set(entry.project, [...(projects.get(entry.project) ?? []), entry]);
    return projects;
  }

  /** Logs the problem of a project's file once for each of its triggers that is on. */
  function noteProblem(project: string, entries: OnEntry[], problem: string): void {
    for (const entry of entries) {
      const key = triggerKey(projectHash(project), entry.trigger);
      if (store.state(key, now()).problem === problem) continue;
      store.changeState(key, now(), (state) => {
        state.problem = problem;
      });
      store.log({ at: now().toISOString(), project, trigger: entry.trigger, outcome: "problem", why: problem });
    }
  }

  /** Fires the clock triggers of a project whose minute came, and gives the entries of triggers the file no longer names. */
  function fireClocks(project: string, entries: OnEntry[]): OnEntry[] {
    const file = context.files.of(project);
    const place = { project, hash: projectHash(project) };
    const gone: OnEntry[] = [];
    for (const entry of entries) {
      const trigger = file.triggers.find((one) => one.name === entry.trigger);
      if (!trigger) {
        gone.push(entry);
        continue;
      }
      const key = triggerKey(place.hash, trigger.name);
      const state = store.state(key, now());
      if (state.problem !== undefined) {
        store.changeState(key, now(), (changed) => {
          delete changed.problem;
        });
      }
      if (!trigger.cron) continue;
      const minute = dueMinute(trigger.cron, entry.at, state.minute, now());
      if (!minute) continue;
      store.changeState(key, now(), (changed) => {
        changed.minute = minute.toISOString();
      });
      void context.pipeline.take(place, trigger, tickOf(trigger.name, minute)).catch(() => undefined);
    }
    return gone;
  }

  return {
    prefix: "triggers",
    answer: (call) => answer(context, call),
    async tick() {
      if (stopped) return;
      const gone: OnEntry[] = [];
      for (const [project, entries] of byProject()) {
        const problems = context.files.of(project).problems;
        if (problems.length) noteProblem(project, entries, problems.join(" "));
        else gone.push(...fireClocks(project, entries));
      }
      if (gone.length) store.setOn(store.on().filter((entry) => !gone.includes(entry)));
      reports.tick();
    },
    async checks(): Promise<DoctorCheck[]> {
      const checks: DoctorCheck[] = [];
      for (const [project, entries] of byProject()) {
        const problems = context.files.of(project).problems;
        if (!problems.length) continue;
        for (const entry of entries) checks.push({ name: `trigger ${entry.trigger}`, state: "failed", text: `${project}: ${problems.join(" ")}` });
      }
      return checks;
    },
    async stop() {
      stopped = true;
      await context.pipeline.idle();
      await reports.stop();
    },
  };
}
