// The architecture, as a test.
//
// It runs none of the app. It reads the source and checks the packages, what each file imports,
// and where a few ideas live, against the tables below. A package's tests reach another package
// only through its entries, as its callers do. The tables are the architecture. Change
// them in a commit of their own, and never to turn a red test green. When a rule fails, move the
// code to the place that owns it.
//
// Each rule starts with the places that break it today, in BREAKS. That list can only shrink. The
// test fails when a new break appears, and when a listed break is already gone, so the list stays
// true. The refactor is done when every list is empty.
//
// ARCH_PRINT=1 node --test test/architecture.test.mjs prints the breaks found now.

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ts = createRequire(import.meta.url)("typescript");

// ── The tables ──────────────────────────────────────────────────────────────────────────────────

/** Our npm scope. The npm org "sous" belongs to someone else, so the packages publish under
 *  @sous-run. The fork's scope, @automatalabs, must be gone. */
const SCOPE = "@sous-run";

/** The only packages. cli is the sous command, which calls the server through the sdk and runs
 *  the server in sous serve. engine is the engine of workflows made of steps, with its server.
 *  harnesses runs a session on Claude Code or Codex. sdk holds the types of the server's API and
 *  its client. triggers turns outside events into runs, through the server's API only. dispatcher
 *  decides which run begins when, under caps, and knows runs only as ids with groups. connector
 *  holds the protocol a connector program speaks, and the helper to write one. Each connector-*
 *  package is a connector program for one service. view is the page the server sends, which
 *  reads the runs through the sdk. */
const PACKAGES = [
  "cli",
  "connector",
  "connector-clickup",
  "connector-github",
  "connector-gitlab",
  "connector-jira",
  "connector-linear",
  "dispatcher",
  "engine",
  "harnesses",
  "sdk",
  "triggers",
  "view",
];

/** Old folder names of the table's packages, while the refactor moves them. Empty at the end. */
const OLD_NAMES = {};

/**
 * What each package may import besides node's own modules and its own files. Ours are named
 * without the scope. engine reaches the programs only through the harnesses' public entry, and
 * the harnesses and sdk import nothing of ours. `names` lists the only names a package may
 * import from one of ours. A package of ours is imported by its name, or by a subpath its
 * package.json exports.
 */
const MAY_IMPORT = {
  // cli calls the server through the sdk's client. It imports from engine only serve, to run the
  // server in sous serve, and what serve takes and gives. It gives serve the triggers part.
  cli: {
    ours: ["sdk", "engine", "triggers"],
    outside: [],
    names: { engine: ["serve", "homePaths", "ServeOptions", "Served", "ServerFile", "HomePaths"] },
  },
  // engine takes the types of its API from sdk, and its queue and caps from dispatcher.
  engine: { ours: ["dispatcher", "harnesses", "sdk"], outside: ["yaml", "smol-toml"] },
  // connector imports nothing at all. A connector program depends on it alone, so it never
  // learns sous's internals, and the protocol cannot change with them.
  connector: { ours: [], outside: [] },
  // A first-party connector speaks one service, with the helper and the kit of connector alone.
  // It uses node's fetch and crypto, so it needs no outside library.
  "connector-clickup": { ours: ["connector"], outside: [] },
  "connector-github": { ours: ["connector"], outside: [] },
  "connector-gitlab": { ours: ["connector"], outside: [] },
  "connector-jira": { ours: ["connector"], outside: [] },
  "connector-linear": { ours: ["connector"], outside: [] },
  // dispatcher imports nothing at all, so it cannot know what a run, a project or a trigger is.
  dispatcher: { ours: [], outside: [] },
  harnesses: { ours: [], outside: ["@anthropic-ai/claude-agent-sdk", "typebox", "yaml", "smol-toml"] },
  sdk: { ours: [], outside: [] },
  // triggers reaches the engine only through the server's API, with the sdk's client. It never
  // imports the engine. It takes the protocol's types and checks from connector, to run
  // connector programs and check what they answer.
  triggers: { ours: ["connector", "sdk"], outside: ["yaml"] },
  // view takes the contract of the server's API and its client from sdk.
  view: {
    ours: ["sdk"],
    outside: [
      "react", "react-dom", "@tanstack/react-router", "@tanstack/react-query", "@base-ui/react",
      "@xyflow/react", "cmdk", "react-markdown", "remark-gfm",
      "@fontsource/ibm-plex-sans", "@fontsource/ibm-plex-mono", "@fontsource-variable/newsreader",
    ],
  },
};

/** No file of any package imports these. */
const NEVER_IMPORT = ["@agentclientprotocol/", "@zed-industries/", "@automatalabs/", "@openai/codex-sdk", "@openai/codex"];

