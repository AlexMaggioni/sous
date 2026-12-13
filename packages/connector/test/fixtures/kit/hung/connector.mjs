// The tracker whose poll starts a child, adds its pid to settings.pidFile, and never answers.
// The kit kills the program's process group at its time limit, the child with it.

import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { defineConnector, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  poll({ settings }) {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    appendFileSync(settings.pidFile, `${child.pid}\n`);
    setInterval(() => {}, 1000);
    return new Promise(() => {});
  },
});
