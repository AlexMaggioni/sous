// A connector whose polls a test steers with files in settings.dir, where settings.name tells the
// triggers apart. It speaks the protocol of design 6.1 by hand, and knows only the poll.
//
// Each poll appends "<name> start <cursor>" to calls.log, then waits while hold-<name> exists.
// With fail-<name>, it fails with that file's text as its error, where {token} becomes the value
// of SCRIPTED_TOKEN in its environment. With stderr-<name>, it writes that file's text to stderr,
// with the same {token}, and exits with code 1 and no answer. Otherwise it answers the deliveries
// of deliveries-<name>.json, or none, and the cursor before plus one. It appends "<name> end"
// before it answers.

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { settings, cursor } = JSON.parse(input);
const file = (what) => join(settings.dir, `${what}-${settings.name}`);
const calls = join(settings.dir, "calls.log");

appendFileSync(calls, `${settings.name} start ${cursor}\n`);
while (existsSync(file("hold"))) await new Promise((resolve) => setTimeout(resolve, 20));

const token = process.env.SCRIPTED_TOKEN ?? "";
const listed = join(settings.dir, `deliveries-${settings.name}.json`);
let out = process.stdout;
let text;
let code = 0;
if (existsSync(file("stderr"))) {
  out = process.stderr;
  text = readFileSync(file("stderr"), "utf8").replaceAll("{token}", token);
  code = 1;
} else if (existsSync(file("fail"))) {
  text = `${JSON.stringify({ error: readFileSync(file("fail"), "utf8").replaceAll("{token}", token) })}\n`;
  code = 1;
} else {
  const deliveries = existsSync(listed) ? JSON.parse(readFileSync(listed, "utf8")) : [];
  text = `${JSON.stringify({ deliveries, cursor: String(Number(cursor ?? 0) + 1) })}\n`;
}
appendFileSync(calls, `${settings.name} end\n`);
out.write(text, () => process.exit(code));
