// The server asks each program for its models at most once in five minutes, and whether someone is
// logged in at most once a minute, and calls that come at the same time share the one answer.
// GET /doctor always asks afresh and keeps the new answer (decision 100). The unit tests drive
// offerReader with fake harnesses that count their lists, and loginChecks with asks that count
// their calls. The catalog test runs the fakes through scripts that log each launch, so it counts
// how often GET /catalog and GET /doctor start each program.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Harness } from "@sous-run/harnesses";
import { loginChecks, modelLists, offerReader, type Login, type Program } from "../src/settings.js";
import { write } from "./helpers/files.js";
import { server } from "./helpers/server.js";
import { world, type World } from "./helpers/world.js";

const FIVE_MINUTES = 5 * 60_000;
const ONE_MINUTE = 60_000;

/** A harness of a program at `path` that counts each list it gives, and gives what `list` gives. */
function counted(path: string, list: () => Promise<string[]>): { harness: Harness; asked: () => number } {
  let asked = 0;
  const harness = {
    find: () => ({ path, source: "config" }),
    version: async () => ({ version: "2.1.330" }),
    models: async () => {
      asked++;
      return list();
    },
  } as unknown as Harness;
  return { harness, asked: () => asked };
}

/** A promise and the function that settles it. */
function gate<T>(): { promise: Promise<T>; open: (value: T) => void } {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (open = resolve));
  return { promise, open };
}

test("two readers that share the lists ask a program once, and calls that come while it answers share its one answer", async () => {
  const answer = gate<string[]>();
  const claude = counted("/bin/claude", () => answer.promise);
  const lists = modelLists();
  const one = offerReader(() => claude.harness, lists);
  const two = offerReader(() => claude.harness, lists);

  const waiting = Promise.all([one({ claude: "models" }), two({ claude: "models" }), one({ claude: "models" })]);
  // Each reader waits for the version first, so let them reach the list before it answers.
  await new Promise((resolve) => setImmediate(resolve));
  answer.open(["opus", "sonnet"]);
  assert.deepEqual(await waiting, [1, 2, 3].map(() => ({ claude: { models: ["opus", "sonnet"] } })));
  assert.equal(claude.asked(), 1);

  assert.deepEqual(await two({ claude: "models" }), { claude: { models: ["opus", "sonnet"] } });
  assert.deepEqual(await offerReader(() => claude.harness, lists)({ claude: "models" }), { claude: { models: ["opus", "sonnet"] } });
  assert.equal(claude.asked(), 1, "a list that came is kept for the next readers");
});

test("a list is kept five minutes from when it was asked, then asked again", async () => {
  let now = 1_000_000;
  let calls = 0;
  const claude = counted("/bin/claude", async () => [`list ${++calls}`]);
  const read = offerReader(() => claude.harness, modelLists(() => now));

  assert.deepEqual(await read({ claude: "models" }), { claude: { models: ["list 1"] } });
  now += FIVE_MINUTES - 1;
  assert.deepEqual(await read({ claude: "models" }), { claude: { models: ["list 1"] } });
  assert.equal(claude.asked(), 1);
  now += 1;
  assert.deepEqual(await read({ claude: "models" }), { claude: { models: ["list 2"] } });
  assert.equal(claude.asked(), 2);
});

test("a list that failed is an empty offer, and the next call asks again", async () => {
  let fail = true;
  const codex = counted("/bin/codex", async () => {
    if (fail) throw new Error("Codex gave no list of its models in 20 seconds.");
    return ["gpt-5.5"];
  });
  const lists = modelLists();
  assert.deepEqual(await offerReader(() => codex.harness, lists)({ codex: "models" }), { codex: {} });
  fail = false;
  assert.deepEqual(await offerReader(() => codex.harness, lists)({ codex: "models" }), { codex: { models: ["gpt-5.5"] } });
  assert.equal(codex.asked(), 2);
});

