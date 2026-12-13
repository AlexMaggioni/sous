// The triggers part of the server (triggers design 2.1): its calls, its webhooks, its tick every
// second and its doctor checks. The tick reads on.json and each project's trigger file again when
// they change, fires the clock triggers whose minute came, starts the polls that came due, and
// waits for neither their run requests nor their connector calls.

import { createClient, type DoctorCheck, type Fetch, type Part, type PartContext } from "@sous-run/sdk";
import { answer, type Context } from "./calls.js";
import { dueMinute, tickOf } from "./clock.js";
import { hook } from "./hook.js";
import { projectHash, readSecrets, triggerKey } from "./home.js";
import { createPipeline } from "./pipeline.js";
import { createPoller } from "./poll.js";
import { projectFiles } from "./projects.js";
import { createReceiver } from "./receive.js";
import { Lanes } from "./runner.js";
import { openStore, type OnEntry } from "./store.js";

/** What the part takes besides the server's context. */
export interface PartOptions {
  now: () => Date;
  /** The time limit of each call the part makes to the server, in milliseconds. */
  limit: number;
}

/**
 * The global fetch, with a time limit of `limit` ms on each call, so a run request the server
 * never answers does not hold its trigger's queue.
 */
function limitedFetch(limit: number): Fetch {
  const fetch = (globalThis as unknown as { fetch: (url: string, init: object) => ReturnType<Fetch> }).fetch;
  return (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(limit) });
}

/**
 * The triggers part, on the server at `url` and the sous home `home`, whose secrets.env gives the
 * named secrets. Each call to the server fails after `limit` ms.
 */
export function makePart({ url, token, home }: PartContext, { now, limit }: PartOptions): Part {
  const client = createClient({ url, token, fetch: limitedFetch(limit) });
  const store = openStore(home);
  const pipeline = createPipeline({ client, store, now, limit });
  const secrets = () => readSecrets(home);
  const lanes = new Lanes();
  const receiver = createReceiver({ lanes, store, pipeline, home, secrets });
  const context: Context = { client, store, files: projectFiles(), pipeline, now, url, secrets, receive: receiver.receive };
  const poller = createPoller({ lanes, client, store, pipeline, now, home, secrets });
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
      for (const [project, entries] of byProject()) {
        const problems = context.files.of(project).problems;
        if (problems.length) noteProblem(project, entries, problems.join(" "));
        else fireClocks(project, entries);
      }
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
      await poller.stop();
      await receiver.stop();
      await pipeline.idle();
    },
  };
}