/** One folder per harness adapter in packages/harnesses/src. An adapter never imports another. */
const HARNESSES = ["claude", "codex"];

/**
 * Each package's test script runs through this file. It gives the tests a temporary home and
 * temporary login folders, and removes the Claude token.
 */
const TEST_RUNNER = "test/with-temp-home.mjs";

/** A test file of a package. */
const TEST_FILE = /\.test\.(ts|tsx|mts|cts|js|mjs|cjs)$/;

/** The tests every adapter passes against a fake program. It names each adapter. */
const CONTRACT_TEST = "packages/harnesses/test/contract.test.ts";

/**
 * One home per idea. A source file outside the home that matches the pattern is a break.
 * Tests are not checked.
 */
const HOMES = [
  {
    idea: "making a git worktree",
    pattern: /["'`]worktree["'`]\s*,\s*["'`]add["'`]|worktree add/,
    home: ["packages/engine/src/place.ts"],
  },
  {
    // cli may not import the harnesses, so its home.ts finds the folders each program loads
    // skills from for sous skill, as the harnesses do.
    idea: "naming a program's login or folder variable",
    pattern: /\b(CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CONFIG_DIR|CODEX_HOME)\b/,
    home: ["packages/harnesses/src/claude/", "packages/harnesses/src/codex/", "packages/cli/src/home.ts"],
  },
  {
    idea: "starting codex",
    pattern: /app-server/,
    home: ["packages/harnesses/src/codex/"],
  },
  {
    idea: "importing the Claude Agent SDK",
    pattern: /from\s+["'`]@anthropic-ai\/claude-agent-sdk|import\(\s*["'`]@anthropic-ai\/claude-agent-sdk/,
    home: ["packages/harnesses/src/claude/"],
  },
  {
    // Only dispatch.ts creates the dispatcher, so every start of a worker passes its caps.
    idea: "importing the dispatcher",
    pattern: /@sous-run\/dispatcher/,
    home: ["packages/engine/src/dispatch.ts"],
  },
  {
    // worker-entry.ts is the worker itself, and names its own file.
    idea: "starting a run's worker",
    pattern: /startWorker\(|worker-entry/,
    home: ["packages/engine/src/dispatch.ts", "packages/engine/src/worker-entry.ts"],
  },
  {
    idea: "finding the user's home folder",
    pattern: /\bhomedir\(/,
    home: [
      "packages/cli/src/home.ts",
      "packages/engine/src/home.ts",
      "packages/sdk/src/node.ts",
      "packages/triggers/src/home.ts",
      "packages/harnesses/src/lookup.ts",
      "packages/harnesses/src/claude/program.ts",
      "packages/harnesses/src/codex/program.ts",
    ],
  },
  {
    // The rest of the code takes its settings as arguments. A connector program gets its secrets
    // in its environment, and the connector's helper.ts reads them there. The kit's program.ts
    // passes PATH, HOME, TMPDIR and LANG on to the program it runs.
    idea: "reading the environment",
    pattern: /\bprocess\.env\b/,
    home: [
      "packages/cli/src/home.ts",
      "packages/connector/src/helper.ts",
      "packages/connector/src/kit/program.ts",
      "packages/engine/src/home.ts",
      "packages/sdk/src/node.ts",
      "packages/triggers/src/home.ts",
      "packages/harnesses/src/types.ts",
      "packages/harnesses/src/lookup.ts",
      "packages/harnesses/src/claude/program.ts",
      "packages/harnesses/src/codex/program.ts",
    ],
  },
];

/** A package listed here exports only what its callers import, together. The harnesses export
 *  only what engine calls. */
const CALLERS = { harnesses: ["engine"] };

/** The node modules that touch the machine: files, processes, the system, the network and vm. */
const MACHINE = /^(node:)?(fs|fs\/promises|child_process|os|vm|net|http|https|worker_threads)$/;

/**
 * The only source files that import a MACHINE module. Every other file is pure, so a new file
 * starts pure until a commit adds it here.
 */
const TOUCHES_MACHINE = [
  "packages/harnesses/src/claude/program.ts",
  "packages/harnesses/src/codex/program.ts",
  "packages/harnesses/src/codex/rpc.ts",
  "packages/harnesses/src/codex/run.ts",
  "packages/harnesses/src/lookup.ts",
  "packages/cli/src/home.ts",
  "packages/cli/src/join.ts",
  "packages/cli/src/runs.ts",
  "packages/cli/src/serve.ts",
  "packages/cli/src/skill.ts",
  "packages/cli/src/triggers.ts",
  "packages/connector/src/kit/folder.ts",
  "packages/connector/src/kit/program.ts",
  "packages/connector/src/kit/replay.ts",
  "packages/engine/src/endpoint.ts",
  "packages/engine/src/entries.ts",
  "packages/engine/src/env.ts",
  "packages/engine/src/events.ts",
  "packages/engine/src/home.ts",
  "packages/engine/src/lock.ts",
  "packages/engine/src/agents.ts",
  "packages/engine/src/project.ts",
  "packages/engine/src/place.ts",
  "packages/engine/src/remote.ts",
  "packages/engine/src/runs.ts",
  "packages/engine/src/scripts.ts",
  "packages/engine/src/store.ts",
  "packages/engine/src/catalog.ts",
  "packages/engine/src/doctor.ts",
  "packages/engine/src/init.ts",
  "packages/engine/src/join.ts",
  "packages/engine/src/notify.ts",
  "packages/engine/src/server.ts",
  "packages/sdk/src/node.ts",
  "packages/triggers/src/connector-entry.ts",
  "packages/triggers/src/home.ts",
  "packages/triggers/src/install.ts",
  "packages/triggers/src/projects.ts",
  "packages/triggers/src/runner.ts",
  "packages/triggers/src/store.ts",
];

/**
 * Files that never reach certain files of their package at run time, through their own imports
 * or through the files they import. Importing a type is fine. A path that ends in "/" names a
 * folder. `except` names files of `never` that may be reached.
 */
const NEVER_REACH = [];

/**
 * Size caps. A source file has at most FILE_LINES lines and a function at most FUNCTION_LINES,
 * other than the ones LINE_CAPS lists with a cap of their own. A function runs from its first line
 * to its last, the functions inside it included, as an editor shows it. An unnamed function counts
 * under the name of the function or variable that holds it. A key is a file, or a file and a
 * function's name.
 *
 * A listed cap only goes down. The test fails when its file or function is SLACK lines under it,
 * and says to lower it.
 */
const FILE_LINES = 850;
const FUNCTION_LINES = 250;
const SLACK = 50;
const LINE_CAPS = {};

/** The README whose "Inside" table names each top-level file and folder of the package's src. */
const INSIDE = { readme: "packages/cli/README.md", src: "packages/cli/src" };

// ── The breaks of today. They can only go. ──────────────────────────────────────────────────────

const BREAKS = {
  packages: [],
  imports: [],
  cycles: [],
  // Ticket 9 of the triggers build moves each start of a worker into dispatch.ts.
  homes: [
    "starting a run's worker, in packages/engine/src/control.ts",
    "starting a run's worker, in packages/engine/src/runs.ts",
  ],
  reach: [],
  // The harnesses entry exports the types of Harness's methods and of createHarness's arguments. The
  // engine names three, createHarness, Harness and McpServer, and uses the rest without naming them.
  exports: { "harnesses exports names engine never imports": 11 },
  contract: [],
  tests: [],
  scripts: [],
  // Exported values that nothing imports.
  unused: [],
  // Exported values that only the package's tests import, past the interface of their module.
  forTests: [
    "packages/harnesses/src/tools.ts: matches",
  ],
};

// ── Reading the source ──────────────────────────────────────────────────────────────────────────

const SOURCE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
const SKIP = new Set(["node_modules", "dist", "generated", "build", "coverage"]);

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (SOURCE.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

const rel = (path) => relative(ROOT, path).split(sep).join("/");

function packageDirs() {
  return readdirSync(join(ROOT, "packages")).filter((name) => existsSync(join(ROOT, "packages", name, "package.json")));
}

/** The table name of a package folder, or undefined for a package that must go. */
function role(dir) {
  if (PACKAGES.includes(dir)) return dir;
  return OLD_NAMES[dir];
}

/**
 * Imports of one file: the specifier, the names it takes, and whether it takes only types, read
 * from the parsed file.
 */
const sources = new Map();
/** The parsed source of a file, read once. */
function sourceOf(file) {
  if (!sources.has(file)) sources.set(file, ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));
  return sources.get(file);
}

const imported = new Map();
function importsOf(file) {
  if (!imported.has(file)) imported.set(file, readImports(file));
  return imported.get(file);
}

function readImports(file) {
  const source = sourceOf(file);
  const found = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const names = [];
      let star = false;
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      if (clause?.name) names.push("default");
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const el of bindings.elements) names.push((el.propertyName ?? el.name).text);
      if (bindings && ts.isNamespaceImport(bindings)) star = true;
      if (ts.isExportDeclaration(node)) {
        if (node.exportClause && ts.isNamedExports(node.exportClause)) for (const el of node.exportClause.elements) names.push((el.propertyName ?? el.name).text);
        else star = true;
      }
      const elements = (bindings && ts.isNamedImports(bindings) ? bindings.elements : undefined)
        ?? (node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements : undefined);
      const typeOnly = Boolean(clause?.isTypeOnly || (ts.isExportDeclaration(node) && node.isTypeOnly)
        || (!clause?.name && elements?.length && elements.every((el) => el.isTypeOnly)));
      found.push({ spec: node.moduleSpecifier.text, names, star, typeOnly });
    } else if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) {
        found.push({ spec: node.arguments[0].text, names: [], star: true });
      }
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      found.push({ spec: node.moduleReference.expression.text, names: [], star: true });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const BUILTIN = new Set(builtinModules);

/** The npm package of a specifier: "@a/b/c" is "@a/b", "x/y" is "x". */
function npmName(spec) {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** Whether our package `ours` exports the subpath of `spec`, such as ./node of @sous-run/sdk/node. */
function exportsSubpath(ours, spec) {
  const file = join(ROOT, "packages", ours, "package.json");
  if (!existsSync(file)) return false;
  const exports = JSON.parse(readFileSync(file, "utf8")).exports ?? {};
  return Object.hasOwn(exports, `./${spec.split("/").slice(2).join("/")}`);
}

/** Our package a specifier names, without the scope, or undefined. */
function oursName(spec) {
  const match = /^@(sous-run|automatalabs)\/([^/]+)/.exec(spec);
  if (!match) return undefined;
  const name = match[2];
  if (name === "workflow-engine") return "engine";
  return name;
}

function collect() {
  const dirs = packageDirs();
  const files = [];
  const tests = [];
  for (const dir of dirs) {
    for (const file of walk(join(ROOT, "packages", dir, "src"))) files.push({ dir, role: role(dir), file, path: rel(file) });
    for (const file of walk(join(ROOT, "packages", dir, "test"))) tests.push({ dir, file, path: rel(file) });
  }
  return { dirs, files, tests };
}

// ── The rules ───────────────────────────────────────────────────────────────────────────────────

function packageBreaks({ dirs }) {
  const found = [];
  for (const dir of dirs) if (!PACKAGES.includes(dir)) found.push(OLD_NAMES[dir] ? `${dir} is still named for ${OLD_NAMES[dir]}` : `${dir} must go`);
  for (const name of PACKAGES) if (!dirs.includes(name)) found.push(`${name} is missing`);
  for (const dir of dirs) {
    const pkg = JSON.parse(readFileSync(join(ROOT, "packages", dir, "package.json"), "utf8"));
    if (role(dir) && pkg.name !== `${SCOPE}/${role(dir)}`) found.push(`${dir} is published as ${pkg.name}`);
  }
  return found;
}

function importBreaks({ files, dirs, tests }) {
  const found = new Set();
  for (const { dir, role: name, file, path } of files) {
    for (const { spec, names, star } of importsOf(file)) {
      for (const never of NEVER_IMPORT) {
        if (spec === never || spec.startsWith(never.endsWith("/") ? never : `${never}/`)) found.add(`${dir} imports ${never.endsWith("/") ? `${never}*` : never}`);
      }
      if (!name) continue;
      if (spec.startsWith(".")) {
        const target = resolve(dirname(file), spec);
        const own = join(ROOT, "packages", dir);
        if (!target.startsWith(own + sep)) found.add(`${path} reaches outside its package with ${spec}`);
        if (name === "harnesses") {
          const from = /^packages\/harnesses\/src\/([^/]+)\//.exec(path)?.[1];
          const to = /^packages\/harnesses\/src\/([^/]+)\//.exec(rel(target))?.[1];
          if (from && to && from !== to && HARNESSES.includes(from) && HARNESSES.includes(to)) found.add(`${path} is the ${from} adapter and imports the ${to} adapter`);
        }
        continue;
      }
      if (spec.startsWith("node:") || BUILTIN.has(npmName(spec))) continue;
      const ours = oursName(spec);
      if (ours) {
        if (ours === name) continue;
        const only = MAY_IMPORT[name].names?.[ours];
        if (!MAY_IMPORT[name].ours.includes(ours)) found.add(`${name} imports ${ours}`);
        else if (spec.split("/").length > 2 && !exportsSubpath(ours, spec)) found.add(`${name} imports ${spec}, past the public entry`);
        else if (only && star) found.add(`${path} imports all of ${spec}`);
        else if (only) for (const one of names.filter((n) => !only.includes(n))) found.add(`${name} imports ${one} from ${ours}`);
        continue;
      }
      if (!MAY_IMPORT[name].outside.includes(npmName(spec))) found.add(`${name} imports ${npmName(spec)}`);
    }
  }
  // A test takes another package's parts from its entries, never by a path into that package's
  // src or dist.
  for (const { dir, file, path } of tests) {
    for (const { spec } of importsOf(file)) {
      if (spec.startsWith(".") && !resolve(dirname(file), spec).startsWith(join(ROOT, "packages", dir) + sep)) found.add(`${path} reaches outside its package with ${spec}`);
    }
  }
  for (const dir of dirs) {
    const name = role(dir);
    if (!name) continue;
    const pkg = JSON.parse(readFileSync(join(ROOT, "packages", dir, "package.json"), "utf8"));
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      const ours = oursName(dep);
      const allowed = ours ? ours === name || MAY_IMPORT[name].ours.includes(ours) : MAY_IMPORT[name].outside.includes(dep);
      if (!allowed) found.add(`${name} depends on ${ours ?? dep}`);
    }
  }
  return [...found].sort();
}

function homeBreaks({ files }) {
  const found = new Set();
  for (const { dir, role: name, file, path } of files) {
    const text = readFileSync(file, "utf8");
    for (const { idea, pattern, home } of HOMES) {
      if (!pattern.test(text)) continue;
      if (home.some((place) => (place.endsWith("/") ? path.startsWith(place) : path === place))) continue;
      found.add(name ? `${idea}, in ${path}` : `${idea}, in packages/${dir}`);
    }
  }
  return [...found].sort();
}

/** Whether a path is one of the places, where a place that ends in "/" is a folder. */
const within = (path, places) => places.some((place) => (place.endsWith("/") ? path.startsWith(place) : path === place));

/** The source files a file imports at run time: every import of ours that is not type-only. */
function runTimeImports(file, known) {
  const out = [];
  for (const { spec, typeOnly } of importsOf(file)) {
    if (typeOnly || !spec.startsWith(".")) continue;
    const target = rel(resolve(dirname(file), spec)).replace(/\.js$/, ".ts");
    if (known.has(target)) out.push(target);
  }
  return out;
}

function reachBreaks({ files }) {
  const found = new Set();
  const known = new Map(files.map(({ file, path }) => [path, file]));
  for (const { from, never, except = [] } of NEVER_REACH) {
    const starts = [...known.keys()].filter((path) => within(path, from));
    for (const start of starts) {
      // Each file this one reaches at run time, and the file that imports it on the way.
      const importer = new Map([[start, undefined]]);
      const queue = [start];
      while (queue.length) {
        const path = queue.shift();
        for (const target of runTimeImports(known.get(path), known)) {
          if (importer.has(target)) continue;
          importer.set(target, path);
          if (within(target, never) && !within(target, except)) {
            found.add(path === start ? `${start} imports ${target}` : `${start} reaches ${target} through ${path}`);
          } else if (!within(target, from)) {
            // A file of `from` is a start of its own, so its breaks show once, under its name.
            queue.push(target);
          }
        }
      }
    }
  }
  return [...found].sort();
}

/**
 * Each loop of run-time imports between source files, from its first file in sort order. A
 * dynamic import counts, as it does for the reach rule.
 */
function cycleBreaks({ files }) {
  const known = new Map(files.map(({ file, path }) => [path, file]));
  const found = new Set();
  const done = new Set();
  const stack = [];
  const visit = (path) => {
    stack.push(path);
    for (const target of runTimeImports(known.get(path), known)) {
      const at = stack.indexOf(target);
      if (at >= 0) {
        const loop = stack.slice(at);
        const first = loop.indexOf([...loop].sort()[0]);
        found.add([...loop.slice(first), ...loop.slice(0, first), loop[first]].join(" imports "));
      } else if (!done.has(target)) visit(target);
    }
    stack.pop();
    done.add(path);
  };
  for (const path of [...known.keys()].sort()) if (!done.has(path)) visit(path);
  return [...found].sort();
}

/** Each file that imports a MACHINE module and is not listed, and each listed file that does not. */
function machineBreaks({ files }) {
  const found = [];
  const paths = new Set(files.map(({ path }) => path));
  for (const { file, path } of files) {
    const touched = [...new Set(importsOf(file).map(({ spec }) => spec).filter((spec) => MACHINE.test(spec)))];
    const listed = TOUCHES_MACHINE.includes(path);
    if (touched.length && !listed) found.push(`${path} imports ${touched.join(", ")}. Keep it pure, or add it to TOUCHES_MACHINE in a commit of its own.`);
    if (!touched.length && listed) found.push(`${path} is pure now. Remove it from TOUCHES_MACHINE.`);
  }
  for (const path of TOUCHES_MACHINE) if (!paths.has(path)) found.push(`${path} is gone. Remove it from TOUCHES_MACHINE.`);
  return found.sort();
}

/** One type-checked program per package, from its public entry. */
const programs = new Map();
function programOf(dir) {
  if (!programs.has(dir)) {
    const roots = [join(ROOT, "packages", dir, "src", "index.ts")];
    programs.set(dir, ts.createProgram(roots.filter((root) => existsSync(root)), { allowJs: false, noEmit: true, skipLibCheck: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, target: ts.ScriptTarget.ES2022 }));
  }
  return programs.get(dir);
}

/** Each exported name of a package's public entry, read by the type checker. */
function exportedNames(dir) {
  const entry = join(ROOT, "packages", dir, "src", "index.ts");
  if (!existsSync(entry)) return [];
  const program = programOf(dir);
  const checker = program.getTypeChecker();
  const symbol = checker.getSymbolAtLocation(program.getSourceFile(entry));
  return symbol ? checker.getExportsOfModule(symbol).map((s) => s.getName()).sort() : [];
}

function exportBreaks({ files, dirs }) {
  const found = {};
  for (const [pkg, callers] of Object.entries(CALLERS)) {
    const dir = dirs.find((d) => role(d) === pkg);
    if (!dir) continue;
    const used = new Set();
    const star = new Set();
    for (const f of files) {
      if (!callers.includes(f.role)) continue;
      for (const { spec, names, star: all } of importsOf(f.file)) {
        if (oursName(spec) !== pkg) continue;
        names.forEach((n) => used.add(n));
        if (all) star.add(f.role);
      }
    }
    const unused = star.size ? [] : exportedNames(dir).filter((n) => !used.has(n));
    for (const caller of star) found[`${caller} imports all of ${pkg} at once`] = 1;
    const who = callers.length === 1 ? `${callers[0]} never imports` : `${callers.slice(0, -1).join(", ")} and ${callers.at(-1)} never import`;
    if (unused.length) found[`${pkg} exports names ${who}`] = unused.length;
  }
  return found;
}

function contractBreaks() {
  const found = [];
  const src = join(ROOT, "packages", "harnesses", "src");
  const adapters = existsSync(src) ? readdirSync(src).filter((n) => statSync(join(src, n)).isDirectory()) : [];
  for (const name of HARNESSES) if (!adapters.includes(name)) found.push(`the ${name} adapter is missing`);
  for (const name of adapters) if (!HARNESSES.includes(name) && name !== "shared") found.push(`${name} is an adapter the table doesn't list`);
  const contract = join(ROOT, CONTRACT_TEST);
  if (!existsSync(contract)) found.push(`${CONTRACT_TEST} is missing`);
  else {
    const text = readFileSync(contract, "utf8");
    for (const name of HARNESSES) if (!new RegExp(`["'\`]${name}["'\`]`).test(text)) found.push(`the contract test doesn't run the ${name} adapter`);
  }
  return found;
}

/**
 * A test file whose imports are all types, or all outside the code it tests, can run none of that
 * code. It needs a run-time import of its package's own src or of one of our packages.
 */
function testBreaks({ tests }) {
  const found = [];
  for (const { dir, file, path } of tests) {
    if (!TEST_FILE.test(path)) continue;
    const own = join(ROOT, "packages", dir, "src") + sep;
    const runs = importsOf(file).some(({ spec, typeOnly }) => !typeOnly && (oursName(spec) || (spec.startsWith(".") && resolve(dirname(file), spec).startsWith(own))));
    if (!runs) found.push(`${path} imports no run-time value of the code it tests`);
  }
  return found.sort();
}

/** The name a function goes by: its own, its variable's or its property's, with its class. */
function functionName(node) {
  const holder = node.parent;
  const named = node.name ?? (holder && (ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder) || ts.isPropertyDeclaration(holder)) ? holder.name : undefined);
  const name = ts.isConstructorDeclaration(node) ? "constructor" : named?.getText();
  if (!name) return undefined;
  const member = ts.isClassLike(holder) ? holder : ts.isPropertyDeclaration(holder) && ts.isClassLike(holder.parent) ? holder.parent : undefined;
  return member?.name ? `${member.name.text}.${name}` : name;
}

