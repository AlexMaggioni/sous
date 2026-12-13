// The triggers part of the server (triggers design 2.1): its calls, its webhooks, its tick every
// second and its doctor checks (8.8). The tick reads on.json and each project's trigger file again
// when they change, fires the clock triggers whose minute came, starts the polls that came due,
// and waits for neither their run requests nor their connector calls. It also starts the reports'
// work of each run they follow (reports.ts). Once a day it starts a look that drops old work items
// (design choice 42).

import { createClient, type DoctorCheck, type Fetch, type Part, type PartContext } from "@sous-run/sdk";
import { answer, type Context } from "./calls.js";
import { dueMinute, tickOf } from "./clock.js";
import { triggerChecks } from "./doctor.js";
import { hook } from "./hook.js";
import { projectHash, readSecrets, serverEnv, triggerKey } from "./home.js";
import { prune } from "./items.js";
import { createPipeline } from "./pipeline.js";
import { createPoller } from "./poll.js";
import { projectFiles } from "./projects.js";
import { createReceiver } from "./receive.js";
import { createReports } from "./reports.js";
import type { Lanes } from "./runner.js";
import { openStore, type OnEntry } from "./store.js";

/** How often the tick looks for work items to drop, in ms. */
const LOOK_EVERY = 24 * 60 * 60_000;

/** What the part takes besides the server's context. */
export interface PartOptions {
  now: () => Date;
  /** The time limit of each call the part makes to the server, in milliseconds. */
  limit: number;
  /** How long the doctor and the reports wait for a connector's describe, in milliseconds. */
  describeLimitMs?: number;
  /** The lanes of the connector calls, one per trigger key. */
  lanes: Lanes;
}

/**
 * The global fetch, with a time limit of `limit` ms on each call, so a run request the server
 * never answers does not hold its trigger's queue.
 */
function limitedFetch(limit: number): Fetch {
  const fetch = (globalThis as unknown as { fetch: (url: string, init: object) => ReturnType<Fetch> }).fetch;
  return (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(limit) });
}

/** What the part takes besides the server: the clock, the time limit of a call to the server and the lanes of the triggers. */

/**
 * The triggers part, on the server at `url` and the sous home `home`, whose secrets.env gives the
 * named secrets. Each call to the server fails after `limit` ms.
 */
export function makePart({ url, token, home }: PartContext, { now, limit, describeLimitMs, lanes }: PartOptions): Part {
  const client = createClient({ url, token, fetch: limitedFetch(limit) });
  const store = openStore(home);
  const secrets = () => readSecrets(home);
  const reports = createReports({ client, store, home, now, secrets, base: serverEnv, lane: (key, call) => lanes.run(key, call), describeLimitMs });
  const pipeline = createPipeline({ client, store, now, limit, onRun: reports.follow });
  const receiver = createReceiver({ lanes, store, pipeline, home, secrets });
  const context: Context = { client, home, store, files: projectFiles(), pipeline, now, url, secrets, receive: receiver.receive };
  const poller = createPoller({ lanes, client, store, pipeline, now, home, secrets });
  let stopped = false;
  /** When the tick last looked for old work items, in ms, and that look, which stop waits for. */
  let looked: number | undefined;
  let looking: Promise<void> = Promise.resolve();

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
   * Fires the clock triggers of a project whose minute came, and starts the polls that came due.
   * A trigger the file does not name is skipped and stays on (choice 41): a checkout or a
   * half-saved file must not turn it off.
   */
  function fireClocks(project: string, entries: OnEntry[]): void {
    const file = context.files.of(project);
    const place = { project, hash: projectHash(project) };
    for (const entry of entries) {
      const trigger = file.triggers.find((one) => one.name === entry.trigger);
      if (!trigger) continue;
      if (trigger.connector !== undefined && trigger.poll !== undefined) {
        // The poller keeps the problem of the trigger's connector folder.
        poller.tick(place, trigger, entry.at);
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
  }

  return {
    prefix: "triggers",
    answer: (call) => answer(context, call),
    hook: (call) => hook(context, call),
    async tick() {
      if (stopped) return;
      if (looked === undefined || now().getTime() - looked >= LOOK_EVERY) {
        looked = now().getTime();
        looking = looking.then(() => prune(client, store, now())).catch(() => undefined);
      }
      for (const [project, entries] of byProject()) {
        const problems = context.files.of(project).problems;
        if (problems.length) noteProblem(project, entries, problems.join(" "));
        else fireClocks(project, entries);
      }
      reports.tick();
    },
    async checks(): Promise<DoctorCheck[]> {
      const checks: Array<DoctorCheck | Promise<DoctorCheck[]>> = [];
      for (const [project, entries] of byProject()) {
        const file = context.files.of(project);
        for (const entry of entries) {
          if (file.problems.length) {
            checks.push({ name: `trigger ${entry.trigger}`, state: "failed", text: `${project}: ${file.problems.join(" ")}` });
            continue;
          }
          const trigger = file.triggers.find((one) => one.name === entry.trigger);
          if (trigger) checks.push(triggerChecks(home, project, trigger, describeLimitMs));
        }
      }
      return (await Promise.all(checks)).flat();
    },
    async stop() {
      stopped = true;
      await poller.stop();
      await receiver.stop();
      await pipeline.idle();
      await reports.stop();
      await looking;
    },
  };
}
