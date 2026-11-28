// The two ways the engine reads a JSON file under the sous home.

import assert from "node:assert/strict";
import { fsyncSync, linkSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { makeFolderDurably, publishJsonFile, readJsonFile, readStrictJsonFile, writeJsonFile, writeJsonFileDurably, type DurableIo } from "../src/json-file.js";
import { ensureHome, homePaths, loadConfig } from "../src/runs/home.js";

const folder = () => mkdtempSync(join(tmpdir(), "engine-json-file-"));

describe("JSON files", () => {
  it("read back what was written", () => {
    const file = join(folder(), "value.json");
    writeJsonFile(file, { a: 1 });
    assert.deepEqual(readJsonFile(file), { a: 1 });
    assert.deepEqual(readStrictJsonFile(file, {}), { a: 1 });
  });

  it("write durably: the value replaces the file with its mode, and no temporary file stays", () => {
    const dir = folder();
    const file = join(dir, "state.json");
    writeJsonFileDurably(file, { fired: { n: "2026-11-21T03:00" } }, 0o600);
    assert.deepEqual(readJsonFile(file), { fired: { n: "2026-11-21T03:00" } });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    writeJsonFileDurably(file, { fired: {} });
    assert.equal(readFileSync(file, "utf8"), '{\n  "fired": {}\n}\n', "the same text writeJsonFile writes");
    assert.deepEqual(readdirSync(dir), ["state.json"]);
  });

  it("write durably: the file reaches the disk before its new name, and the folder after", () => {
    const dir = folder();
    const steps: string[] = [];
    const io: DurableIo = {
      fsync: (fd) => (steps.push("fsync"), fsyncSync(fd)),
      rename: (from, to) => (steps.push("rename"), renameSync(from, to)),
      link: (from, to) => (steps.push("link"), linkSync(from, to)),
    };
    writeJsonFileDurably(join(dir, "cursor.json"), { since: "x" }, undefined, io);
    assert.deepEqual(steps, ["fsync", "rename", "fsync"]);
  });

  it("publish: the first writer gets the name, a second changes nothing, and no temporary file stays", () => {
    const dir = folder();
    const file = join(dir, "claim.json");
    assert.equal(publishJsonFile(file, { runId: "a" }), true);
    assert.equal(publishJsonFile(file, { runId: "b" }), false);
    assert.deepEqual(readJsonFile(file), { runId: "a" });
    assert.deepEqual(readdirSync(dir), ["claim.json"]);
  });

  it("publish: the file is on the disk before its name appears, and the folder after", () => {
    const dir = folder();
    const steps: string[] = [];
    const io: DurableIo = {
      fsync: (fd) => (steps.push("fsync"), fsyncSync(fd)),
      rename: (from, to) => (steps.push("rename"), renameSync(from, to)),
      link: (from, to) => (steps.push("link"), linkSync(from, to)),
    };
    publishJsonFile(join(dir, "claim.json"), { runId: "a" }, io);
    assert.deepEqual(steps, ["fsync", "link", "fsync"]);
    steps.length = 0;
    publishJsonFile(join(dir, "claim.json"), { runId: "b" }, io);
    assert.deepEqual(steps, ["fsync", "link"], "a lost race syncs no folder");
  });

  it("make a folder durably: each new folder's name reaches the disk, and a folder that exists syncs nothing", () => {
    const dir = folder();
    let fsyncs = 0;
    const io: DurableIo = { fsync: (fd) => (fsyncs++, fsyncSync(fd)), rename: renameSync, link: linkSync };
    makeFolderDurably(join(dir, "items", "ab"), io);
    assert.equal(fsyncs, 2, "the folders that hold items and items/ab");
    assert.deepEqual(readdirSync(join(dir, "items")), ["ab"]);
    fsyncs = 0;
    makeFolderDurably(join(dir, "items", "ab"), io);
    makeFolderDurably(join(dir, "items", "cd"), io);
    assert.equal(fsyncs, 1, "only items, which holds the new cd");
  });

  it("publish: a cut before the link leaves no file under the name", () => {
    const dir = folder();
    const file = join(dir, "claim.json");
    const cut: DurableIo = {
      fsync: fsyncSync,
      rename: renameSync,
      link: () => {
        throw new Error("the power cuts");
      },
    };
    assert.throws(() => publishJsonFile(file, { runId: "a" }, cut), /the power cuts/);
    assert.equal(readJsonFile(file), undefined);
    assert.deepEqual(readdirSync(dir), []);
  });

  it("count a missing file as missing in both readers", () => {
    const file = join(folder(), "missing.json");
    assert.equal(readJsonFile(file), undefined);
    assert.deepEqual(readStrictJsonFile(file, { none: true }), { none: true });
  });

  it("count a file that does not parse as missing, unless a person may have edited it", () => {
    const file = join(folder(), "broken.json");
    writeFileSync(file, "{ not json");
    assert.equal(readJsonFile(file), undefined);
    assert.throws(() => readStrictJsonFile(file, {}), new RegExp(`^Error: ${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is not valid JSON: `));
  });

  it("stop sous on a config with a mistake in it", () => {
    const paths = ensureHome(homePaths(join(folder(), "home")));
    writeFileSync(paths.config, '{ "notify": false, }');
    assert.throws(() => loadConfig(paths), /config\.json is not valid JSON/);
  });
});

// Piece 5. The activity file is JSON lines. A dynamic import keeps the tests above running
// while appendJsonLine and readJsonLines do not exist yet.
interface JsonLines {
  appendJsonLine(file: string, value: unknown): void;
  readJsonLines<T>(file: string): T[];
}
const jsonLines = async () => (await import("../src/json-file.js")) as unknown as JsonLines;

describe("JSON lines", () => {
  it("read back two appends as two lines, in order", async () => {
    const { appendJsonLine, readJsonLines } = await jsonLines();
    const file = join(folder(), "two.jsonl");
    appendJsonLine(file, { seq: 1, text: "first" });
    appendJsonLine(file, { seq: 2, text: "second" });
    assert.deepEqual(readJsonLines(file), [
      { seq: 1, text: "first" },
      { seq: 2, text: "second" },
    ]);
    assert.equal(readFileSync(file, "utf8"), '{"seq":1,"text":"first"}\n{"seq":2,"text":"second"}\n');
  });

  it("skip a torn last line, as a crash in the middle of a write leaves it", async () => {
    const { readJsonLines } = await jsonLines();
    const file = join(folder(), "torn.jsonl");
    writeFileSync(file, '{"seq":1}\n{"seq":2}\n{"seq":3,"te');
    assert.deepEqual(readJsonLines(file), [{ seq: 1 }, { seq: 2 }]);
  });

  it("read a missing file as no lines", async () => {
    const { readJsonLines } = await jsonLines();
    assert.deepEqual(readJsonLines(join(folder(), "missing.jsonl")), []);
  });
});
