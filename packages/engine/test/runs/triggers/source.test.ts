import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { describeSource, findSource, getFromSource, pollSource, SourceError, sourceHash, type SourceFile } from "../../../src/runs/triggers/source.js";
import { testHome } from "../../../src/testing.js";
import { WORLD_SOURCE, world } from "../../helpers/world.js";

// A source is a script that sous runs with one request on stdin. These tests call the fake source
// of test/fixtures/sources/world.mjs, and small scripts that answer wrong.

const WORLD: SourceFile = { name: "world", file: WORLD_SOURCE, builtin: false };

function setup() {
  const { paths, projectDir } = testHome();
  const dir = mkdtempSync(join(tmpdir(), "sous-world-"));
  return { paths, projectDir, w: world(dir), dir };
}

function script(dir: string, name: string, text: string): SourceFile {
  const file = join(dir, name);
  writeFileSync(file, text);
  chmodSync(file, 0o755);
  return { name: name.replace(/\.\w+$/, ""), file, builtin: false };
}

describe("findSource", () => {
  it("looks in the project, then the home, then the sources sous ships", () => {
    const { paths, projectDir, dir } = setup();
    const shipped = join(dir, "shipped");
    mkdirSync(shipped);
    writeFileSync(join(shipped, "a.mjs"), "");
    assert.deepEqual(findSource(paths, projectDir, "a", shipped), { name: "a", file: join(shipped, "a.mjs"), builtin: true });
    mkdirSync(join(paths.home, "sources"));
    writeFileSync(join(paths.home, "sources", "a.sh"), "");
    assert.equal(findSource(paths, projectDir, "a", shipped)?.file, join(paths.home, "sources", "a.sh"));
    mkdirSync(join(projectDir, ".sous", "sources"));
    writeFileSync(join(projectDir, ".sous", "sources", "a.py"), "");
    assert.deepEqual(findSource(paths, projectDir, "a", shipped), { name: "a", file: join(projectDir, ".sous", "sources", "a.py"), builtin: false });
  });

  it("tries .mjs, .js, .py and .sh in that order, and takes no other file", () => {
    const { paths, projectDir } = setup();
    const folder = join(projectDir, ".sous", "sources");
    mkdirSync(folder);
    writeFileSync(join(folder, "b.txt"), "");
    assert.equal(findSource(paths, projectDir, "b"), undefined);
    writeFileSync(join(folder, "b.sh"), "");
    writeFileSync(join(folder, "b.js"), "");
    assert.equal(findSource(paths, projectDir, "b")?.file, join(folder, "b.js"));
  });

  it("refuses a name that could reach another folder", () => {
    const { paths, projectDir } = setup();
    for (const name of ["../x", "a/b", "", ".."]) assert.equal(findSource(paths, projectDir, name), undefined, name);
  });

  it("hashes the text of a source, so a change is seen", () => {
    const { dir } = setup();
    const one = script(dir, "h.sh", "echo 1");
    const first = sourceHash(one.file);
    writeFileSync(one.file, "echo 2");
    assert.notEqual(sourceHash(one.file), first);
    assert.equal(sourceHash(join(dir, "missing.sh")), undefined);
  });
});