test("an empty list counts as a failed ask: the call gets it, and the next call asks again (decision 100)", async () => {
  let calls = 0;
  const claude = counted("/bin/claude", async () => (++calls === 1 ? [] : ["opus"]));
  const lists = modelLists();
  assert.deepEqual(await offerReader(() => claude.harness, lists)({ claude: "models" }), { claude: { models: [] } });
  assert.deepEqual(await offerReader(() => claude.harness, lists)({ claude: "models" }), { claude: { models: ["opus"] } });
  assert.deepEqual(await offerReader(() => claude.harness, lists)({ claude: "models" }), { claude: { models: ["opus"] } });
  assert.equal(claude.asked(), 2, "an empty list is not kept, a list with models is");

  let afresh = 0;
  assert.deepEqual(await lists("codex", "/bin/codex", async () => (afresh++, []), true), []);
  assert.deepEqual(await lists("codex", "/bin/codex", async () => (afresh++, ["gpt-5.5"])), ["gpt-5.5"]);
  assert.equal(afresh, 2, "an empty list asked afresh is not kept either");
});

test("lists are kept by program and by the program's file, so another file is asked on its own", async () => {
  const lists = modelLists();
  const first = counted("/one/claude", async () => ["opus"]);
  const second = counted("/two/claude", async () => ["haiku"]);
  const codex = counted("/one/claude", async () => ["gpt-5.5"]);
  const harnesses: Record<string, Harness> = { a: first.harness, b: second.harness };
  const read = (which: string) => offerReader((program: Program) => (program === "codex" ? codex.harness : harnesses[which]!), lists);

  assert.deepEqual(await read("a")({ claude: "models", codex: "models" }), { claude: { models: ["opus"] }, codex: { models: ["gpt-5.5"] } });
  assert.deepEqual(await read("b")({ claude: "models" }), { claude: { models: ["haiku"] } });
  assert.deepEqual(await read("a")({ claude: "models" }), { claude: { models: ["opus"] } });
  assert.deepEqual([first.asked(), second.asked(), codex.asked()], [1, 1, 1]);
});

test("a login answer is kept one minute from when it was asked, and calls that come while it is asked share it", async () => {
  let now = 1_000_000;
  const said: Login[] = ["no", "yes"];
  let asked = 0;
  const answer = gate<void>();
  const ask = async (): Promise<Login> => {
    const login = said[asked++]!;
    await answer.promise;
    return login;
  };
  const checks = loginChecks(() => now);

  const together = Promise.all([checks("claude", "/bin/claude", ask), checks("claude", "/bin/claude", ask)]);
  answer.open();
  assert.deepEqual(await together, ["no", "no"]);
  assert.equal(asked, 1);
  now += ONE_MINUTE - 1;
  assert.equal(await checks("claude", "/bin/claude", ask), "no", "an answer is kept for a minute");
  assert.equal(asked, 1);
  now += 1;
  assert.equal(await checks("claude", "/bin/claude", ask), "yes", "a person who just logged in sees it a minute later at most");
  assert.equal(asked, 2);
  assert.equal(await checks("codex", "/bin/claude", async () => "unknown"), "unknown", "another program is asked on its own");
});

test("a login check that failed or timed out is not kept, so the next call asks again", async () => {
  const checks = loginChecks();
  const said: Login[] = ["unknown", "yes"];
  let asked = 0;
  const ask = async () => said[asked++]!;
  assert.equal(await checks("codex", "/bin/codex", ask), "unknown");
  assert.equal(await checks("codex", "/bin/codex", ask), "yes");
  assert.equal(await checks("codex", "/bin/codex", ask), "yes");
  assert.equal(asked, 2, "a yes is kept, an answer sous cannot read is not");

  await assert.rejects(checks("claude", "/bin/claude", async () => Promise.reject(new Error("claude did not start."))));
  assert.equal(await checks("claude", "/bin/claude", async () => "no"), "no", "a check that threw is not kept");
});

test("an ask afresh skips the kept answer and keeps the new one for the next calls", async () => {
  const checks = loginChecks();
  assert.equal(await checks("claude", "/bin/claude", async () => "yes"), "yes");
  assert.equal(await checks("claude", "/bin/claude", async () => "no", true), "no", "an ask afresh asks");
  assert.equal(await checks("claude", "/bin/claude", async () => "yes"), "no", "the next call has the new answer");

  const lists = modelLists();
  assert.deepEqual(await lists("codex", "/bin/codex", async () => ["gpt-5.5"]), ["gpt-5.5"]);
  assert.deepEqual(await lists("codex", "/bin/codex", async () => ["gpt-5.6"], true), ["gpt-5.6"]);
  assert.deepEqual(await lists("codex", "/bin/codex", async () => ["gpt-5.7"]), ["gpt-5.6"]);
});