/** The lines of each source file, and of each function by its name, the longest of a name. */
function lineCounts({ files }) {
  const counts = new Map();
  for (const { file, path } of files) {
    const source = sourceOf(file);
    const lineOf = (pos) => source.getLineAndCharacterOfPosition(pos).line;
    counts.set(path, lineOf(source.end) + (source.text.endsWith("\n") ? 0 : 1));
    const visit = (node, owner) => {
      let name = owner;
      if (ts.isFunctionLike(node) && node.body) {
        name = functionName(node) ?? owner ?? "(unnamed function)";
        const key = `${path}: ${name}`;
        counts.set(key, Math.max(counts.get(key) ?? 0, lineOf(node.end) - lineOf(node.getStart()) + 1));
      }
      ts.forEachChild(node, (child) => visit(child, name));
    };
    visit(source, undefined);
  }
  return counts;
}

/** Each file or function over its cap, and each listed cap that is SLACK lines too high. */
function sizeBreaks(counts) {
  const found = [];
  for (const [key, lines] of counts) {
    const cap = LINE_CAPS[key] ?? (key.includes(": ") ? FUNCTION_LINES : FILE_LINES);
    if (lines > cap) found.push(`${key} has ${lines} lines, more than its cap of ${cap}. Split it.`);
  }
  for (const [key, cap] of Object.entries(LINE_CAPS)) {
    const lines = counts.get(key);
    const general = key.includes(": ") ? FUNCTION_LINES : FILE_LINES;
    if (lines === undefined) found.push(`${key} is gone. Remove it from LINE_CAPS.`);
    else if (lines <= general) found.push(`${key} has ${lines} lines, within the cap of ${general} for all. Remove it from LINE_CAPS.`);
    else if (lines <= cap - SLACK) found.push(`${key} has ${lines} lines, ${cap - lines} under its cap of ${cap}. Lower it to ${lines}.`);
  }
  return found.sort();
}

