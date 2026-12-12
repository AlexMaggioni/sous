// The adapter of each program with the path the user's config.json gives it, and what the programs
// offer, which a start, a resume and a check test a model against.

import { createHarness, type Harness } from "@sous-run/harnesses";
import { readConfig, type HomePaths } from "./home.js";
import { offerReader, type Program } from "./settings.js";

/** The paths config.json gives the programs, or none when the file cannot be read. */
function givenPaths(paths: HomePaths): Record<Program, string | undefined> {
  try {
    const config = readConfig(paths);
    return { claude: config.claudePath, codex: config.codexPath };
  } catch {
    // resolvePlan names the problem of the file. The programs are then found without its paths.
    return { claude: undefined, codex: undefined };
  }
}

/** The adapter of `program`, which looks first at the path config.json gives it. */
export function harnessOf(paths: HomePaths, program: Program): Harness {
  const path = givenPaths(paths)[program];
  return createHarness(program, path !== undefined ? { path, setting: `${program}Path in ${paths.config}` } : {});
}

/** What the programs offer, found with the paths the user's config.json gives, if it can be read. */
export const offersOf = (paths: HomePaths) => offerReader((program) => harnessOf(paths, program));
