// Before npm packs @sous-run/cli2, copy in the built page of packages/view2, into view/, where an
// installed sous2 serve finds it (design 9.1). After the pack, `node scripts/pack.mjs clean`
// removes the copy, so sous2 in a checkout keeps taking the page from packages/view2.
//
// copyPage and cleanPage take their folders as arguments, with the prepack's own as defaults, so
// the tests run them on temporary folders. Importing this file runs nothing.

import { cpSync, existsSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli2 = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The built page of packages/view2, and where the package carries it. */
const PAGE = join(cli2, "..", "view2", "dist");
const VIEW = join(cli2, "view");

/**
 * Copies the built page in `from` to `to`, in place of what `to` held. Fails, copying nothing, when
 * `from` has no index.html.
 */
export function copyPage(from = PAGE, to = VIEW) {
  const index = join(from, "index.html");
  if (!existsSync(index)) throw new Error(`The page is not built: ${index} is missing. Run pnpm build first.`);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

/** Removes the copied page at `to`, and is no error when it is not there. */
export function cleanPage(to = VIEW) {
  rmSync(to, { recursive: true, force: true });
}

/** Whether node runs this file, rather than a test importing it. */
const isMain = () => process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (isMain()) {
  if (process.argv[2] === "clean") cleanPage();
  else {
    if (!existsSync(join(cli2, "dist", "cli.js"))) throw new Error("packages/cli2 is not built. Run pnpm build first.");
    copyPage();
  }
}
