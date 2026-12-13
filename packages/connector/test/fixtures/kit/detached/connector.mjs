// The tracker whose poll starts a detached child that holds the program's stdout, adds its pid to
// settings.pidFile, then answers, or never answers when settings.hang is true. The child is in a
// process group of its own, so the kit's kill of the program's group misses it.

import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { defineConnector, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  poll(call) {
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { detached: true, stdio: ["ignore", "inherit", "ignore"] });
    child.unref();
    appendFileSync(call.settings.pidFile, `${child.pid}\n`);
    if (call.settings.hang) {
      setInterval(() => {}, 1000);
      return new Promise(() => {});
    }
    return tracker.poll(call);
  },
});
