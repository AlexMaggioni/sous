// What the cron reader's tests share: a line read into its parsed form.

import assert from "node:assert/strict";
import { type Cron, parseCron } from "../../src/cron.js";

/** The parsed line, or a failed assertion that names its problem. */
export function cron(line: string): Cron {
  const read = parseCron(line);
  assert.ok("cron" in read, `${line} should parse: ${JSON.stringify(read)}`);
  return read.cron;
}
