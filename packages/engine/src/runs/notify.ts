// A macOS notice when a run asks something, pauses or ends, and when an agent decides for the
// person. Off with "notify": false in config.json or SOUS_NOTIFY=0. Elsewhere it does nothing.

import { spawn } from "node:child_process";
import { noticeOf, recordAction, type Action } from "./actions.js";
import { loadConfig, type HomePaths } from "./home.js";

/** Control characters, format characters and the characters Unicode says to show as nothing. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

export function notify(title: string, message: string, enabled = true): void {
  if (!enabled || process.env.SOUS_NOTIFY === "0" || process.platform !== "darwin") return;
  // Hidden characters go first, so none can reorder or hide the words the person reads. Then the
  // cut, then the escape, so the cut never leaves a lone backslash that ends the string early and
  // runs the rest of the line as AppleScript.
  // A line or paragraph separator breaks the banner into lines, so it becomes a space.
  const quote = (text: string) => `"${Array.from(text.replace(/[\u2028\u2029]/g, " ").replace(HIDDEN, "")).slice(0, 240).join("").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  try {
    const child = spawn("osascript", ["-e", `display notification ${quote(message)} with title ${quote(title)}`], {
      stdio: "ignore",
      detached: true,
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    // a notice is never worth failing a run
  }
}

/** How a notice reaches the person: a title and a message. */
export type Tell = (title: string, message: string) => void;

/** Add the action as recordAction does, and send the person its notice when it has one. `tell`
 *  sends it, a macOS notice by default, off when config.json says "notify": false. */
export function recordAndTell(paths: HomePaths, action: Omit<Action, "at">, tell?: Tell): Action {
  const line = recordAction(paths, action);
  const notice = noticeOf(line);
  if (notice) (tell ?? ((title, message) => notify(title, message, loadConfig(paths).notify)))(notice.title, notice.message);
  return line;
}
