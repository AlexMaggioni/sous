// A connector program for runConnector's tests, written by hand. Its MODE variable says how it
// behaves. Every mode but "early" reads its whole request first.

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const mode = process.env.MODE;

/** Writes the text on stdout, then exits with the code. */
const answer = (out, code) => process.stdout.write(out, () => process.exit(code));

if (mode === "early") answer(JSON.stringify({ deliveries: [], cursor: "early" }), 0);
else {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  const request = JSON.parse(text);
  if (mode === "answer") answer(JSON.stringify({ deliveries: [], cursor: `${process.argv[2]} ${request.cursor} ${text.endsWith("\n")}` }), 0);
  else if (mode === "env") answer(JSON.stringify({ deliveries: [], cursor: JSON.stringify({ names: Object.keys(process.env), cwd: process.cwd(), extra: process.env.EXTRA }) }), 0);
  else if (mode === "hang") {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    writeFileSync(process.env.PID_FILE, String(child.pid));
    setInterval(() => {}, 1000);
  } else if (mode === "flood") {
    const block = "x".repeat(1024 * 1024);
    for (let at = 0; at < 9; at += 1) process.stdout.write(block);
    setInterval(() => {}, 1000);
  } else if (mode === "exit") process.stdout.write("partial", () => process.stderr.write(process.env.STDERR, () => process.exit(3)));
  else if (mode === "split") {
    // "é" is two bytes in UTF-8. Each write sends one, so the two reach the call in two chunks.
    const bytes = Buffer.from("café", "utf8");
    process.stderr.write(bytes.subarray(0, 4), () => setTimeout(() => process.stderr.write(bytes.subarray(4), () => process.exit(2)), 100));
  } else if (mode === "signal") process.stderr.write("dying now\n", () => process.kill(process.pid, "SIGKILL"));
  else if (mode === "error-signal") process.stdout.write(JSON.stringify({ error: "The token is wrong." }), () => process.kill(process.pid, "SIGKILL"));
  else if (mode === "error") process.stderr.write("noise\n", () => answer(JSON.stringify({ error: "The token is wrong." }), 1));
  else if (mode === "error-number") answer(JSON.stringify({ error: 5 }), 1);
  else if (mode === "not-json") answer("hello there\n", 0);
  else if (mode === "empty") process.stderr.write("nothing to say\n", () => process.exit(0));
  else if (mode === "wrong") answer(JSON.stringify({ deliveries: "none", cursor: "1" }), 0);
}
