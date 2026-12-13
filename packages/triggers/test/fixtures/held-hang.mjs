// A connector that starts a detached child holding its stdout, writes its child's process id to
// PID_FILE, and never answers.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: ["ignore", "inherit", "ignore"] });
child.unref();
writeFileSync(process.env.PID_FILE, String(child.pid));
setInterval(() => {}, 1000);
