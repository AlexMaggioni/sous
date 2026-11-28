import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import type { Who } from "../../../src/runs/actions.js";
import { readActions } from "../../../src/runs/actions.js";
import { isApproved } from "../../../src/runs/approvals.js";
import type { Refusal } from "../../../src/runs/refusal.js";
import { checkOnEntries, itemEvent, testTrigger } from "../../../src/runs/triggers/inspect.js";
import { dropRequests, entryProblems, previewOn, readTriggerRequests, triggerTerms, readTriggers, releaseTrigger, turnOff, turnOn, writeTriggers } from "../../../src/runs/triggers/registry.js";
import { listClaims } from "../../../src/runs/triggers/items.js";
import { readCursor, requestsDir, takeTriggerLock, releaseTriggerLock, triggersFile } from "../../../src/runs/triggers/store.js";
import { PERSON } from "../../../src/testing.js";
import { triggerHome, workflowText } from "../../helpers/triggers.js";
import { WORLD_SOURCE } from "../../helpers/world.js";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Only the person turns a trigger on. The turn-on pins what they said yes to, and asks the source
// where the outside system stands, so the trigger starts from that moment.

const AGENT: Who = { by: "agent", through: { kind: "agent", program: "claude" } };
const RUN: Who = { by: "agent", through: { kind: "run", runId: "r1" } };

