// Desktop notifications (design 9.4). At each look of the server's timer, a run whose root frame
// started to wait, was blocked, is done or failed since the last look sends one notification. Its
// title is the run's title, and its text is the question, the approval's first line, the block's
// reason or the result's first line. Child frames never notify. `"notifications": false` in
// config.json turns them off. With SOUS_NOTIFY_LOG set, as in tests, each one is a JSON line in that
// file and nothing is sent. The runs that are there when the watch starts notify only what happens
// after it. A look reads each run under its lock, since the worker's end writes the status event
// before the result.

import type { EventView } from "@sous-run/sdk";
import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import { keptEnv, readConfig, type HomePaths } from "./home.js";
import type { RunRecord } from "./record.js";
import { readEvents } from "./events.js";
import { plain } from "./markdown.js";
import { listRuns, readRecord, runPaths, withRun } from "./store.js";
import { runView } from "./views.js";

/** One notification. */
export interface Notice {
  /** The run's id. */
  run: string;
  /** The status the run came to. */
  status: "waiting" | "blocked" | "done" | "failed";
  title: string;
  text: string;
}

/** The statuses that notify. */
const NOTIFY = new Set(["waiting", "blocked", "done", "failed"]);
/** The statuses a run keeps until a resume, so a look that finds one again reads no events. */
const ENDED = new Set(["done", "failed", "stopped", "blocked"]);

/** The first line of a text, with its Markdown marks taken out. */
const firstLine = (text: string | undefined): string => plain(text ?? "").trim().split("\n")[0]?.trim() ?? "";

/** Text in an AppleScript string, its backslashes and quotes escaped. */
const scriptText = (text: string) => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** Sends one notification, or appends it to SOUS_NOTIFY_LOG. A machine with no way to show it shows nothing. */
function send(notice: Notice): void {
  const log = keptEnv(["SOUS_NOTIFY_LOG"]).SOUS_NOTIFY_LOG;
  if (log) {
    appendFileSync(log, `${JSON.stringify(notice)}\n`);
    return;
  }
  const ignore = () => {};
  if (process.platform === "darwin") execFile("osascript", ["-e", `display notification ${scriptText(notice.text)} with title ${scriptText(notice.title)}`], ignore);
  else if (process.platform === "linux") execFile("notify-send", [notice.title, notice.text], ignore);
}

/** The notification of a run that came to `status`, by its view now. */
function noticeOf(home: HomePaths, id: string, event: Extract<EventView, { kind: "status" }>): Notice {
  const view = runView(home, id);
  const status = event.status as Notice["status"];
  const wait = view.waits[0];
  const asked = wait?.kind === "approval" ? firstLine(wait.text) : plain(wait?.text ?? "").trim();
  const text =
    status === "waiting" ? asked || "The run waits for you." : status === "done" ? firstLine(view.result) || "The run is done." : firstLine(event.reason ?? view.reason) || `The run ${status === "blocked" ? "is blocked" : "failed"}.`;
  return { run: id, status, title: view.title, text };
}

/** Whether config.json leaves notifications on. A config that does not read leaves them on. */
function notificationsOn(home: HomePaths): boolean {
  try {
    return readConfig(home).notifications;
  } catch {
    return true;
  }
}

/** What a watch knows of a run: the last event it read and the record's status then. */
interface Known {
  seq: number;
  status: RunRecord["status"];
}

/**
 * Starts a watch of the home's runs. Each call of `look` sends the notifications of what happened
 * since the last one, and gives them.
 */
export function watchRuns(home: HomePaths): { look(): Notice[] } {
  const known = new Map<string, Known>();
  const lastSeq = (id: string) => readEvents(runPaths(home, id)).at(-1)?.seq ?? 0;
  for (const record of listRuns(home)) known.set(record.id, { seq: lastSeq(record.id), status: record.status });
  const look = (): Notice[] => {
    const notices: Notice[] = [];
    const on = notificationsOn(home);
    const present = new Set<string>();
    const lookAt = (id: string) => {
      const record = readRecord(runPaths(home, id));
      if (!record) return;
      const before = known.get(id);
      if (before && before.status === record.status && ENDED.has(record.status)) return;
      const events = readEvents(runPaths(home, id), before?.seq ?? 0);
      for (const event of events) {
        if (event.kind !== "status" || event.frame !== "" || !NOTIFY.has(event.status) || !on) continue;
        const notice = noticeOf(home, id, event);
        send(notice);
        notices.push(notice);
      }
      known.set(id, { seq: events.at(-1)?.seq ?? before?.seq ?? 0, status: record.status });
    };
    for (const { id } of listRuns(home)) {
      present.add(id);
      try {
        withRun(runPaths(home, id), () => lookAt(id));
      } catch (error) {
        // A run discarded since the list has no folder for its lock.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    for (const id of known.keys()) if (!present.has(id)) known.delete(id);
    return notices;
  };
  return { look };
}