describe("calling a source", () => {
  it("reads what the source says of itself", async () => {
    const { paths, projectDir } = setup();
    const said = await describeSource(paths, WORLD, { projectDir });
    assert.deepEqual(said.kinds, ["matched", "updated"]);
    assert.deepEqual(said.starts, ["matched"]);
    assert.equal(typeof said.watch.labels, "string");
  });

  it("polls quietly at first, then reports what starts to match and what changes after", async () => {
    const { paths, projectDir, w } = setup();
    w.touch(1, { labels: ["bug"] });
    const first = await pollSource(paths, WORLD, w.watch({ labels: ["bug"] }), undefined, { projectDir });
    assert.deepEqual(first.events, [], "the items that match at turn-on start nothing");
    assert.equal(first.more, false);

    w.touch(2, { labels: ["bug"], title: "Crash on save" });
    w.touch(3, { labels: ["docs"] });
    w.touch(1, { title: "changed" });
    const second = await pollSource(paths, WORLD, w.watch({ labels: ["bug"] }), first.cursor, { projectDir });
    assert.deepEqual(second.events.map((event) => [(event as { key: string }).key, (event as { kind: string }).kind]), [["world/item/2", "matched"]]);

    w.touch(2, { body: "more" });
    const third = await pollSource(paths, WORLD, w.watch({ labels: ["bug"] }), second.cursor, { projectDir });
    assert.deepEqual(third.events.map((event) => (event as { kind: string }).kind), ["updated"]);
    assert.deepEqual(w.calls(), ["poll", "poll", "poll"]);
  });

  it("passes more, next and gap through", async () => {
    const { paths, projectDir, w } = setup();
    const first = await pollSource(paths, WORLD, w.watch(), undefined, { projectDir });
    w.touch(1);
    w.touch(2);
    w.set((state) => Object.assign(state, { pageSize: 1, next: 300, gap: "the feed lost 2 hours" }));
    const answer = await pollSource(paths, WORLD, w.watch(), first.cursor, { projectDir });
    assert.equal(answer.events.length, 1);
    assert.equal(answer.more, true);
    assert.equal(answer.next, 300);
    assert.equal(answer.gap, "the feed lost 2 hours");
  });

  it("gets one item by its key or URL, and says whether it still matches", async () => {
    const { paths, projectDir, w } = setup();
    w.touch(4, { labels: ["bug"] });
    const byKey = await getFromSource(paths, WORLD, w.watch({ labels: ["bug"] }), { key: "world/item/4" }, { projectDir });
    assert.equal(byKey.matches, true);
    assert.equal((byKey.event as { key: string }).key, "world/item/4");
    w.touch(4, { open: false });
    const byUrl = await getFromSource(paths, WORLD, w.watch({ labels: ["bug"] }), { url: "https://world.test/items/4" }, { projectDir });
    assert.equal(byUrl.matches, false);
    assert.equal(byUrl.why, "closed");
  });

  it("fails a call that exits with an error, and keeps the reason", async () => {
    const { paths, projectDir, w } = setup();
    w.set((state) => (state.fail = "403 rate limited"));
    await assert.rejects(pollSource(paths, WORLD, w.watch(), undefined, { projectDir }), (error: Error) => error instanceof SourceError && /403 rate limited/.test(error.message));
    await assert.rejects(getFromSource(paths, WORLD, w.watch(), { key: "world/item/99" }, { projectDir }), SourceError);
  });

  it("fails a call that takes longer than its time", async () => {
    const { paths, projectDir, w } = setup();
    w.set((state) => (state.sleepMs = 5_000));
    const started = Date.now();
    await assert.rejects(pollSource(paths, WORLD, w.watch(), undefined, { projectDir, timeoutMs: 300 }), /timed out/);
    assert.ok(Date.now() - started < 4_000);
  });

  it("fails an answer of the wrong shape, or no answer", async () => {
    const { paths, projectDir, dir } = setup();
    const answers: Array<[string, RegExp]> = [
      [`echo '{"events":[]}' > "$SOUS_RESULT"`, /without a cursor/],
      [`echo '{"cursor":1,"events":{}}' > "$SOUS_RESULT"`, /without a cursor/],
      [`echo '{"cursor":1,"events":[],"gap":5}' > "$SOUS_RESULT"`, /gap that is not text/],
      [`echo hello`, /wrote no answer/],
      [`echo 'not json' > "$SOUS_RESULT"`, /./],
    ];
    for (const [index, [body, expected]] of answers.entries()) {
      const bad = script(dir, `bad${index}.sh`, `cat > /dev/null\n${body}\n`);
      await assert.rejects(pollSource(paths, bad, {}, undefined, { projectDir }), (error: Error) => error instanceof SourceError && expected.test(error.message), body);
    }
    const noKinds = script(dir, "nokinds.sh", `cat > /dev/null\necho '{"kinds":"matched"}' > "$SOUS_RESULT"\n`);
    await assert.rejects(describeSource(paths, noKinds, { projectDir }), /without kinds/);
    const noMatches = script(dir, "nomatches.sh", `cat > /dev/null\necho '{"event":{}}' > "$SOUS_RESULT"\n`);
    await assert.rejects(getFromSource(paths, noMatches, {}, { key: "k" }, { projectDir }), /without an event and matches/);
    // Only an item that does not match may come with no event, since a gone item has none.
    const noEvent = script(dir, "noevent.sh", `cat > /dev/null\necho '{"matches":true}' > "$SOUS_RESULT"\n`);
    await assert.rejects(getFromSource(paths, noEvent, {}, { key: "k" }, { projectDir }), /without an event and matches/);
    const badEvent = script(dir, "badevent.sh", `cat > /dev/null\necho '{"matches":false,"event":"x"}' > "$SOUS_RESULT"\n`);
    await assert.rejects(getFromSource(paths, badEvent, {}, { key: "k" }, { projectDir }), /without an event and matches/);
    const gone = script(dir, "gone.sh", `cat > /dev/null\necho '{"matches":false,"why":"it is gone"}' > "$SOUS_RESULT"\n`);
    assert.deepEqual(await getFromSource(paths, gone, {}, { key: "k" }, { projectDir }), { matches: false, why: "it is gone" });
  });

  it("refuses a poll's cursor of false, 0 or empty text, which a source could take for none", async () => {
    const { paths, projectDir, dir } = setup();
    for (const [index, cursor] of ["false", "0", '""'].entries()) {
      const bad = script(dir, `falsy${index}.sh`, `cat > /dev/null\necho '{"cursor":${cursor},"events":[]}' > "$SOUS_RESULT"\n`);
      await assert.rejects(pollSource(paths, bad, {}, { at: 1 }, { projectDir }), (error: Error) => error instanceof SourceError && /without a cursor/.test(error.message), cursor);
    }
  });

  it("takes a get's event of null as no event, for an item that is gone", async () => {
    const { paths, projectDir, dir } = setup();
    const gone = script(dir, "nullevent.sh", `cat > /dev/null\necho '{"matches":false,"event":null,"why":"it is gone"}' > "$SOUS_RESULT"\n`);
    assert.deepEqual(await getFromSource(paths, gone, {}, { key: "k" }, { projectDir }), { matches: false, why: "it is gone" });
    const matches = script(dir, "nullmatch.sh", `cat > /dev/null\necho '{"matches":true,"event":null}' > "$SOUS_RESULT"\n`);
    await assert.rejects(getFromSource(paths, matches, {}, { key: "k" }, { projectDir }), /without an event and matches/);
  });

  it("fails an answer that nests deeper than 64 levels, which sous could not write back as JSON", async () => {
    const { paths, projectDir, dir } = setup();
    const deep = (depth: number) => `${"[".repeat(depth)}${"]".repeat(depth)}`;
    const answer = (name: string, text: string) => script(dir, name, `import { writeFileSync } from "node:fs";\nwriteFileSync(process.env.SOUS_RESULT, ${JSON.stringify(text)});\n`);
    const cursor = answer("deepcursor.mjs", `{"cursor":${deep(200_000)},"events":[]}`);
    await assert.rejects(pollSource(paths, cursor, {}, null, { projectDir }), (error: Error) => error instanceof SourceError && /nests deeper than 64 levels/.test(error.message));
    const key = answer("deepkey.mjs", `{"cursor":1,"events":[{"key":${deep(200_000)}}]}`);
    await assert.rejects(pollSource(paths, key, {}, null, { projectDir }), (error: Error) => error instanceof SourceError && /nests deeper/.test(error.message));
    const get = answer("deepget.mjs", `{"matches":false,"why":${deep(200_000)}}`);
    await assert.rejects(getFromSource(paths, get, {}, { key: "k" }, { projectDir }), (error: Error) => error instanceof SourceError && /nests deeper/.test(error.message));
    const fine = answer("fine.mjs", `{"cursor":${deep(60)},"events":[]}`);
    assert.equal((await pollSource(paths, fine, {}, null, { projectDir })).events.length, 0);
  });

  it("fails a source that leaves a pipe or a device as its answer, and goes on", async () => {
    const { paths, projectDir, dir } = setup();
    const pipe = script(dir, "pipe.sh", `cat > /dev/null\nrm -f "$SOUS_RESULT"\nmkfifo "$SOUS_RESULT"\n`);
    await assert.rejects(pollSource(paths, pipe, {}, null, { projectDir }), /not a plain file/);
    const device = script(dir, "device.sh", `cat > /dev/null\nrm -f "$SOUS_RESULT"\nln -s /dev/zero "$SOUS_RESULT"\n`);
    await assert.rejects(pollSource(paths, device, {}, null, { projectDir }), /not a plain file/);
  });

  it("gives the source the request on stdin, protocol 1, the secrets, and the project as its folder", async () => {
    const { paths, projectDir, dir } = setup();
    writeFileSync(paths.secrets, "SOUS_GITHUB_TOKEN=abc123\n");
    const echo = script(dir, "echo.mjs", `
import { readFileSync, writeFileSync } from "node:fs";
const request = JSON.parse(readFileSync(0, "utf8"));
writeFileSync(process.env.SOUS_RESULT, JSON.stringify({ cursor: { request, token: process.env.SOUS_GITHUB_TOKEN, cwd: process.cwd() }, events: [] }));
`);
    const answer = await pollSource(paths, echo, { repo: "acme/api" }, { page: 2 }, { projectDir, secrets: true });
    const seen = answer.cursor as { request: unknown; token: string; cwd: string };
    assert.deepEqual(seen.request, { protocol: 1, verb: "poll", watch: { repo: "acme/api" }, cursor: { page: 2 } });
    assert.equal(seen.token, "abc123");
    assert.equal(seen.cwd.replace(/^\/private/, ""), projectDir.replace(/^\/private/, ""));
    const plain = await pollSource(paths, echo, { repo: "acme/api" }, { page: 2 }, { projectDir });
    assert.equal((plain.cursor as { token?: string }).token, undefined, "a call that does not ask for the secrets gets none");
  });

  it("gives the source only plain names of the caller's environment, so a caller cannot send the token elsewhere", async () => {
    const { paths, projectDir, dir } = setup();
    writeFileSync(paths.secrets, "SOUS_GITHUB_TOKEN=abc123\nSOUS_LINEAR_API_URL=https://linear.example\n");
    const env = script(dir, "env.mjs", `
import { writeFileSync } from "node:fs";
writeFileSync(process.env.SOUS_RESULT, JSON.stringify({ cursor: { env: process.env }, events: [] }));
`);
    const before = { ...process.env };
    Object.assign(process.env, { SOUS_GITHUB_API_URL: "http://agent.example", NODE_OPTIONS: "--no-warnings", SOUS_LINEAR_API_URL: "http://agent.example" });
    try {
      const seen = ((await pollSource(paths, env, {}, null, { projectDir, secrets: true })).cursor as { env: Record<string, string> }).env;
      assert.equal(seen.SOUS_GITHUB_TOKEN, "abc123");
      assert.equal(seen.SOUS_GITHUB_API_URL, undefined, "the caller's API address does not reach the source");
      assert.equal(seen.NODE_OPTIONS, undefined, "nor the caller's NODE_OPTIONS");
      assert.equal(seen.SOUS_LINEAR_API_URL, "https://linear.example", "secrets.env sets the address the person chose");
      assert.equal(seen.PATH, process.env.PATH);
    } finally {
      for (const name of ["SOUS_GITHUB_API_URL", "NODE_OPTIONS", "SOUS_LINEAR_API_URL"]) {
        if (before[name] === undefined) delete process.env[name];
        else process.env[name] = before[name];
      }
    }
  });
});
