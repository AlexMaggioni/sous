// A program written by hand, without the helper, that misbehaves in its poll the way
// settings.mode says. Its describe answers well. With settings.out, its poll writes the names of
// its environment and its folder to that file.

import { writeFileSync } from "node:fs";

const verb = process.argv[2];
let text = "";
for await (const chunk of process.stdin) text += chunk;

/** Writes the text on stdout, then exits with the code. */
const answer = (out, code) => process.stdout.write(out, () => process.exit(code));

if (verb === "describe") answer(JSON.stringify({ name: "misbehave", version: "1.0.0", verbs: ["poll"], secrets: ["TRACKER_TOKEN"] }), 0);
else {
  const { settings } = JSON.parse(text);
  if (settings.out) writeFileSync(settings.out, JSON.stringify({ names: Object.keys(process.env), cwd: process.cwd() }));
  const mode = settings.mode;
  if (mode === "signal") process.stderr.write("dying now\n", () => process.kill(process.pid, "SIGKILL"));
  else if (mode === "not-json") answer("hello there\n", 0);
  else if (mode === "bom") answer(`\uFEFF${JSON.stringify({ deliveries: [], cursor: "1" })}`, 0);
  else if (mode === "error-zero") answer(JSON.stringify({ error: "The token is wrong." }), 0);
  else if (mode === "json-nonzero") process.stderr.write("oops\n", () => answer(JSON.stringify({ deliveries: [], cursor: "1" }), 2));
  else if (mode === "long-stderr") process.stderr.write(settings.stderr, () => process.exit(4));
  else answer(JSON.stringify({ deliveries: [], cursor: "1" }), 0);
}
