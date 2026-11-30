// The run's child lines: one JSON line per child and one per child's end, in the folder of the run
// the person started, beside its message store. A nested workflow's store reads the same file, a
// line with no end is open, and a write reaches the disk before it returns, so a start can launch
// its child after it.

import assert from "node:assert/strict";
import { existsSync, fsyncSync, linkSync, readFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import type { DurableIo } from "../src/json-file.js";
import type { ChildLine, SessionRef } from "../src/protocol/calls.js";
import { nestedRunId } from "../src/resume-identity.js";
import { createRun } from "../src/runs/launch.js";
import { openChildStore } from "../src/runs/persistence/child-lines.js";
import { childFile, messageFile, removeRunFiles } from "../src/runs/store.js";
import { PERSON } from "../src/testing.js";
import { setup } from "./runs/fixture.js";

const RUN = "mx1aaaaa-child1";
const LEAD: SessionRef = { scope: RUN, key: "lead", label: "lead" };
const REVIEWER: SessionRef = { scope: RUN, key: "reviewer", label: "reviewer" };

const line = (name: string, parent: SessionRef = LEAD, turn = 1): ChildLine => ({ name, parent, turn, prompt: `Fix ${name}.`, model: "haiku" });

describe("the run's child lines", () => {
  it("a written line is read back by parent and name, and by name alone", () => {
    const { paths } = setup({});
    const store = openChildStore(childFile(paths, RUN));
    const fixAdd = line("fix-add");
    assert.deepEqual(store.write(fixAdd), fixAdd);
    store.write(line("check", REVIEWER));
    store.write(line("fix-subtract", LEAD, 2));

    // The parent's turn ran again and got another index: the line is found by the parent's session and the name.
    assert.deepEqual(store.lineOf({ ...LEAD, label: "lead again" }, "fix-add"), fixAdd);
    assert.equal(store.lineOf(REVIEWER, "fix-add"), undefined, "another parent has no line of that name");
    assert.equal(store.lineOf({ ...LEAD, scope: nestedRunId(RUN, 1) }, "fix-add"), undefined, "a session of another workflow with the same key is another parent");
    assert.deepEqual(store.byName("check"), line("check", REVIEWER));
    assert.equal(store.byName("fix-power"), undefined);
    assert.deepEqual(store.of(LEAD).map((one) => one.name), ["fix-add", "fix-subtract"], "the lead's children, in the order they were written");

    // A start given back writes nothing: the name keeps its first line.
    assert.deepEqual(store.write({ ...fixAdd, turn: 4, prompt: "Fix add again." }), fixAdd);
    assert.deepEqual(openChildStore(childFile(paths, RUN)).of(LEAD), [fixAdd, line("fix-subtract", LEAD, 2)], "a store opened again reads the same lines");
  });

  it("two workflows of one run share the lines", () => {
    const { paths } = setup({});
    const nested = nestedRunId(RUN, 1);
    assert.equal(childFile(paths, nested), childFile(paths, RUN), "a nested run's lines go in its top run's file");
    const top = openChildStore(childFile(paths, RUN));
    const inner = openChildStore(childFile(paths, nested));
    const innerLead: SessionRef = { scope: nested, key: "lead", label: "lead" };
    top.write(line("fix-add"));
    inner.write(line("fix-subtract", innerLead));

    assert.deepEqual(top.byName("fix-subtract"), line("fix-subtract", innerLead), "the top run's store reads the nested workflow's line");
    assert.deepEqual(inner.lineOf(LEAD, "fix-add"), line("fix-add"), "the nested workflow's store reads the top run's line");
    assert.deepEqual(top.of(innerLead).map((one) => one.name), ["fix-subtract"]);
    inner.ended("fix-add", "stopped");
    assert.deepEqual(top.open().map((one) => one.name), ["fix-subtract"], "an end one store writes, the other reads");
  });

  it("a line with no end is open; an end closes it", () => {
    const { paths } = setup({});
    const store = openChildStore(childFile(paths, RUN));
    store.write(line("fix-add"));
    store.write(line("fix-subtract"));
    store.write(line("fix-power"));
    assert.deepEqual(store.open().map((one) => one.name), ["fix-add", "fix-subtract", "fix-power"]);

    store.ended("fix-subtract", "failed");
    store.ended("fix-power", "parent_ended");
    assert.deepEqual(store.open().map((one) => one.name), ["fix-add"]);
    assert.deepEqual(store.byName("fix-subtract"), line("fix-subtract"), "an ended child keeps its line");

    const written = readFileSync(childFile(paths, RUN), "utf8").split("\n").filter(Boolean).length;
    store.ended("fix-subtract", "stopped");
    assert.equal(readFileSync(childFile(paths, RUN), "utf8").split("\n").filter(Boolean).length, written, "a later end of the same child writes nothing");
    assert.equal(written, 5, "one line per child and one per end");
  });

  it("an end of a name with no line writes nothing", () => {
    const { paths } = setup({});
    const file = childFile(paths, RUN);
    const store = openChildStore(file);
    store.ended("fix-power", "failed");
    assert.equal(existsSync(file), false, "no file is made for an end with no line");

    store.write(line("fix-add"));
    store.ended("fix-power", "parent_ended");
    assert.equal(readFileSync(file, "utf8").split("\n").filter(Boolean).length, 1, "the file holds the one line");
    assert.deepEqual(store.open(), [line("fix-add")]);
  });

  it("lines live in the folder of the run the person started, never in the real home", () => {
    const { paths, projectDir } = setup({ rev: "export const meta = { name: 'rev', description: 'A run' }\nreturn 'ok'" });
    const record = createRun(paths, { who: PERSON, workflow: "rev", projectDir, inputs: {} });
    const file = childFile(paths, nestedRunId(record.runId, 2));
    assert.equal(dirname(file), dirname(messageFile(paths, record.runId)), "beside the run's message store");
    assert.equal(dirname(file), paths.records);
    assert.ok(file.includes(record.runId) && !file.includes("nested"), `named after the run the person started: ${file}`);
    assert.ok(!file.startsWith(homedir()), `under the test's home, not the real one: ${file}`);

    const steps: string[] = [];
    const io: DurableIo = {
      fsync: (fd) => (steps.push("fsync"), fsyncSync(fd)),
      rename: (from, to) => (steps.push("rename"), renameSync(from, to)),
      link: (from, to) => (steps.push("link"), linkSync(from, to)),
    };
    const store = openChildStore(file, io);
    store.write(line("fix-add", { scope: record.runId, key: "lead", label: "lead" }));
    assert.ok(steps.includes("fsync"), `the line reached the disk before write returned: ${JSON.stringify(steps)}`);
    assert.equal(existsSync(file), true);
    const synced = steps.length;
    store.ended("fix-add", "failed");
    assert.ok(steps.length > synced, `the end reached the disk before ended returned: ${JSON.stringify(steps)}`);

    removeRunFiles(paths, record);
    assert.equal(existsSync(file), false, "discarding the run deletes its child lines");
  });
});
