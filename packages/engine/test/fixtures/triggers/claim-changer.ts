// A process that changes one claim many times, for the test of two changers at once. Each change
// adds one run to the claim's again list, after the word GO on stdin, so both start together.

import { homePaths } from "../../../src/runs/home.js";
import { updateClaim } from "../../../src/runs/triggers/items.js";

const [home, name, key, count] = process.argv.slice(2);
if (!home || !name || !key || !count) throw new Error("claim-changer needs a home, a name, a key and a count");
const paths = homePaths(home);

process.stdin.once("data", () => {
  for (let i = 0; i < Number(count); i++) {
    updateClaim(paths, key, (claim) => ({ ...claim, again: [...claim.again, { runId: `${name}-${i}`, at: new Date().toISOString() }] }));
  }
  process.stdout.write("DONE\n");
  process.exit(0);
});
process.stdout.write("READY\n");
