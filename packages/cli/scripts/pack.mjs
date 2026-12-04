// Before npm packs @sous-run/cli, copy in the LICENSE and NOTICE of the repository, which live
// outside this folder. After the pack, `node scripts/pack.mjs clean` removes the two copies. The
// package's README.md is its own file in this folder, so the pack never copies or removes it.

import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(cli, "..", "..");
const COPIES = ["LICENSE", "NOTICE"].map((name) => [join(root, name), join(cli, name)]);

if (process.argv[2] === "clean") {
  for (const [, to] of COPIES) rmSync(to, { force: true });
} else {
  if (!existsSync(join(cli, "dist", "cli.js"))) throw new Error("packages/cli is not built. Run pnpm build first.");
  for (const [from, to] of COPIES) cpSync(from, to);
}
