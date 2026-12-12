// The artifacts of a run (design 7.3 and 17.4). Every entry that ended has artifacts by name: an
// agent step's or a script step's entry has the files of its out/ folder, a workflow step's entry
// those of the entry that ended its nested frame, and a parallel step's entry those each branch
// ended with, as <branch>/<file>. A step's `inputs` name them as <step>/<name>, and a reference
// resolves to the last entry of that step in the frame that has an artifact of that name. The
// views list them, and the read of one never leaves the out/ folder of the entry that saved it. A
// run id with a character outside letters, digits and dashes names no run.

import type { ArtifactQuery, ArtifactView } from "@sous-run/sdk";
import { entryPaths, outFiles, readEntry, readOutFile, type OutFile } from "./entries.js";
import { Problem } from "./errors.js";
import type { HomePaths } from "./home.js";
import type { Plan, PlanStep } from "./plan.js";
import { entryPart, frameOf, stepOf } from "./state.js";
import { readRecord, runPaths, type RunPaths } from "./store.js";
import type { FileToRead } from "./words.js";

/** An artifact of an entry: its name there, and the entry and the file that hold it. */
interface Artifact extends OutFile {
  /** Its name as the entry has it: the file's own, or <branch>/<name> through a parallel step. */
  name: string;
  /** The entry that saved it. */
  entry: string;
}

/** The artifacts of an entry, by name (7.3). An entry with no nested frames has the files of its out/ folder. */
function entryArtifacts(run: RunPaths, path: string): Artifact[] {
  const ended = readEntry(run, path)?.endedWith;
  if (!ended) return outFiles(run, path).map((one) => ({ ...one, name: one.file, entry: path }));
  return ended.flatMap((inner) => {
    const frame = frameOf(inner);
    const prefix = frame === path ? "" : `${frame.slice(path.length + 1)}/`;
    return entryArtifacts(run, inner).map((one) => ({ ...one, name: prefix + one.name }));
  });
}

/** The path of the part `part` in the frame `frame`. */
const inFrame = (frame: string, part: string) => (frame ? `${frame}/${part}` : part);

/** True when the frame is a parallel step's branch: its last part is a bare branch id. */
const isBranch = (frame: string) => frame !== "" && !/\.\d+$/.test(frame) && !frame.slice(frame.lastIndexOf("/") + 1).startsWith("~");

/** The plan of a frame: the run's, a nested workflow's, or a branch's. A helper's frame has none here. */
function planOf(plan: Plan, frame: string): Plan | undefined {
  if (!frame) return plan;
  const parts = frame.split("/");
  let current: Plan | undefined = plan;
  for (let i = 0; i < parts.length && current; i++) {
    const step = stepOf(current, entryPart(parts[i]!).step);
    if (step?.kind === "workflow") current = step.plan;
    else if (step?.kind === "parallel") current = step.branches.find((branch) => branch.id === parts[++i])?.plan;
    else return undefined;
  }
  return current;
}

/** The description of the artifact `name` of the step `id` among `steps`, as the step or the steps inside it declare it. */
function described(steps: PlanStep[], id: string, name: string): string | undefined {
  const step = steps.find((one) => one.id === id);
  if (step?.kind === "agent" || step?.kind === "script") return step.outputs.find((output) => output.file === name)?.description;
  const anyOf = (inner: PlanStep[], file: string) => inner.map((one) => described(inner, one.id, file)).find((one) => one !== undefined);
  if (step?.kind === "workflow") return anyOf(step.plan.steps, name);
  if (step?.kind !== "parallel") return undefined;
  const cut = name.indexOf("/");
  const branch = step.branches.find((one) => one.id === name.slice(0, cut));
  return branch && anyOf(branch.plan.steps, name.slice(cut + 1));
}

/** The artifact a reference <step>/<name> names in the frame: that of the last entry of the step that has one of that name. */
function resolveRef(run: RunPaths, frame: string, ref: string): Artifact | undefined {
  const cut = ref.indexOf("/");
  const [step, name] = [ref.slice(0, cut), ref.slice(cut + 1)];
  let found: Artifact | undefined;
  for (let n = 1; readEntry(run, inFrame(frame, `${step}.${n}`)); n++) {
    found = entryArtifacts(run, inFrame(frame, `${step}.${n}`)).find((one) => one.name === name) ?? found;
  }
  return found;
}

/** An input as a note names it, with the artifact it resolved to. */
type Input = FileToRead & { artifact?: Artifact };

/**
 * The step's inputs of the entry `path`, each resolved in the frame its step's references name: its
 * own frame, or for a branch's step the frame of the parallel step. The first step of a nested
 * workflow's or a branch's frame also gets the inputs of the step that runs that frame, after its
 * own, each name once.
 */
