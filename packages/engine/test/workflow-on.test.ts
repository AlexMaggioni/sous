import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkInputs, workflowExtras } from "../src/workflows/meta.js";

// meta.on names the outside events that start a workflow. sous reads it once, with the rest of
// the meta, and a workflow with meta.on gets the input event from sous.

const base = { name: "w", description: "d" };

describe("meta.on", () => {
  it("reads one entry, or a list of them, with every setting", () => {
    const one = workflowExtras({ ...base, on: { source: "github-pr", watch: { repo: "acme/api" } } });
    assert.deepEqual(one.on, [{ source: "github-pr", watch: { repo: "acme/api" }, inputs: {} }]);
    assert.equal(one.metaProblems, undefined);
    const two = workflowExtras({
      ...base,
      inputs: { mode: { type: "string", default: "fix" } },
      on: [
        { source: "github-pr", watch: { repo: "acme/api" }, events: ["opened"], from: "me", inputs: { mode: "review" }, every: "2m", budget: 5, maxActive: 2, perDay: 10, burst: 3 },
        { source: "linear-issue", watch: { assignee: "me", labels: ["bug"] }, from: ["member", "sam"] },
      ],
    });
    assert.equal(two.metaProblems, undefined);
    assert.deepEqual(two.on?.[0], { source: "github-pr", watch: { repo: "acme/api" }, inputs: { mode: "review" }, events: ["opened"], from: "me", every: "2m", budget: 5, maxActive: 2, perDay: 10, burst: 3 });
    assert.deepEqual(two.on?.[1]?.from, ["member", "sam"]);
  });

  it("adds the required input event, which a person can give and the entry cannot", () => {
    const extras = workflowExtras({ ...base, inputs: { mode: "what to do" }, on: { source: "world", watch: {}, inputs: { mode: "fix" } } });
    assert.equal(extras.metaProblems, undefined);
    assert.deepEqual(extras.inputs.event, { type: "json", required: true, description: "the outside event that started the run" });
    assert.match(checkInputs(extras, { mode: "fix" }).problems.join("\n"), /missing input --event/);
    assert.deepEqual(checkInputs(extras, { mode: "fix", event: { key: "k" } }).problems, []);
  });

  it("reports each wrong setting by its place", () => {
    const problems = (on: unknown, extra: Record<string, unknown> = {}) => workflowExtras({ ...base, ...extra, on }).metaProblems ?? [];
    assert.match(problems([]).join("\n"), /meta.on must be an entry/);
    assert.match(problems("github-pr").join("\n"), /meta.on must be an object/);
    assert.match(problems({ source: "../x", watch: {} }).join("\n"), /meta.on.source must name a source/);
    assert.match(problems({ source: "s", watch: [] }).join("\n"), /meta.on.watch must be an object/);
    assert.match(problems({ source: "s", watch: {}, when: "now" }).join("\n"), /meta.on.when is not a setting/);
    assert.match(problems({ source: "s", events: [] }).join("\n"), /meta.on.events must be a list/);
    assert.match(problems({ source: "s", from: "everyone" }).join("\n"), /meta.on.from must be/);
    assert.match(problems({ source: "s", every: "often" }).join("\n"), /meta.on.every must be a time/);
    assert.match(problems({ source: "s", burst: 0 }).join("\n"), /meta.on.burst must be a whole number above 0/);
    assert.match(problems({ source: "s", maxActive: 1.5 }).join("\n"), /meta.on.maxActive/);
    assert.match(problems([{ source: "s" }, { source: "s", perDay: -1 }]).join("\n"), /meta.on\[1\].perDay/);
  });

  it("checks each entry's inputs against the workflow's inputs", () => {
    const problems = workflowExtras({ ...base, inputs: { mode: "what to do" }, on: [{ source: "s", inputs: {} }, { source: "s", inputs: { mode: "x", extra: 1 } }] }).metaProblems ?? [];
    assert.match(problems.join("\n"), /meta.on\[0\].inputs: missing input mode/);
    assert.match(problems.join("\n"), /meta.on\[1\].inputs: unknown input extra/);
  });

  it("refuses an input named event, given or declared", () => {
    assert.match(workflowExtras({ ...base, inputs: { event: "mine" }, on: { source: "s" } }).metaProblems!.join("\n"), /meta.inputs.event/);
    assert.match(workflowExtras({ ...base, on: { source: "s", inputs: { event: 1 } } }).metaProblems!.join("\n"), /meta.on.inputs: sous gives the input event/);
  });

  it("changes nothing for a workflow without meta.on", () => {
    const extras = workflowExtras({ ...base, inputs: { event: "a name a workflow may use" } });
    assert.equal(extras.on, undefined);
    assert.equal(extras.metaProblems, undefined);
    assert.equal(extras.inputs.event?.type, "string");
  });
});