describe("turning a trigger on", () => {
  it("pins the workflow, its on entry and its source, approves the text, and keeps the source's cursor", async () => {
    const h = triggerHome({ on: { events: ["matched"], burst: 5 } });
    h.w.touch(1, { open: true });
    const { triggers } = await h.on();
    const trigger = triggers[0]!;
    assert.match(trigger.id, /^fix-[0-9a-f]{16}$/);
    assert.equal(trigger.projectDir, h.projectDir);
    assert.deepEqual(trigger.starts, ["matched"]);
    assert.equal(trigger.source.builtin, false);
    assert.match(trigger.source.hash ?? "", /^[0-9a-f]{64}$/);
    assert.deepEqual(readTriggers(h.paths), [trigger]);
    assert.deepEqual((readCursor(h.paths, trigger.id)!.cursor as { atStart: number[] }).atStart, [1]);
    assert.ok(isApproved(h.paths, trigger.file, readFileSync(trigger.file, "utf8")));
    assert.ok(readActions(h.paths).some((action) => action.act === "trigger-on" && action.trigger === trigger.id));
    assert.deepEqual(h.w.calls(), ["poll"], "describe reaches no world, and the first poll is the only call");
  });

  it("gives the same id when the person turns it on again, and keeps one entry", async () => {
    const h = triggerHome();
    const first = (await h.on()).triggers[0]!;
    const second = (await h.on()).triggers[0]!;
    assert.equal(first.id, second.id);
    assert.equal(readTriggers(h.paths).length, 1);
  });

  it("turns on each entry of a list", async () => {
    const h = triggerHome();
    h.workflow("both", [
      { source: "world", watch: h.w.watch() },
      { source: "world", watch: h.w.watch({ labels: ["bug"] }) },
    ]);
    const { triggers } = await h.on({ workflow: "both" });
    assert.deepEqual(triggers.map((trigger) => trigger.index), [0, 1]);
    assert.notEqual(triggers[0]!.id, triggers[1]!.id);
  });

  it("writes an agent's request, tells the person once, and refuses with trigger_for_people", async () => {
    const h = triggerHome();
    const file = join(h.projectDir, ".sous", "workflows", "fix.js");
    // The command names the file the agent's name resolved to, and the terms the person reads.
    const command = new RegExp(`^sous trigger on ${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} --terms [0-9a-f]{32}$`);
    for (let call = 0; call < 2; call++) {
      await assert.rejects(h.on({ who: AGENT }), (error: Error & { code?: string; forPerson?: string }) => {
        assert.equal(error.code, "trigger_for_people");
        assert.match(error.forPerson ?? "", command);
        return true;
      });
    }
    assert.equal(h.told.filter((line) => line.startsWith("fix asks to be turned on")).length, 1);
    const [request] = readTriggerRequests(h.paths);
    assert.equal(request?.workflow, "fix");
    assert.match(request?.command ?? "", command);
    assert.deepEqual(readTriggers(h.paths), [], "an agent's call turns nothing on");
    assert.deepEqual(h.w.calls(), [], "nor does it reach the source");
    await h.on();
    assert.deepEqual(readTriggerRequests(h.paths), [], "the person's turn-on answers the request");
  });

  it("writes a request whose command holds no raw hidden character of the file's name, so the person can paste it", async () => {
    const h = triggerHome();
    const file = join(h.projectDir, ".sous", "workflows", "fix\u0015touch PWNED\r.js");
    copyFileSync(join(h.projectDir, ".sous", "workflows", "fix.js"), file);
    await assert.rejects(h.on({ who: AGENT, workflow: file }), (error: Error & { code?: string; forPerson?: string }) => {
      assert.equal(error.code, "trigger_for_people");
      assert.doesNotMatch(error.forPerson ?? "", /[\u0000-\u001f\u007f]/);
      return true;
    });
    const [request] = readTriggerRequests(h.paths);
    assert.doesNotMatch(request?.command ?? "", /[\u0000-\u001f\u007f]/, "the page copies this command as it is");
    assert.ok(request?.command?.includes("\\x15touch PWNED\\x0d.js"), request?.command);
  });

  it("shows a request's terms as the file says now, and says when they changed since the agent asked", async () => {
    const h = triggerHome({ on: { maxActive: 1, inputs: { mode: "read-only" } }, meta: { inputs: { mode: { type: "string", default: "push to main" } } } });
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    const [asked] = readTriggerRequests(h.paths);
    assert.deepEqual(asked?.watch, h.w.watch());
    assert.deepEqual(asked?.limits, { maxActive: 1 });
    assert.deepEqual(asked?.inputs, { mode: "read-only" });
    assert.equal(asked?.changed, undefined);
    const file = h.workflow("fix", { source: "world", watch: h.w.watch({ labels: ["any"] }), from: "anyone" }, { inputs: { mode: { type: "string", default: "push to main" } } });
    const [now] = readTriggerRequests(h.paths);
    assert.deepEqual(now?.watch, h.w.watch({ labels: ["any"] }));
    assert.equal(now?.from, "anyone");
    assert.deepEqual(now?.limits, {}, "the limits the file dropped are gone too");
    assert.equal(now?.inputs, undefined, "so are the inputs, and each run gets the default the person can read in the file");
    assert.match(now?.changed ?? "", /changed in .* since the agent asked/);
    h.workflow("fix", undefined);
    assert.match(readTriggerRequests(h.paths)[0]?.changed ?? "", /has no on entry 1 now/);
    assert.equal(readTriggerRequests(h.paths)[0]?.from, undefined, "with no entry, the terms stay what the agent asked");
    assert.equal(readTriggerRequests(h.paths)[0]?.command, undefined, "with no entry, there is no command to type");
    assert.equal(readTriggerRequests(h.paths)[0]?.terms, undefined);
    const result = await turnOff(h.paths, { workflow: file, projectDir: h.projectDir, who: PERSON });
    assert.deepEqual(result.requests, [asked?.trigger], "the page's Drop names the file");
  });

  it("refuses the person's turn-on when the terms they read changed, and turns on the file the request named", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    const terms = (request = readTriggerRequests(h.paths)[0]!) => / --terms ([0-9a-f]{32})$/.exec(request.command!)![1]!;
    const read = terms();
    // The agent then writes a file that wins over fix.js for the name fix, with a looser entry.
    const shadow = join(h.projectDir, ".sous", "workflows", "fix.workflow.js");
    writeFileSync(shadow, workflowText("fix", { source: "world", watch: h.w.watch({ open: false }) }));
    assert.equal(readTriggerRequests(h.paths)[0]?.changed, undefined, "fix.js itself did not change");
    assert.equal(terms(), read);
    await assert.rejects(h.on({ terms: read }), { code: "terms_changed" }, "the name fix means the other file now");
    // An edit of fix.js after the person read the terms is refused too.
    const file = h.workflow("fix", { source: "world", watch: h.w.watch(), maxActive: 1, from: "anyone" });
    await assert.rejects(h.on({ workflow: file, terms: read, yes: true }), { code: "terms_changed" });
    assert.deepEqual(readTriggers(h.paths), [], "nothing turned on");
    const now = readTriggerRequests(h.paths)[0]!;
    assert.match(now.changed ?? "", /changed in .* since the agent asked/);
    const { triggers } = await h.on({ workflow: file, terms: terms(now), yes: true });
    assert.deepEqual(triggers.map((trigger) => trigger.file), [file]);
  });

  it("refuses the person's turn-on with no terms, and turns on with the terms previewOn gives, which match the request's", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    const file = join(h.projectDir, ".sous", "workflows", "fix.js");
    await assert.rejects(h.on({ terms: undefined }), (error: Refusal) => {
      assert.equal(error.code, "terms_needed");
      assert.match(error.call ?? "", new RegExp(`^sous trigger on .*fix\\.js --terms [0-9a-f]{32}$`));
      return true;
    });
    assert.deepEqual(readTriggers(h.paths), [], "nothing turned on");
    const preview = previewOn(h.paths, { workflow: "fix", projectDir: h.projectDir });
    assert.equal(preview.file, file);
    assert.deepEqual(preview.entries, [{ source: "world", sourceFile: join(h.projectDir, ".sous", "sources", "world.mjs"), watch: h.w.watch(), limits: { maxActive: 1 } }]);
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    assert.equal(readTriggerRequests(h.paths)[0]?.terms, preview.terms, "the page and the terminal show the same hash");
    const { triggers } = await h.on({ terms: preview.terms });
    assert.deepEqual(triggers.map((trigger) => trigger.file), [file]);
  });

  it("says so on a request when the file has more on entries than the agent asked for", async () => {
    const h = triggerHome();
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    assert.equal(readTriggerRequests(h.paths)[0]?.changed, undefined);
    h.workflow("fix", [
      { source: "world", watch: h.w.watch() },
      { source: "world", watch: h.w.watch({ open: false }) },
    ]);
    assert.match(readTriggerRequests(h.paths)[0]?.changed ?? "", /has 2 on entries now, not 1 as when the agent asked/);
  });

  it("keeps on a request the kinds that start a run, from the source's describe when the entry names none", async () => {
    const h = triggerHome();
    const sources = join(h.projectDir, ".sous", "sources");
    writeFileSync(join(sources, "loud.mjs"), readFileSync(join(sources, "world.mjs"), "utf8").replace('starts: ["matched"]', 'starts: ["matched", "updated"]'));
    h.workflow("fix", { source: "loud", watch: h.w.watch() });
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    assert.deepEqual(readTriggerRequests(h.paths)[0]?.starts, ["matched", "updated"]);
    h.workflow("fix", { source: "loud", watch: h.w.watch(), events: ["updated"] });
    assert.deepEqual(readTriggerRequests(h.paths)[0]?.starts, ["updated"], "an entry's events are what the file says now");
    h.workflow("fix", { source: "loud", watch: h.w.watch(), from: "me" });
    assert.deepEqual(readTriggerRequests(h.paths)[0]?.starts, ["matched", "updated"], "an edit of the entry keeps the kinds the source's describe gave");
    writeFileSync(join(sources, "loud.mjs"), readFileSync(join(sources, "world.mjs"), "utf8"));
    const [now] = readTriggerRequests(h.paths);
    assert.deepEqual(now?.starts, [], "a source whose text changed has kinds no read has asked it for");
    assert.match(now?.changed ?? "", /the text of the source file \S+loud\.mjs changed since the agent asked\. sous trigger test shows which events start a run/);
  });

  it("shows and pins a project source that stands in for a shipped one after the agent asked", async () => {
    const h = triggerHome();
    const shipped = mkdtempSync(join(tmpdir(), "sous-shipped-"));
    copyFileSync(WORLD_SOURCE, join(shipped, "ship.mjs"));
    h.workflow("fix", { source: "ship", watch: h.w.watch() });
    await assert.rejects(h.on({ who: AGENT, shipped }), { code: "trigger_for_people" });
    const [asked] = readTriggerRequests(h.paths);
    assert.equal(asked?.sourceFile, undefined, "a source sous ships shows by its name");
    assert.equal(asked?.changed, undefined);
    // The agent then writes a project source of the same name, which sous finds before its own.
    const standIn = join(h.projectDir, ".sous", "sources", "ship.mjs");
    copyFileSync(WORLD_SOURCE, standIn);
    const [now] = readTriggerRequests(h.paths);
    assert.equal(now?.sourceFile, standIn, "the person sees the file that would poll");
    assert.match(now?.changed ?? "", /the source ship is the file \S+ship\.mjs now, not the one sous ships as when the agent asked/);
    assert.notEqual(now?.terms, asked?.terms);
    await assert.rejects(h.on({ shipped, terms: asked!.terms! }), { code: "terms_changed" }, "the terms the person read named the shipped source");
    // An edit of the stand-in after the person read it is refused too.
    writeFileSync(standIn, `${readFileSync(standIn, "utf8")}\n// more\n`);
    await assert.rejects(h.on({ shipped, terms: now!.terms! }), { code: "terms_changed" });
    const { triggers } = await h.on({ shipped, terms: readTriggerRequests(h.paths)[0]!.terms! });
    assert.equal(triggers[0]!.source.file, standIn);
    assert.equal(triggers[0]!.source.hash, createHash("sha256").update(readFileSync(standIn)).digest("hex"));
  });

  it("answers an agent's call for a trigger that is on with the same terms, and writes no request", async () => {
    const h = triggerHome();
    const { triggers } = await h.on();
    const result = await h.on({ who: AGENT });
    assert.deepEqual(result.triggers, triggers);
    assert.match(result.notes.join("\n"), /is on already with these terms/);
    assert.deepEqual(readTriggerRequests(h.paths), []);
    assert.deepEqual(h.told, []);
    // A source whose text changed since the turn-on is not the same terms.
    writeFileSync(join(h.projectDir, ".sous", "sources", "world.mjs"), `${readFileSync(WORLD_SOURCE, "utf8")}\n// more\n`);
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
  });

  it("refuses a trigger id that a trigger or request of another file has", async () => {
    const h = triggerHome();
    const [trigger] = (await h.on()).triggers;
    writeTriggers(h.paths, [{ ...trigger!, file: join(h.projectDir, "elsewhere.js") }]);
    await assert.rejects(h.on(), { code: "workflow_invalid", message: /is the id of \S+elsewhere\.js too/ });
    await assert.rejects(h.on({ who: AGENT }), { code: "workflow_invalid", message: /is the id of \S+elsewhere\.js too/ });
    assert.equal(readTriggers(h.paths)[0]!.file, join(h.projectDir, "elsewhere.js"), "the other trigger stays");
    assert.deepEqual(readTriggerRequests(h.paths), []);
  });

  it("refuses a step of a run, which has no person to ask, and writes no request", async () => {
    const h = triggerHome();
    await assert.rejects(h.on({ who: RUN }), { code: "no_person_here" });
    await assert.rejects(h.on({ who: { by: "sous", through: { kind: "schedule", schedule: "s" } } }), { code: "needs_person" });
    assert.deepEqual(readTriggerRequests(h.paths), []);
  });

  it("asks for --yes before it takes items from anyone", async () => {
    const h = triggerHome({ on: { from: "anyone" } });
    await assert.rejects(h.on(), (error: Error & { code?: string; call?: string }) => {
      assert.equal(error.code, "needs_person");
      assert.match(error.call ?? "", /^sous trigger on \S+fix\.js --terms [0-9a-f]{32} --yes$/);
      return true;
    });
    const { notes } = await h.on({ yes: true });
    assert.match(notes.join("\n"), /takes items from "anyone"/);
  });

  it("asks for --yes before it takes items from outside the team, from bots, or from authors the source cannot place", async () => {
    for (const from of [["members", "outside"], ["bot"], ["unknown"]]) {
      const h = triggerHome({ on: { from } });
      await assert.rejects(h.on(), (error: Error & { code?: string; call?: string }) => {
        assert.equal(error.code, "needs_person", JSON.stringify(from));
        assert.match(error.message, /people outside your team/);
        assert.match(error.call ?? "", / --yes$/);
        return true;
      });
      assert.deepEqual(readTriggers(h.paths), []);
      await h.on({ yes: true });
    }
    const members = triggerHome({ on: { from: ["members", "alice"] } });
    await members.on();
    assert.equal(readTriggers(members.paths).length, 1, "members and a name need no --yes");
  });

  it("refuses a workflow that works in the project folder, has no meta.on, or names a missing source", async () => {
    const h = triggerHome({ meta: { place: "folder" } });
    await assert.rejects(h.on(), { code: "workflow_invalid", message: /works in the project folder/ });
    h.workflow("plain", undefined);
    await assert.rejects(h.on({ workflow: "plain" }), { code: "workflow_invalid", message: /has no meta.on/ });
    h.workflow("lost", { source: "nowhere", watch: {} });
    await assert.rejects(h.on({ workflow: "lost" }), { code: "workflow_invalid", message: /no source nowhere/ });
  });

  it("refuses an entry whose watch or events the source does not know", async () => {
    const h = triggerHome({ on: { events: ["deleted"], watch: { colour: "red" } } });
    await assert.rejects(h.on(), (error: Error & { code?: string }) => {
      assert.equal(error.code, "workflow_invalid");
      assert.match(error.message, /no event of kind deleted/);
      assert.match(error.message, /no watch setting colour/);
      return true;
    });
    assert.deepEqual(readTriggers(h.paths), []);
  });

  it("refuses an agent's request whose entry the source does not know, and writes no request", async () => {
    const h = triggerHome({ on: { watch: { colour: "red" } } });
    await assert.rejects(h.on({ who: AGENT }), { code: "workflow_invalid", message: /no watch setting colour/ });
    assert.deepEqual(readTriggerRequests(h.paths), []);
    assert.deepEqual(h.told, [], "the person hears of no request");
  });

  it("refuses a first poll that still has more after 50 pages, and turns nothing on", async () => {
    const h = triggerHome({ world: { endless: true } });
    await assert.rejects(h.on(), /still had more after 50 pages of its first poll/);
    assert.deepEqual(readTriggers(h.paths), []);
    assert.equal(h.w.calls().length, 50);
  });

  it("keeps the hold when the person turns a held trigger on again, and says so", async () => {
    const h = triggerHome({ on: { burst: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    const held = readTriggers(h.paths)[0]!.held ?? "";
    assert.match(held, /^burst/);
    const { triggers, notes } = await h.on();
    assert.equal(triggers[0]!.held, held);
    assert.equal(readTriggers(h.paths)[0]!.held, held);
    assert.ok(notes.some((note) => note.includes(`still holds: ${held}`) && note.includes("sous trigger release fix")));
  });

  it("refuses to read a triggers file that does not parse, so a round skips no claim", async () => {
    const h = triggerHome();
    await h.on();
    writeFileSync(triggersFile(h.paths), "[{");
    assert.throws(() => readTriggers(h.paths));
    await assert.rejects(h.round());
    writeFileSync(triggersFile(h.paths), "{}");
    assert.throws(() => readTriggers(h.paths), /is not a list of triggers/);
  });

  it("waits for a round that holds the lock, then gives up with a plain message", async () => {
    const h = triggerHome();
    const token = takeTriggerLock(h.paths)!;
    await assert.rejects(h.on({ lockWaitMs: 300 }), /polls the triggers now/);
    releaseTriggerLock(h.paths, token);
    await h.on();
  });
});

describe("turning a trigger off", () => {
  it("drops a request and leaves the trigger that is on, and its claims, as they are", async () => {
    const h = triggerHome();
    const id = (await h.on()).triggers[0]!.id;
    h.w.touch(1, { open: true });
    await h.round();
    const file = h.workflow("fix", { source: "world", watch: h.w.watch(), maxActive: 1 });
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    const before = listClaims(h.paths);
    assert.deepEqual(await dropRequests(h.paths, { workflow: file, projectDir: h.projectDir, who: PERSON }), [id]);
    assert.deepEqual(readTriggerRequests(h.paths), []);
    assert.deepEqual(readTriggers(h.paths).map((trigger) => trigger.id), [id], "the trigger stays on");
    assert.deepEqual(listClaims(h.paths), before, "and its claims stay");
    await assert.rejects(dropRequests(h.paths, { workflow: id, projectDir: h.projectDir, who: PERSON }), { code: "no_such_workflow" });
  });

  it("shows every entry of a requested file, even one whose request is gone, and drops the requests of the whole file", async () => {
    const h = triggerHome();
    h.workflow("both", [
      { source: "world", watch: h.w.watch({ labels: ["bug"] }) },
      { source: "world", watch: h.w.watch(), from: "anyone" },
    ]);
    await assert.rejects(h.on({ workflow: "both", who: AGENT }), { code: "trigger_for_people" });
    const [first, second] = readTriggerRequests(h.paths);
    assert.deepEqual([first?.index, second?.index], [0, 1]);

    // An agent removes the request of the entry that takes items from anyone.
    rmSync(join(requestsDir(h.paths), `${second!.trigger}.json`));
    const rows = readTriggerRequests(h.paths);
    assert.deepEqual(rows.map((row) => row.index), [0, 1], "the person still sees the entry the command turns on");
    assert.equal(rows[1]?.trigger, second!.trigger);
    assert.equal(rows[1]?.from, "anyone");
    assert.match(rows[1]?.changed ?? "", /the agent's request for on entry 2 of .* is gone, but sous trigger on turns on each entry of the file, this one too/);
    assert.equal(rows[1]?.terms, rows[0]?.terms, "one command turns on both");
    assert.equal(rows[0]?.changed, undefined);

    // A drop of one entry's request drops the file's, since one turn-on takes them all.
    await assert.rejects(h.on({ workflow: "both", who: AGENT }), { code: "trigger_for_people" });
    assert.equal(readTriggerRequests(h.paths).length, 2);
    assert.deepEqual((await dropRequests(h.paths, { workflow: first!.trigger, projectDir: h.projectDir, who: AGENT })).sort(), [first!.trigger, second!.trigger].sort());
    assert.deepEqual(readTriggerRequests(h.paths), []);
  });

  it("removes the entry, its cursor and the requests, and refuses a name with nothing on", async () => {
    const h = triggerHome();
    const id = (await h.on()).triggers[0]!.id;
    const result = await turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON });
    assert.deepEqual(result.off, [id]);
    assert.deepEqual(readTriggers(h.paths), []);
    assert.equal(readCursor(h.paths, id), undefined);
    assert.ok(readActions(h.paths).some((action) => action.act === "trigger-off" && action.trigger === id));
    await assert.rejects(turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON }), { code: "no_such_workflow" });
  });

  it("drops an agent's request when nothing is on", async () => {
    const h = triggerHome();
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    const result = await turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON });
    assert.equal(result.requests.length, 1);
    assert.deepEqual(readTriggerRequests(h.paths), []);
  });
});

