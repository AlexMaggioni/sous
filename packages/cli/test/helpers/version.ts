// The version of this sous, read from the cli package's package.json, as a release sets it. A test
// that expects this sous's version reads it here, so a release's new version leaves it true.

import { readFileSync } from "node:fs";

/** The version in packages/cli/package.json. */
const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
export const VERSION: string = manifest.version;
