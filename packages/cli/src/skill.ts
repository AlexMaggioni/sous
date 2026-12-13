// sous skill, carried from sous 0.2.0's skill.ts: the skill that tells an agent how to drive sous,
// in the skills folder of Claude Code and of Codex. install copies this package's skill/sous
// folder there, uninstall removes the copy, and status says what each place holds. A
// copy carries .sous.json with the version that wrote it, which is how sous knows the folder is its
// own, and how sous doctor knows the skill is current. A copy that sous 0.2.0 installed carries the
// mark too, so install puts this skill in its place (decision 106).

import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { joined, parse, Usage } from "./args.js";
import { skillFolders, VERSION } from "./home.js";
import { json, out } from "./show.js";
import type { Command } from "./runs.js";

/** The skill's name and its folder's, in the package and in each program's skills folder. */
const NAME = "sous";
/** The package's skill folder. src/ and dist/ both sit one folder below it. */
const SKILL = fileURLToPath(new URL(`../skill/${NAME}`, import.meta.url));

/** The file that marks a copy as one sous made: { version }. */
const MARK = ".sous.json";
/** The end of the cli package's skill folder. A link, or a chain of links, that ends so is one sous 0.1.0 or a person made to it. */
const TAIL = ["cli", "skill", NAME].join(sep);
type Program = "claude" | "codex";
const PROGRAMS: Array<{ id: Program; name: string }> = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
];

/** What one program's place for the skill holds. */
interface SkillPlace {
  program: Program;
  /** The program's name, as a person reads it. */
  name: string;
  place: string;
  /** nothing, a copy sous made, a link (or a chain of links) to a sous package's skill folder, or anything else. */
  held: "none" | "copy" | "link" | "other";
  /** The version that wrote the copy. */
  version?: string;
  /** Where the link's chain ends: the folder it reaches, or the last target sous can read when it is broken. */
  target?: string;
  /** A copy whose files are not the package's, or a link whose chain is broken. */
  stale: boolean;
}

/** A refusal the person fixes on the machine. It exits 1. */
class Blocked extends Error {}

/** The files of a folder, by their path from it, sorted, without the mark. */
function filesOf(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== MARK)
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

/** Whether `copy` holds the files of the package's skill folder, and no other. */
function sameFiles(copy: string): boolean {
  const names = filesOf(SKILL);
  if (names.join("\n") !== filesOf(copy).join("\n")) return false;
  return names.every((name) => readFileSync(join(SKILL, name)).equals(readFileSync(join(copy, name))));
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

/**
 * The target a link names, from the folder the link is really in, as the file system reads it. It
 * is undefined when the path is no link, or sous cannot read it, whatever the error.
 */
function hop(path: string): string | undefined {
  try {
    return lstatSync(path).isSymbolicLink() ? resolve(realpathSync(dirname(path)), readlinkSync(path)) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where the chain of links that starts at a link ends. That is the folder the file system resolves
 * it to, or, when it resolves nowhere, the last target it can read, which is gone.
 */
function chainEnd(link: string): { target: string; gone: boolean } {
  try {
    return { target: realpathSync(link), gone: false };
  } catch {
    const seen = new Set<string>();
    let target = link;
    for (let next = hop(target); next !== undefined && !seen.has(target); next = hop(target)) {
      seen.add(target);
      target = next;
    }
    return { target, gone: true };
  }
}

/** What the place of each program holds. */
function skillPlaces(): SkillPlace[] {
  const folders = skillFolders();
  return PROGRAMS.map(({ id, name }) => {
    const place = join(folders[id], NAME);
    const base = { program: id, name, place };
    let link: boolean;
    try {
      link = lstatSync(place).isSymbolicLink();
    } catch {
      return { ...base, held: "none", stale: false };
    }
    if (link) {
      const { target, gone } = chainEnd(place);
      if (!target.endsWith(sep + TAIL)) return { ...base, held: "other", stale: false };
      return { ...base, held: "link", target, stale: gone };
    }
    const version = markOf(place);
    if (version === undefined) return { ...base, held: "other", stale: false };
    return { ...base, held: "copy", version, stale: !sameFiles(place) };
  });
}

/** Removes what a place holds: the link itself, never a link further down its chain or the folder it ends at, or the copy. rmSync leaves a broken link there. */
function clear(one: SkillPlace): void {
  if (one.held === "link") unlinkSync(one.place);
  else rmSync(one.place, { recursive: true, force: true });
}

/**
 * A copy of the package's skill folder in each program's place, in place of an older copy or of a
 * link whose chain ends at a sous package's skill folder. A place that holds anything else refuses
 * before any write.
 * Each copy is built beside its place and moved in, so a session never reads half of one.
 */
function install(asJson: boolean): number {
  const places = skillPlaces();
  const blocked = places.filter((one) => one.held === "other").map((one) => one.place);
  if (blocked.length) throw new Blocked(`${joined(blocked)} ${blocked.length > 1 ? "hold" : "holds"} something sous did not put there. Move it aside, then run sous skill install again.`);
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
  if (asJson) {
    json({ version: VERSION, places: places.map(({ program, place, held, target }) => ({ program, place, replaced: held === "none" ? null : held, ...(target !== undefined ? { target } : {}) })) });
    return 0;
  }
  out(`The ${NAME} skill of sous ${VERSION} is installed:`);
  for (const one of places) out(`  ${one.name}: ${one.place}${one.held === "link" ? `, in place of a link to ${one.target}` : ""}`);
  out("A session that starts from now on loads it.");
  return 0;
}

/** Removes each copy and each link whose chain ends at a sous package's skill folder. Anything else stays, and is named. */
function uninstall(asJson: boolean): number {
  const places = skillPlaces();
  const ours = places.filter((one) => one.held === "copy" || one.held === "link");
  const removed = ours.map((one) => one.place);
  const kept = places.filter((one) => one.held === "other").map((one) => one.place);
  for (const one of ours) clear(one);
  if (asJson) {
    json({ removed, kept });
    return 0;
  }
  out(removed.length ? `The ${NAME} skill is removed from ${joined(removed)}.` : `No ${NAME} skill is installed.`);
  if (kept.length) out(`${joined(kept)} ${kept.length > 1 ? "hold" : "holds"} something sous did not put there, and ${kept.length > 1 ? "stay" : "stays"}.`);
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

/** What each program's place holds, and whether a copy is the skill of this sous. */
function status(asJson: boolean): number {
  const places = skillPlaces();
  if (asJson) {
    json({ version: VERSION, places: places.map(({ program, place, held, version, target, stale }) => ({ program, place, held, version: version ?? null, target: target ?? null, stale })) });
    return 0;
  }
  for (const one of places) out(`${one.name}: ${said(one)}`);
  return 0;
}

const ACTIONS: Record<string, (asJson: boolean) => number> = { install, uninstall, status };

/** skill install|uninstall|status [--json]. */
export const skill: Command = async (args) => {
  const parsed = parse(args, { json: false });
  const [action, ...more] = parsed.positionals;
  const run = action !== undefined && !more.length && Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!run) throw new Usage("skill takes install, uninstall or status.");
  return run(parsed.options.json === true);
};
