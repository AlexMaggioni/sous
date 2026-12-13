// The triggers part of the server (triggers design 2.1): its calls, its webhooks, its tick every
// second and its doctor checks. The tick reads on.json and each project's trigger file again when
// they change, fires the clock triggers whose minute came, and starts their run requests without
// waiting. It also starts the reports' work of each run they follow (reports.ts).

import { createClient, type DoctorCheck, type Fetch, type Part, type PartContext } from "@sous-run/sdk";
import { answer, type Context } from "./calls.js";
import { dueMinute, tickOf } from "./clock.js";
import { hook } from "./hook.js";
import { machineEnv, projectHash, readSecrets, triggerKey } from "./home.js";
import { createPipeline } from "./pipeline.js";
import { projectFiles } from "./projects.js";
import { createReports } from "./reports.js";
import type { Lanes } from "./runner.js";
import { openStore, type OnEntry } from "./store.js";

/**
 * The global fetch, with a time limit of `limit` ms on each call, so a run request the server
 * never answers does not hold its trigger's queue.
 */
function limitedFetch(limit: number): Fetch {
  const fetch = (globalThis as unknown as { fetch: (url: string, init: object) => ReturnType<Fetch> }).fetch;
  return (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(limit) });
}

/** What the part takes besides the server: the clock, the time limit of a call to the server and the lanes of the triggers. */
export interface PartOptions {
  now: () => Date;
  limit: number;
  lanes: Lanes;
}

/**
 * The triggers part, on the server at `url` and the sous home `home`. Each call to the server
 * fails after `limit` ms.
 */
export function makePart({ url, token, home }: PartContext, { now, limit, lanes }: PartOptions): Part {
  const client = createClient({ url, token, fetch: limitedFetch(limit) });
  const store = openStore(home);
  const secrets = () => readSecrets(home);
  const reports = createReports({ client, store, now, secrets, base: machineEnv, lane: (key, call) => lanes.run(key, call) });
  const pipeline = createPipeline({ client, store, now, limit, onRun: reports.follow });
  const context: Context = { client, store, files: projectFiles(), pipeline, now, url, secrets };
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

  /**
   * Fires the clock triggers of a project whose minute came. A trigger the file does not name is
   * skipped and stays on (choice 41): a checkout or a half-saved file must not turn it off.
   */
  function fireClocks(project: string, entries: OnEntry[]): void {
    const file = context.files.of(project);
    const place = { project, hash: projectHash(project) };
    for (const entry of entries) {
      const trigger = file.triggers.find((one) => one.name === entry.trigger);
      if (!trigger) continue;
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
  }

  return {
    prefix: "triggers",
    answer: (call) => answer(context, call),
    hook: (call) => hook(context, call),
    async tick() {
      if (stopped) return;
      for (const [project, entries] of byProject()) {
        const problems = context.files.of(project).problems;
        if (problems.length) noteProblem(project, entries, problems.join(" "));
        else fireClocks(project, entries);
      }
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