function inputsOf(run: RunPaths, plan: Plan, path: string): Input[] {
  const frame = frameOf(path);
  const framePlan = planOf(plan, frame);
  const step = framePlan && stepOf(framePlan, entryPart(path).step);
  if (!framePlan || !step) return [];
  const refFrame = isBranch(frame) ? frameOf(frameOf(frame)) : frame;
  const refPlan = planOf(plan, refFrame);
  const inputs: Input[] = step.inputs.map((ref) => {
    const artifact = resolveRef(run, refFrame, ref);
    const cut = ref.indexOf("/");
    const description = refPlan && described(refPlan.steps, ref.slice(0, cut), ref.slice(cut + 1));
    return { name: ref, ...(artifact ? { path: artifact.path, artifact } : {}), ...(description ? { description } : {}) };
  });
  const runner = isBranch(frame) ? frameOf(frame) : frame;
  if (runner && framePlan.steps[0] === step) {
    for (const one of inputsOf(run, plan, runner)) if (!inputs.some((input) => input.name === one.name)) inputs.push(one);
  }
  return inputs;
}

/**
 * The files the note of the entry `path` names to read (5.2, part 4): the artifacts the entry that
 * handed off to it saved, each as <step>/<name>, then the step's inputs. An input no entry has
 * saved yet has no path. Each name comes once.
 */
export function filesToRead(run: RunPaths, plan: Plan, path: string): FileToRead[] {
  const from = readEntry(run, path)?.from;
  const files: FileToRead[] = [];
  if (from) {
    const step = entryPart(from).step;
    const fromPlan = planOf(plan, frameOf(from));
    for (const artifact of entryArtifacts(run, from)) {
      const description = fromPlan && described(fromPlan.steps, step, artifact.name);
      files.push({ name: `${step}/${artifact.name}`, path: artifact.path, ...(description ? { description } : {}) });
    }
  }
  for (const input of inputsOf(run, plan, path)) {
    if (files.some((file) => file.name === input.name)) continue;
    files.push({ name: input.name, ...(input.path ? { path: input.path } : {}), ...(input.description ? { description: input.description } : {}) });
  }
  return files;
}

/** An artifact as the views show it. */
const viewOf = (artifact: OutFile & { entry: string }): ArtifactView => ({ entry: artifact.entry, file: artifact.file, path: artifact.path, bytes: artifact.bytes, at: artifact.at });

/** The artifacts of an entry as the views show it: an approval's inputs that some entry saved. */
export const inputArtifacts = (run: RunPaths, plan: Plan, path: string): ArtifactView[] => inputsOf(run, plan, path).flatMap((input) => (input.artifact ? [viewOf(input.artifact)] : []));

/** The artifacts of an entry, as its view shows them. */
export const entryArtifactViews = (run: RunPaths, path: string): ArtifactView[] => entryArtifacts(run, path).map(viewOf);

/** Every file the entries of the run saved, of every frame, in the order the entries handed them over. */
export function artifactsOf(run: RunPaths): ArtifactView[] {
  const all = entryPaths(run).flatMap((entry) => outFiles(run, entry).map((one) => viewOf({ ...one, entry })));
  return all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** A run id: letters, digits and dashes, so no id reaches outside runs/ (decision 78). */
const RUN_ID = /^[A-Za-z0-9-]+$/;

/** The paths of run `id`, or a Problem when there is no such run or the id has another character. */
function existing(home: HomePaths, id: string): RunPaths {
  const run = RUN_ID.test(id) ? runPaths(home, id) : undefined;
  if (!run || !readRecord(run)) throw new Problem(`There is no run ${id}.`);
  return run;
}

/** The artifacts of run `id`, as GET /runs/<id>/artifacts answers them. A run that does not exist is a Problem. */
export const runArtifacts = (home: HomePaths, id: string): ArtifactView[] => artifactsOf(existing(home, id));

/** An entry path: parts of <step>.<n>, a branch id or ~<name>, joined by /. */
const ENTRY = /^(?:[A-Za-z0-9_-]+(?:\.\d+)?|~[A-Za-z0-9_-]+)(?:\/(?:[A-Za-z0-9_-]+(?:\.\d+)?|~[A-Za-z0-9_-]+))*$/;

/**
 * The file `file` that the entry `entry` of run `id` saved, as GET /runs/<id>/artifact answers it.
 * The file is found by its name among the entry's saved files, so a name with .. or an absolute
 * path finds nothing. A run, an entry or a file that is not there is a Problem.
 */
export function readArtifact(home: HomePaths, id: string, query: ArtifactQuery): { path: string; data: Buffer } {
  const run = existing(home, id);
  if (!ENTRY.test(query.entry) || !readEntry(run, query.entry)) throw new Problem(`Run ${id} has no entry ${query.entry}.`);
  const found = readOutFile(run, query.entry, query.file);
  if (!found) throw new Problem(`The entry ${query.entry} of run ${id} saved no file ${query.file}.`);
  return found;
}
