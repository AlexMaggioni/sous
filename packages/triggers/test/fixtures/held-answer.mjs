// A connector that starts a detached child holding its stdout, writes its child's process id to
// PID_FILE, answers a poll and exits. The child keeps stdout open after the connector is gone.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: ["ignore", "inherit", "ignore"] });
child.unref();
writeFileSync(process.env.PID_FILE, String(child.pid));
process.stdout.write(`${JSON.stringify({ deliveries: [], cursor: "held" })}\n`, () => process.exit(0));
