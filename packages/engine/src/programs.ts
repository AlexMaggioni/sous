// The adapter of each program with the path the user's config.json gives it, and what the programs
// offer, which a start, a resume and a check test a model against. The lists of models are kept
// for the whole process, so a program is asked at most once in five minutes, except by the doctor,
// which asks afresh (decision 100).

import { createHarness, type Harness } from "@sous-run/harnesses";
import { readConfig, type HomePaths } from "./home.js";
import { modelLists, offerReader, type Program } from "./settings.js";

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

/** The lists of models that each reader in this process shares. */
const lists = modelLists();

/** The list of models of `program` at `path`, which `harness` gives, from the lists this process shares, or asked `afresh`. */
export const modelsOf = (program: Program, path: string, harness: Harness, afresh = false) => lists(program, path, () => harness.models(), afresh);

/** What the programs offer, found with the paths the user's config.json gives, if it can be read. */
export const offersOf = (paths: HomePaths) => offerReader((program) => harnessOf(paths, program), lists);