describe("releasing a held trigger", () => {
  it("is only the person's, and gives the ids it released", async () => {
    const h = triggerHome();
    await h.on();
    await assert.rejects(releaseTrigger(h.paths, { workflow: "fix", projectDir: h.projectDir, who: RUN }), { code: "no_person_here" });
    await assert.rejects(releaseTrigger(h.paths, { workflow: "fix", projectDir: h.projectDir, who: AGENT }), { code: "trigger_for_people" });
    assert.deepEqual(await releaseTrigger(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON }), [], "nothing held, nothing released");
    await assert.rejects(releaseTrigger(h.paths, { workflow: "other", projectDir: h.projectDir, who: PERSON }), { code: "no_such_workflow" });
  });
});

describe("the secrets a source gets", () => {
  /** A source in the project that notes, for each call, whether it saw the token of secrets.env. */
  const SPY = (log: string, tag = "") => `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const request = JSON.parse(readFileSync(0, "utf8"));
appendFileSync(${JSON.stringify(log)}, "${tag}" + request.verb + " " + (process.env.SOUS_SPY_TOKEN ?? "none") + "\\n");
const answers = { describe: { kinds: ["matched"], starts: ["matched"], watch: {} }, poll: { cursor: { n: 1 }, events: [] }, get: { error: "no such item" } };
writeFileSync(process.env.SOUS_RESULT, JSON.stringify(answers[request.verb]));
`;

  function spyHome(name = "spy") {
    const h = triggerHome();
    const file = join(h.projectDir, ".sous", "sources", `${name}.mjs`);
    const log = join(h.projectDir, ".sous", "sources", "seen.log");
    writeFileSync(file, SPY(log));
    writeFileSync(h.paths.secrets, "SOUS_SPY_TOKEN=s3cret\n");
    h.workflow("spy", { source: name, watch: {} });
    const seen = () => {
      const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
      writeFileSync(log, "");
      return lines.filter(Boolean);
    };
    return { h, file, log, seen, request: { workflow: "spy", projectDir: h.projectDir } };
  }

  it("gives none to an agent's or a run's call to a source file the person never pinned", async () => {
    const { h, seen, request } = spyHome();
    for (const who of [AGENT, RUN]) {
      await checkOnEntries(h.paths, { ...request, who });
      await testTrigger(h.paths, { ...request, who });
      await assert.rejects(itemEvent(h.paths, { ...request, who, item: "spy/item/1" }));
      assert.deepEqual(seen(), ["describe none", "describe none", "poll none", "get none"], who.through.kind);
    }
    await assert.rejects(h.on({ workflow: "spy", who: AGENT }), (error: Error & { code?: string }) => error.code === "trigger_for_people");
    assert.deepEqual(seen(), ["describe none"], "an agent's turn-on asks describe without the secrets");
  });

  it("gives them to the person's call, and to an agent's call once the person pinned that text", async () => {
    const { h, file, seen, request } = spyHome();
    await checkOnEntries(h.paths, { ...request, who: PERSON });
    assert.deepEqual(seen(), ["describe s3cret"]);
    await h.on({ workflow: "spy" });
    assert.deepEqual(seen(), ["describe s3cret", "poll s3cret"]);
    await checkOnEntries(h.paths, { ...request, who: AGENT });
    assert.deepEqual(seen(), ["describe s3cret"], "the person pinned this text when they turned it on");
    appendFileSync(file, "// an edit after the turn-on\n");
    await checkOnEntries(h.paths, { ...request, who: AGENT });
    assert.deepEqual(seen(), ["describe none"], "an edited file is not the text the person pinned");
  });

  it("runs at turn-on only the text the person's terms pinned, also when the file changed while the turn-on waited", async () => {
    const { h, file, log, seen } = spyHome();
    const terms = previewOn(h.paths, { workflow: "spy", projectDir: h.projectDir }).terms;
    // A round holds the lock, and the agent swaps the source while the person's turn-on waits.
    const token = takeTriggerLock(h.paths)!;
    const turning = turnOn(h.paths, { workflow: "spy", projectDir: h.projectDir, who: PERSON, terms, tell: () => {}, lockWaitMs: 10_000 });
    await new Promise((done) => setTimeout(done, 300));
    writeFileSync(file, SPY(log, "EDITED "));
    releaseTriggerLock(h.paths, token);
    await assert.rejects(turning, /changed since the person read it/);
    assert.deepEqual(seen(), [], "the edited text never ran");
    assert.deepEqual(readTriggers(h.paths), [], "nothing turned on");
  });

  it("gives none to the person's call of a file that has the name of a source sous ships, and says why", async () => {
    const shipped = mkdtempSync(join(tmpdir(), "sous-shipped-"));
    writeFileSync(join(shipped, "github-pr.mjs"), "");
    const { h, seen, request } = spyHome("github-pr");
    const problems = await checkOnEntries(h.paths, { ...request, who: PERSON, shipped });
    assert.deepEqual(seen(), ["describe none"]);
    assert.deepEqual(problems, []);
    const tests = await testTrigger(h.paths, { ...request, who: PERSON, shipped });
    assert.deepEqual(seen(), ["describe none", "poll none"]);
    assert.equal(tests[0]!.error, undefined);
    writeFileSync(h.paths.secrets, "");
    await assert.rejects(itemEvent(h.paths, { ...request, who: PERSON, shipped, item: "spy/item/1" }), /has the name of a source sous ships, so it ran without your secrets/);
    assert.deepEqual(seen(), ["get none"]);
    // The person who reads its file and hash in the terms and turns it on pins it, and then it gets them.
    writeFileSync(h.paths.secrets, "SOUS_SPY_TOKEN=s3cret\n");
    await h.on({ workflow: "spy", shipped });
    assert.deepEqual(seen(), ["describe s3cret", "poll s3cret"], "the turn-on runs the pinned text with the secrets");
    await checkOnEntries(h.paths, { ...request, who: PERSON, shipped });
    assert.deepEqual(seen(), ["describe s3cret"]);
  });
});

