// A process that claims many keys, for the test of two claimers at once. It prints the keys it
// won, one per line, after the word GO on stdin, so both processes start their claims together.

import { homePaths } from "../../../src/runs/home.js";
import { createClaim } from "../../../src/runs/triggers/items.js";

const [home, name, count] = process.argv.slice(2);
if (!home || !name || !count) throw new Error("claimer needs a home, a name and a count");
const paths = homePaths(home);

process.stdin.once("data", () => {
  const won: string[] = [];
  for (let i = 0; i < Number(count); i++) {
    const key = `world/item/${i}`;
    const made = createClaim(paths, { key, claimedAt: new Date().toISOString(), by: { kind: "run", runId: name }, runId: `${name}-${i}`, state: "claimed", again: [] });
    if (made) won.push(key);
  }
  process.stdout.write(`${won.join("\n")}\nDONE\n`);
  process.exit(0);
});
process.stdout.write("READY\n");
