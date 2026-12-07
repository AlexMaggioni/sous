// A home folder's workflow read as a project's (decision 72). The service serves from the person's
// home folder, and with the default SOUS_HOME, <HOME>/.sous, that folder's project reads
// <HOME>/.sous/workflows, the home's workflows folder. The workflow shows twice, as the user's and
// as the home folder project's, and both copies carry the command to type in a project
// (decision 8), so the page offers no Turn on that would make an entry for the home folder.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { workflowRows, workflowView } from "../src/catalog.js";
import { ensureHome, homePaths } from "../src/home.js";
import { block, flow, homeFlow, projectFlow } from "./helpers/page-schedules.js";

/** A temp folder standing for the person's home folder, with its real path. It goes when the test ends. */
function personHome(t: { after(fn: () => void): void }): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sous-home-folder-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("served from HOME with SOUS_HOME at <HOME>/.sous, the home folder project's copy carries the command", (t) => {
  const me = personHome(t);
  const home = ensureHome(homePaths(join(me, ".sous")));
  const file = homeFlow(home, "triager", flow(...block("0 9 * * *")));

  // The workflow shows twice, as the home folder project's and as the user's.
  assert.deepEqual(
    workflowRows(home, me).map((row) => [row.name, row.project?.dir ?? "~"]),
    [
      ["triager", me],
      ["triager", "~"],
    ],
  );
  const asProject = workflowView(home, me, "triager", me);
  assert.equal(asProject?.file, file);
  assert.equal(asProject.project?.dir, me);
  assert.equal(asProject.schedule?.command, "sous schedule on triager");
  assert.equal(workflowView(home, me, "triager", "~")?.schedule?.command, "sous schedule on triager");
});

test("the serve folder reached through a link to HOME still reads the copy as the home folder's", (t) => {
  const me = personHome(t);
  const home = ensureHome(homePaths(join(me, ".sous")));
  homeFlow(home, "triager", flow(...block("0 9 * * *")));
  const outside = personHome(t);
  const link = join(outside, "me");
  symlinkSync(me, link);

  const asProject = workflowView(home, link, "triager", link);
  assert.equal(asProject?.project?.dir, link);
  assert.equal(asProject.schedule?.command, "sous schedule on triager");
});

test("a project's own workflow, outside the home's workflows folder, still has no command", (t) => {
  const me = personHome(t);
  const home = ensureHome(homePaths(join(me, ".sous")));
  const project = join(me, "web");
  mkdirSync(project);
  projectFlow(project, "triager", flow(...block("0 9 * * *")));

  const schedule = workflowView(home, project, "triager", project)?.schedule;
  assert.ok(schedule, "the workflow has a schedule");
  assert.equal("command" in schedule, false);
});
