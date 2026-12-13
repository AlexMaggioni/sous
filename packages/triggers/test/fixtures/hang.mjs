// A connector that starts a child, writes the child's process id to PID_FILE, and never answers.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
writeFileSync(process.env.PID_FILE, String(child.pid));
setInterval(() => {}, 1000);