/** A package's entries, from the exports and the bin of its package.json, as source paths. */
function entriesOf(dir) {
  const pkg = JSON.parse(readFileSync(join(ROOT, "packages", dir, "package.json"), "utf8"));
  const targets = [...Object.values(pkg.exports ?? {}), ...Object.values(typeof pkg.bin === "string" ? [pkg.bin] : pkg.bin ?? {}), pkg.main];
  return targets
    .map((target) => (typeof target === "object" && target ? target.types ?? target.import : target))
    .filter(Boolean)
    .map((target) => `packages/${dir}/${target.replace(/^\.\//, "").replace(/^dist\//, "src/").replace(/\.js$/, ".ts")}`);
}

/** The values a file exports by name: functions, classes, variables and enums. Types are left out. */
function exportedValues(file) {
  const names = [];
  for (const node of sourceOf(file).statements) {
    const flags = ts.getCombinedModifierFlags(node);
    if (ts.isExportAssignment(node)) names.push("default");
    if (!(flags & ts.ModifierFlags.Export) || flags & ts.ModifierFlags.Ambient) continue;
    if (flags & ts.ModifierFlags.Default) names.push("default");
    else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) names.push(node.name.text);
    else if (ts.isVariableStatement(node)) {
      const bind = (name) => (ts.isIdentifier(name) ? names.push(name.text) : name.elements.forEach((el) => el.name && bind(el.name)));
      for (const declaration of node.declarationList.declarations) bind(declaration.name);
    }
  }
  return [...new Set(names)];
}

