// The worker: `sous _worker <run>`, started detached by `sous run`, `tell`, `approve`, `join` and
// `resume`. It runs the loop and writes how the run ended. SIGTERM or SIGINT stop it: the turns
// stop, the programs close, and the run is stopped with its folder and its sessions kept. A program
// failure ends the run as failed, with the reason.
//
// A worker that starts after a kill or a stop finds members whose turn was cut. Each of them goes on
// in its session with `Continue the task.`, unless its turn held an accepted handoff.
//
// When the loop is idle, the worker closes the programs and looks once more under the run's lock: a
// tell or a join that came meanwhile gives the loop work again. Otherwise the run waits for the
// person, or fails since no member has work.
//
// A run that ends done or failed stops the helpers it still has, since nobody waits for them.

import { createHarness, type Harness } from "@sous-run/harnesses";
import { openEndpoint, type Endpoint } from "./endpoint.js";
import { stopHelpers } from "./helpers.js";
import { readConfig, type HomePaths } from "./home.js";
import { hasWork, runLoop, type Outcome } from "./loop.js";
import { readNotes } from "./place.js";
import { offerReader } from "./settings.js";
import { alive, locked, readMembers, readMessages, readRecord, runPaths, updateMember, updateRecord, type RunPaths, type RunRecord } from "./store.js";
import { PERSON } from "./workflow.js";

/** The longest the worker waits for the programs to close. */
const RELEASE_MS = 10_000;

/** How the run ended, or that it waits for the person. */
type Ending = Exclude<Outcome, { status: "idle" }> | { status: "waiting" };

/**
 * Takes the run for this worker, and marks the turns that a kill or a stop cut, so each member goes
 * on in its session. Gives false when the record is no longer this worker's to run: a stop came
 * first, or another worker lives. The worker then ends and writes nothing.
 */
function pickUp(run: RunPaths): boolean {
  return locked(run, () => {
    const record = readRecord(run)!;
    if (record.status !== "running" || (record.pid !== undefined && record.pid !== process.pid && alive(record.pid))) return false;
    updateRecord(run, (r) => {
      r.pid = process.pid;
      delete r.limit;
    });
    for (const [name, state] of Object.entries(readMembers(run))) {
      if (!state.running) continue;
      updateMember(run, name, (s) => {
        s.running = false;
        if (!s.handed) s.goOn = true;
      });
    }
    return true;
  });
}

/** Makes each program's harness once, with the path the home's config gives it. A config that is wrong throws. */
export function harnessMaker(home: HomePaths): (program: "claude" | "codex") => Harness {
  const config = readConfig(home);
  const harnesses = new Map<"claude" | "codex", Harness>();
  return (program) => {
    let made = harnesses.get(program);
    if (!made) {
      const path = program === "claude" ? config.claudePath : config.codexPath;
      made = createHarness(program, path ? { path, setting: `${program}Path in ${home.config}` } : {});
      harnesses.set(program, made);
    }
    return made;
  };
}

/** Closes the programs that turns kept open for the members' sessions. */
async function closePrograms(run: RunPaths, record: RunRecord, harness: (program: "claude" | "codex") => Harness): Promise<void> {
  const members = readMembers(run);
  const closing = Object.entries(members).flatMap(([name, state]) => (state.sessionId ? [harness(record.agents[name]?.program ?? "claude").release(state.sessionId)] : []));
  await Promise.race([Promise.allSettled(closing), new Promise((resolve) => setTimeout(resolve, RELEASE_MS).unref())]);
}

export async function runWorker(home: HomePaths, id: string): Promise<void> {
  const run = runPaths(home, id);
  const controller = new AbortController();
  let signalName = "SIGTERM";
  const stop = (name: NodeJS.Signals) => {
    signalName = name;
    controller.abort();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  if (!pickUp(run)) return;
  const record = readRecord(run)!;
  let endpoint: Endpoint | undefined;
  let ending: Ending | undefined;
  try {
    const harness = harnessMaker(home);
    const offers = offerReader(harness);
    endpoint = await openEndpoint();
    while (ending === undefined) {
      let outcome: Outcome;
      try {
        outcome = await runLoop({ home, run, endpoint, harness, offers, signal: controller.signal, notes: () => readNotes(record.folder) });
      } catch (error) {
        outcome = controller.signal.aborted ? { status: "stopped" } : { status: "failed", reason: error instanceof Error ? error.message : String(error) };
      }
      await closePrograms(run, record, harness);
      if (outcome.status !== "idle") ending = outcome;
      else if (!controller.signal.aborted) ending = finish(run);
      else ending = { status: "stopped" };
    }
  } catch (error) {
    ending = controller.signal.aborted ? { status: "stopped" } : { status: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
  await endpoint?.close();
  // finish() wrote a waiting run already, and a tell may have started the next worker since.
  const ended = ending;
  if (ended.status === "waiting") return;
  updateRecord(run, (r) => {
    delete r.limit;
    r.status = ended.status;
    r.endedAt = new Date().toISOString();
    if (ended.status === "done") r.result = ended.result;
    if (ended.status === "failed") r.reason = ended.reason;
    if (ended.status === "stopped") r.reason = `The worker got ${signalName}, from sous stop or by hand.`;
  });
  if (ended.status === "done" || ended.status === "failed") await stopHelpers(run);
}

/**
 * Decides, under the run's lock, what an idle loop means. A message or a join that came since the
 * loop last looked gives undefined, so the loop runs again. A run that waits is written here, under
 * the same lock a tell takes, so a tell either finds it waiting and starts a worker, or finds it
 * running and is picked up by this one.
 */
function finish(run: RunPaths): Ending | undefined {
  return locked(run, () => {
    if (hasWork(run)) return undefined;
    if (readMessages(run).some((m) => m.to === PERSON && !m.read)) {
      updateRecord(run, (r) => (r.status = "waiting"));
      return { status: "waiting" };
    }
    return { status: "failed", reason: "No member has a message to work on, and no message went to done or to the person." };
  });
}
