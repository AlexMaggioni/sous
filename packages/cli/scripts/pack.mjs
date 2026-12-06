// Before npm packs @sous-run/cli, copy in what the package carries from outside its folder: the built
// page of packages/view, into view/, and the LICENSE and NOTICE of the repository. After the pack,
// `node scripts/pack.mjs clean` removes the copies, so a build of the repository keeps taking the
// page from packages/view. The package's README.md is its own file in this folder, so the pack
// never copies or removes it.
//
// copyPage and cleanPage take their folders as arguments, with the prepack's own as defaults, so
// the tests run them on temporary folders. Importing this file runs nothing.

import { cpSync, existsSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(cli, "..", "..");
const COPIES = ["LICENSE", "NOTICE"].map((name) => [join(root, name), join(cli, name)]);

/** The built page of packages/view, and where the package carries it. */
const PAGE = join(cli, "..", "view", "dist");
const VIEW = join(cli, "view");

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
  if (process.argv[2] === "clean") {
    for (const [, to] of COPIES) rmSync(to, { force: true });
    cleanPage();
  } else {
    if (!existsSync(join(cli, "dist", "cli.js"))) throw new Error("packages/cli is not built. Run pnpm build first.");
    copyPage();
    for (const [from, to] of COPIES) cpSync(from, to);
  }
}