/**
 * Each exported value of a source file that is not an entry, with no importer in the source of
 * its package: `unused` when nothing imports it, `forTests` when only the package's tests do. A
 * type-only import counts. Types are not checked, since a type that only a signature uses is often
 * fine. Run knip by hand for those.
 */
function unusedExportBreaks({ files, tests, dirs }) {
  const known = new Set(files.map(({ path }) => path));
  const entries = new Set(dirs.flatMap(entriesOf));
  // For each source file, the names imported from it by source and by tests. "*" is every name.
  const takers = { source: new Map(), tests: new Map() };
  for (const [kind, list] of [["source", files], ["tests", tests]]) {
    for (const { file } of list) {
      for (const { spec, names, star } of importsOf(file)) {
        if (!spec.startsWith(".")) continue;
        const target = rel(resolve(dirname(file), spec)).replace(/\.js$/, ".ts");
        if (!known.has(target)) continue;
        if (!takers[kind].has(target)) takers[kind].set(target, new Set());
        for (const name of star ? ["*"] : names) takers[kind].get(target).add(name);
      }
    }
  }
  const takes = (kind, path, name) => takers[kind].get(path)?.has(name) || takers[kind].get(path)?.has("*");
  const unused = [];
  const forTests = [];
  for (const { file, path } of files) {
    if (entries.has(path)) continue;
    for (const name of exportedValues(file)) {
      if (takes("source", path, name)) continue;
      (takes("tests", path, name) ? forTests : unused).push(`${path}: ${name}`);
    }
  }
  return { unused: unused.sort(), forTests: forTests.sort() };
}