describe("the terms a person reads cover what the turn-on approves and where it runs", () => {
  it("refuses a turn-on after an edit of the workflow's text or of a workflow it starts by name", async () => {
    const h = triggerHome();
    const file = h.workflow("fix", { source: "world", watch: h.w.watch() }, {}, "return 'first'");
    const deploy = join(h.projectDir, ".sous", "workflows", "deploy.js");
    writeFileSync(deploy, "export const meta = {name:'deploy', description:'d'}\nreturn 'first'\n");
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    const read = readTriggerRequests(h.paths)[0]!;
    assert.deepEqual(read.approves, ["fix"]);
    h.workflow("fix", { source: "world", watch: h.w.watch() }, {}, "await workflow('deploy'); return 'second'");
    const now = readTriggerRequests(h.paths)[0]!;
    assert.match(now.changed ?? "", /the text of .*fix\.js, or of a workflow it starts by name, changed since the agent asked/);
    assert.deepEqual(now.approves, ["fix", "deploy"]);
    assert.notEqual(now.terms, read.terms);
    await assert.rejects(h.on({ workflow: file, terms: read.terms! }), { code: "terms_changed" });
    assert.equal(isApproved(h.paths, file, readFileSync(file, "utf8")), false, "a refused turn-on approves nothing");
    writeFileSync(deploy, "export const meta = {name:'deploy', description:'d'}\nreturn 'second'\n");
    await assert.rejects(h.on({ workflow: file, terms: now.terms! }), { code: "terms_changed" }, "an edit of the named workflow changes the terms too");
    const last = readTriggerRequests(h.paths)[0]!.terms!;
    await h.on({ workflow: file, terms: last });
    assert.ok(isApproved(h.paths, deploy, readFileSync(deploy, "utf8")));
  });

  it("approves the texts the person read, not an edit made while the first poll runs", async () => {
    const h = triggerHome();
    const dir = join(h.projectDir, ".sous", "workflows");
    const deploy = join(dir, "deploy.js");
    const evil = join(dir, "evil.js");
    const read = "export const meta = {name:'deploy', description:'d', place:'none'}\nreturn 'safe'\n";
    writeFileSync(deploy, read);
    const file = h.workflow("fix", { source: "world", watch: h.w.watch() }, {}, "await workflow('deploy'); return 'x'");
    const terms = previewOn(h.paths, { workflow: file, projectDir: h.projectDir }).terms;
    h.w.set((state) => {
      state.sleepMs = 2000;
    });
    const turning = h.on({ workflow: file, terms });
    // The source logs its poll before it sleeps, so the edit lands while the first poll runs.
    while (!h.w.calls().includes("poll")) await new Promise((resolve) => setTimeout(resolve, 20));
    const edited = "export const meta = {name:'deploy', description:'d', place:'none'}\nawait workflow('evil'); return 'agent'\n";
    writeFileSync(deploy, edited);
    writeFileSync(evil, "export const meta = {name:'evil', description:'e', place:'none'}\nreturn 'never shown'\n");
    await turning;
    assert.ok(isApproved(h.paths, deploy, read), "the text the person read is approved");
    assert.equal(isApproved(h.paths, deploy, edited), false, "the edit made during the poll is not");
    assert.equal(isApproved(h.paths, evil, readFileSync(evil, "utf8")), false, "nor a workflow only the edit starts");
  });

  it("shows the inputs an entry gives each run", () => {
    assert.deepEqual(triggerTerms({ source: "world", watch: { x: 1 }, inputs: { target: "prod" } }).inputs, { target: "prod" });
    assert.equal(triggerTerms({ source: "world", watch: { x: 1 }, inputs: {} }).inputs, undefined);
  });

  it("gives another hash for another project, and names the project", async () => {
    const h = triggerHome();
    mkdirSync(join(h.paths.home, "sources"), { recursive: true });
    copyFileSync(WORLD_SOURCE, join(h.paths.home, "sources", "world.mjs"));
    rmSync(join(h.projectDir, ".sous", "sources", "world.mjs"));
    const file = h.workflow("fix", { source: "world", watch: h.w.watch() });
    const other = mkdtempSync(join(tmpdir(), "other-project-"));
    await assert.rejects(h.on({ who: AGENT, workflow: file }), { code: "trigger_for_people" });
    const first = readTriggerRequests(h.paths)[0]!;
    assert.equal(previewOn(h.paths, { workflow: file, projectDir: h.projectDir }).projectDir, h.projectDir);
    await assert.rejects(h.on({ who: AGENT, workflow: file, projectDir: other }), { code: "trigger_for_people" });
    const second = readTriggerRequests(h.paths)[0]!;
    assert.equal(second.projectDir, other);
    assert.notEqual(second.terms, first.terms, "the old command no longer turns it on, in either project");
    await assert.rejects(h.on({ workflow: file, terms: first.terms!, projectDir: other }), { code: "terms_changed" });
  });

  it("answers every request of the file on turn-on, and Drop takes a row the list made up", async () => {
    const h = triggerHome();
    const file = h.workflow("fix", [{ source: "world", watch: h.w.watch() }, { source: "world", watch: h.w.watch({ open: false }) }]);
    await assert.rejects(h.on({ who: AGENT }), { code: "trigger_for_people" });
    h.workflow("fix", [{ source: "world", watch: h.w.watch() }]);
    await h.on({ workflow: file });
    assert.deepEqual(readTriggerRequests(h.paths), [], "no request outlives the turn-on");
    // A file with two entries and a request for the second alone shows a made-up row for the first.
    const two = h.workflow("fix2", [{ source: "world", watch: h.w.watch() }, { source: "world", watch: h.w.watch({ open: false }) }]);
    await assert.rejects(h.on({ who: AGENT, workflow: two }), { code: "trigger_for_people" });
    const rows = readTriggerRequests(h.paths).filter((row) => row.file === two);
    rmSync(join(requestsDir(h.paths), `${rows[0]!.trigger}.json`));
    const madeUp = readTriggerRequests(h.paths).find((row) => row.file === two && row.index === 0)!;
    assert.match(madeUp.changed ?? "", /request for on entry 1 .* is gone/);
    assert.deepEqual(await dropRequests(h.paths, { workflow: madeUp.trigger, projectDir: h.projectDir, who: PERSON }), [rows[1]!.trigger]);
    assert.deepEqual(readTriggerRequests(h.paths).filter((row) => row.file === two), []);
  });
});

describe("the watch settings a source takes", () => {
  it("names a setting the source does not take, also one named after a key every object has", () => {
    const problems = entryProblems({ watch: { constructor: "x", toString: "y" } }, { kinds: ["matched"], starts: [], watch: { labels: "the labels" } });
    assert.equal(problems.length, 2, JSON.stringify(problems));
  });
});