/** What a logged launch did: asked the version, asked about the login, or anything else, which lists the models. */
const kindOf = (args: string) => (args === "--version" ? "version" : /^(auth|login) /.test(args) ? "login" : "models");

/**
 * Points config.json at scripts in `folder` of the world that log each launch's arguments, then run
 * the fakes. Gives a function that counts the launches since, by program and kind.
 */
function countLaunches(w: World, folder: string): () => Record<Program, Record<string, number>> {
  const config = JSON.parse(readFileSync(w.home.config, "utf8")) as { claudePath: string; codexPath: string };
  const dir = join(w.dir, folder);
  mkdirSync(dir);
  const script = (program: Program, fake: string) => {
    const file = join(dir, program);
    writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${file}.log'\nexec '${fake}' "$@"\n`);
    chmodSync(file, 0o755);
    return file;
  };
  writeFileSync(w.home.config, JSON.stringify({ ...config, claudePath: script("claude", config.claudePath), codexPath: script("codex", config.codexPath) }));
  const launches = (program: Program) => {
    const log = join(dir, `${program}.log`);
    const counts: Record<string, number> = {};
    for (const args of existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []) counts[kindOf(args)] = (counts[kindOf(args)] ?? 0) + 1;
    return counts;
  };
  return () => ({ claude: launches("claude"), codex: launches("codex") });
}

test("two catalog calls in a row, and two at once, start each program once for its version, its models and its login, though each workflow names a model, and GET /doctor asks afresh for the catalog's next call", async (t) => {
  const w = world(t);
  write(w.projectDir, {
    ".sous/workflows/opus.yaml": "steps:\n  - id: a\n    prompt: Do a.\n    model: opus\n",
    ".sous/workflows/haiku.yaml": "steps:\n  - id: a\n    prompt: Do a.\n    model: haiku\n  - id: b\n    prompt: Do b.\n    model: sonnet\n",
    ".sous/workflows/codex.yaml": "steps:\n  - id: a\n    prompt: Do a.\n    harness: codex\n    model: gpt-fake\n",
    ".sous/workflows/fixer.yaml": "steps:\n  - id: a\n    agent: fixer\n    prompt: Fix it.\n",
    ".sous/agents/fixer.md": "---\ndescription: Fixes bugs.\nmodel: sonnet\n---\nYou fix bugs.\n",
  });
  const { client } = await server(t, w);
  const project = { project: w.projectDir };

  const inRow = countLaunches(w, "in-a-row");
  const first = await client.catalog(project);
  await client.catalog(project);
  // Each model a workflow names is one the fakes list, so each workflow checks clean.
  assert.deepEqual(
    first.workflows.map((row) => [row.name, row.problems, row.warnings]),
    ["codex", "fixer", "haiku", "opus"].map((name) => [name, 0, 0]),
  );
  assert.deepEqual(
    first.harnesses.map((row) => [row.name, row.ready]),
    [
      ["claude", true],
      ["codex", true],
    ],
  );
  const counts = inRow();
  assert.deepEqual([counts.claude.models, counts.codex.models], [1, 1], JSON.stringify(counts));
  assert.deepEqual([counts.claude.version, counts.codex.version], [1, 1], JSON.stringify(counts));
  assert.deepEqual([counts.claude.login, counts.codex.login], [1, 1], JSON.stringify(counts));

  // GET /doctor asks each program afresh for its models and its login, and keeps the new answers,
  // so the catalog's next call starts neither.
  await client.doctor();
  const afresh = inRow();
  assert.deepEqual([afresh.claude.models, afresh.codex.models, afresh.claude.login, afresh.codex.login], [2, 2, 2, 2], JSON.stringify(afresh));
  await client.catalog(project);
  assert.deepEqual(inRow(), afresh, "the catalog's next call has the doctor's answers");

  // New scripts are new program files, so their lists and logins are not kept yet.
  const atOnce = countLaunches(w, "at-once");
  const both = await Promise.all([client.catalog(project), client.catalog(project)]);
  assert.deepEqual(both[1].workflows, both[0].workflows);
  const shared = atOnce();
  assert.deepEqual([shared.claude.models, shared.codex.models], [1, 1], JSON.stringify(shared));
  assert.deepEqual([shared.claude.version, shared.codex.version], [1, 1], JSON.stringify(shared));
  assert.deepEqual([shared.claude.login, shared.codex.login], [1, 1], JSON.stringify(shared));
});