function scriptBreaks({ dirs }) {
  const found = [];
  if (!existsSync(join(ROOT, TEST_RUNNER))) found.push(`${TEST_RUNNER} is missing`);
  for (const dir of dirs) {
    const script = JSON.parse(readFileSync(join(ROOT, "packages", dir, "package.json"), "utf8")).scripts?.test ?? "";
    if (!script.split(" ").includes(`../../${TEST_RUNNER}`)) found.push(`${dir} runs its tests without ${TEST_RUNNER}`);
  }
  return found;
}

/** Each `src/` path in the first column of the Inside table exists, and names every top-level entry. */
function insideBreaks() {
  const text = readFileSync(join(ROOT, INSIDE.readme), "utf8");
  const table = text.slice(text.indexOf("\n## Inside\n")).split("\n## ")[1] ?? "";
  const named = new Set();
  for (const line of table.split("\n").filter((l) => l.startsWith("| `"))) {
    for (const [, path] of line.split(" | ")[0].matchAll(/`src\/([^`]+?)\/?`/g)) named.add(path);
  }
  const found = [];
  for (const path of named) if (!existsSync(join(ROOT, INSIDE.src, path))) found.push(`${INSIDE.readme} names src/${path}, which is gone. Fix its row.`);
  for (const entry of readdirSync(join(ROOT, INSIDE.src))) {
    if (!named.has(entry)) found.push(`src/${entry} has no row in the Inside table of ${INSIDE.readme}. Say what it holds.`);
  }
  return found.sort();
}

// ── The tests ───────────────────────────────────────────────────────────────────────────────────

const state = collect();
const now = {
  packages: packageBreaks(state),
  imports: importBreaks(state),
  cycles: cycleBreaks(state),
  homes: homeBreaks(state),
  reach: reachBreaks(state),
  exports: exportBreaks(state),
  contract: contractBreaks(),
  tests: testBreaks(state),
  scripts: scriptBreaks(state),
  sizes: sizeBreaks(lineCounts(state)),
  machine: machineBreaks(state),
  inside: insideBreaks(),
  ...unusedExportBreaks(state),
};

if (process.env.ARCH_PRINT) console.log(JSON.stringify(now, null, 2));

/** A listed break that is gone, or a new one, fails with what to change. */
function compareList(rule) {
  const known = new Set(BREAKS[rule]);
  const seen = new Set(now[rule]);
  const added = [...seen].filter((b) => !known.has(b));
  const gone = [...known].filter((b) => !seen.has(b));
  const lines = [];
  if (added.length) lines.push(`New breaks of the ${rule} rule. Move the code to where the tables say:\n  ${added.join("\n  ")}`);
  if (gone.length) lines.push(`Fixed, so remove them from BREAKS.${rule}:\n  ${gone.join("\n  ")}`);
  assert.equal(lines.join("\n"), "", lines.join("\n"));
}

test("only the table's packages exist, under our scope", () => compareList("packages"));
test("each package imports only what the table allows", () => compareList("imports"));
test("no source file imports itself at run time through others", () => compareList("cycles"));
test("only the files the table lists touch the machine", () => assert.equal(now.machine.join("\n"), "", now.machine.join("\n")));
test("each idea lives in its one home", () => compareList("homes"));
test("no file reaches at run time what the table keeps from it", () => compareList("reach"));
test("each package exports only what its callers import", () => {
  const lines = [];
  for (const key of new Set([...Object.keys(BREAKS.exports), ...Object.keys(now.exports)])) {
    const was = BREAKS.exports[key] ?? 0;
    const is = now.exports[key] ?? 0;
    if (is > was) lines.push(`${key}: ${is}, more than the ${was} listed. Export only what the callers import.`);
    if (is < was) lines.push(`${key}: ${is}, fewer than the ${was} listed. Lower BREAKS.exports.`);
  }
  assert.equal(lines.join("\n"), "", lines.join("\n"));
});
test("both adapters exist and pass one contract test", () => compareList("contract"));
test("each test file imports a run-time value of the code it tests", () => compareList("tests"));
test("each package runs its tests on a temporary home", () => compareList("scripts"));
test("each exported value has an importer", () => compareList("unused"));
test("each exported value has an importer in the source, not only in tests", () => compareList("forTests"));
test("each file and function stays under its line cap", () => assert.equal(now.sizes.join("\n"), "", now.sizes.join("\n")));
test("the cli README names each top-level file and folder of its src", () => assert.equal(now.inside.join("\n"), "", now.inside.join("\n")));
