// A workflow's page by its file's base name. Home's Next row and a run's schedule mark link to
// /workflows/<base name>, the name sous schedule on takes, while the catalog names a workflow by
// its name: line. workflowView finds the file by its base name when no workflow has that name,
// with the same project rules, and keeps the workflow's own name.

import assert from "node:assert/strict";
import { test } from "node:test";
import { workflowView } from "../src/catalog.js";
import { flow, homeFlow, place, projectFlow } from "./helpers/page-schedules.js";

/** A workflow file whose name: line says `name`. */
const named = (name: string) => flow().replace(/^---\n/, `---\nname: ${name}\n`);

test("a project's file triage.md with name: triager is found as triager and as triage", (t) => {
  const { home, billing } = place(t);
  const file = projectFlow(billing, "triage", named("triager"));

  for (const asked of ["triager", "triage"]) {
    const view = workflowView(home, billing, asked, billing);
    assert.equal(view?.file, file, `asked as ${asked}`);
    assert.equal(view.name, "triager");
  }
  // Without ?project, as a typed URL has it, the base name finds the serve folder's file too.
  assert.equal(workflowView(home, billing, "triage")?.file, file);
});

test("a home folder's file triage.md with name: triager is found as triage with ?project=~ and from a project", (t) => {
  const { home, billing } = place(t);
  const file = homeFlow(home, "triage", named("triager"));

  assert.equal(workflowView(home, billing, "triage", "~")?.file, file);
  const fromProject = workflowView(home, billing, "triage", billing);
  assert.equal(fromProject?.file, file);
  assert.equal(fromProject.name, "triager");
});

test("a name match wins over another file's base name", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "triage", named("triager"));
  const other = projectFlow(billing, "other", named("triage"));

  const view = workflowView(home, billing, "triage", billing);
  assert.equal(view?.file, other);
  assert.equal(view.name, "triage");
});

test("a base name that no file has still finds nothing", (t) => {
  const { home, billing } = place(t);
  projectFlow(billing, "triage", named("triager"));
  assert.equal(workflowView(home, billing, "missing", billing), undefined);
});
