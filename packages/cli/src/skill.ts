// sous skill: the skill that tells an agent how to drive sous, in the skills folder of Claude Code
// and of Codex. install copies the package's skill/sous folder there, uninstall removes the copy,
// and status says what each place holds. A copy carries .sous.json with the version that wrote
// it, which is how sous knows the folder is its own. A copy cannot break when the package moves,
// as a link does when a Node version manager changes the global folder. It can fall behind the
// package after an upgrade, so staleNote names such a copy and `sous run` and `sous status` print it.

import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHarness } from "@sous-run/harnesses";
import { Problem } from "./errors.js";
import { VERSION } from "./home.js";

/** The package's skill folder. src/ and dist/ both sit one folder below it. */
const SKILL = fileURLToPath(new URL("../skill/sous", import.meta.url));

/** The file that marks a copy as one sous made: { version }. */
const MARK = ".sous.json";
/** The end of every sous package's skill folder. A link that ends so is one sous 0.1.0 or a person made to it. */
const TAIL = ["cli", "skill", "sous"].join(sep);
type Program = "claude" | "codex";
const PROGRAMS: Array<{ id: Program; name: string }> = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
];

/** What one program's place for the sous skill holds. */
interface SkillPlace {
  program: Program;
  /** The program's name, as a person reads it. */
  name: string;
  place: string;
  /** nothing, a copy sous made, a link to a sous package's skill folder, or anything else. */
  held: "none" | "copy" | "link" | "other";
  /** The version that wrote the copy. */
  version?: string;
  /** Where the link points. */
  target?: string;
  /** A copy whose files are not the package's, or a link whose folder is gone. */
  stale: boolean;
}

/** The files of a folder, by their path from it, sorted, without the mark. */
function filesOf(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== MARK)
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

/** Whether `copy` holds the files of the package's skill folder, and no other. */
function sameFiles(copy: string): boolean {
  const source = SKILL;
  const names = filesOf(source);
  if (names.join("\n") !== filesOf(copy).join("\n")) return false;
  return names.every((name) => readFileSync(join(source, name)).equals(readFileSync(join(copy, name))));
}

/** The version in a copy's mark, or undefined when the folder has no mark that reads. */
function markOf(place: string): string | undefined {
  try {
    const version = (JSON.parse(readFileSync(join(place, MARK), "utf8")) as { version?: unknown }).version;
    return typeof version === "string" ? version : undefined;
  } catch {
    return undefined;
  }
}

/** What the place of each program holds. The harnesses read where each program looks for skills. */
function skillPlaces(): SkillPlace[] {
  return PROGRAMS.map(({ id, name }) => {
    const place = join(createHarness(id).places().skills, "sous");
    const base = { program: id, name, place };
    let link: boolean;
    try {
      link = lstatSync(place).isSymbolicLink();
    } catch {
      return { ...base, held: "none", stale: false };
    }
    if (link) {
      const target = resolve(dirname(place), readlinkSync(place));
      if (!target.endsWith(sep + TAIL)) return { ...base, held: "other", stale: false };
      return { ...base, held: "link", target, stale: !existsSync(target) };
    }
    const version = markOf(place);
    if (version === undefined) return { ...base, held: "other", stale: false };
    return { ...base, held: "copy", version, stale: !sameFiles(place) };
  });
}

/** Removes what a place holds: the link itself, never the folder it points at, or the copy. rmSync leaves a broken link there. */
function clear(one: SkillPlace): void {
  if (one.held === "link") unlinkSync(one.place);
  else rmSync(one.place, { recursive: true, force: true });
}

/** "a", "a and b", or "a, b and c". */
const listed = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/**
 * sous skill install: a copy of the package's skill folder in each program's place, in place of
 * an older copy or of a link to a sous package's skill folder. A place that holds anything else
 * throws a Problem before any write. Each copy is built beside its place and moved in, so a
 * session never reads half of one.
 */
export function installSkill(json: boolean, out: (text: string) => void): number {
  const places = skillPlaces();
  const blocked = places.filter((one) => one.held === "other").map((one) => one.place);
  if (blocked.length) throw new Problem(`${listed(blocked)} ${blocked.length > 1 ? "hold" : "holds"} something sous did not put there. Move it aside, then run sous skill install again.`);
  for (const one of places) {
    const { place } = one;
    const fresh = `${place}.new-${process.pid}`;
    mkdirSync(dirname(place), { recursive: true });
    rmSync(fresh, { recursive: true, force: true });
    cpSync(SKILL, fresh, { recursive: true });
    writeFileSync(join(fresh, MARK), `${JSON.stringify({ version: VERSION })}\n`);
    clear(one);
    renameSync(fresh, place);
  }
  if (json) {
    out(JSON.stringify({ version: VERSION, places: places.map(({ program, place, held, target }) => ({ program, place, replaced: held === "none" ? null : held, ...(target !== undefined ? { target } : {}) })) }, null, 2));
    return 0;
  }
  out(`The sous skill of sous ${VERSION} is installed:`);
  for (const one of places) out(`  ${one.name}: ${one.place}${one.held === "link" ? `, in place of a link to ${one.target}` : ""}`);
  out("A session that starts from now on loads it.");
  return 0;
}

/** sous skill uninstall: removes each copy and each link to a sous package's skill folder. Anything else stays, and is named. */
export function uninstallSkill(json: boolean, out: (text: string) => void): number {
  const places = skillPlaces();
  const ours = places.filter((one) => one.held === "copy" || one.held === "link");
  const removed = ours.map((one) => one.place);
  const kept = places.filter((one) => one.held === "other").map((one) => one.place);
  for (const one of ours) clear(one);
  if (json) {
    out(JSON.stringify({ removed, kept }, null, 2));
    return 0;
  }
  out(removed.length ? `The sous skill is removed from ${listed(removed)}.` : "No sous skill is installed.");
  if (kept.length) out(`${listed(kept)} ${kept.length > 1 ? "hold" : "holds"} something sous did not put there, and ${kept.length > 1 ? "stay" : "stays"}.`);
  return 0;
}

const UPDATE = "Run sous skill install to update it.";

/** What status says of one place. */
function said(one: SkillPlace): string {
  if (one.held === "none") return `none, it would be ${one.place}`;
  if (one.held === "other") return `${one.place} holds something sous did not put there`;
  if (one.held === "link") return `${one.place}, a link to ${one.target}${one.stale ? `, which is gone. ${UPDATE}` : ""}`;
  return `${one.place}, from sous ${one.version}${one.stale ? `, and not the skill of this sous, ${VERSION}. ${UPDATE}` : ""}`;
}

/** sous skill status: what each program's place holds, and whether a copy is the skill of this sous. */
export function skillStatus(json: boolean, out: (text: string) => void): number {
  const places = skillPlaces();
  if (json) {
    out(JSON.stringify({ version: VERSION, places: places.map(({ program, place, held, version, target, stale }) => ({ program, place, held, version: version ?? null, target: target ?? null, stale })) }, null, 2));
    return 0;
  }
  for (const one of places) out(`${one.name}: ${said(one)}`);
  return 0;
}

/** The line that names each stale place, or undefined when none is. A place that cannot be read gives none. */
export function staleNote(): string | undefined {
  try {
    const stale = skillPlaces()
      .filter((one) => one.stale)
      .map((one) => one.place);
    return stale.length ? `The sous skill at ${listed(stale)} is not the skill of this sous, ${VERSION}. ${UPDATE}` : undefined;
  } catch {
    return undefined;
  }
}
