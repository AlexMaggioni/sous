// A queued run in the CLI (triggers design 8.6): `sous run` past the project's cap prints the id,
// and on stderr that the run waits for a slot with how many runs are ahead. `sous status` lists the
// run as queued, `sous wait` with a timeout says it still waits, and `sous wait` keeps waiting
// while it is queued, until it ends. list_runs of sous mcp takes the status queued.

import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { MCP_TOOLS } from "../src/mcp.js";
import { idOf, world } from "./helpers/world.js";

test("sous run past the cap says the run waits for a slot, sous status shows it queued, and sous wait waits through the queue", async (t) => {
  const w = await world(t);
  const go = join(w.dir, "go");
  w.write(".sous/config.json", JSON.stringify({ concurrency: 1 }));
  w.write(".sous/workflows/busy.yaml", `steps:\n  - id: work\n    run: while [ ! -f '${go}' ]; do sleep 0.1; done\n`);
  w.write(".sous/workflows/quick.yaml", "steps:\n  - id: work\n    run: echo quick\n");

  const busy = await w.sous("run", "busy");
  assert.equal(busy.code, 0, busy.err);
  assert.equal(busy.err, "");
  const first = await w.sous("run", "quick");
  assert.equal(first.code, 0, first.err);
  const one = idOf(first);
  assert.equal(first.out, `${one}\n`);
  assert.equal(first.err, `Run ${one} waits for a slot, with no run ahead of it.\n`);
  const second = await w.sous("run", "quick", "--json");
  assert.equal(second.code, 0, second.err);
  const two = (JSON.parse(second.out) as { id: string }).id;
  assert.deepEqual(JSON.parse(second.out), { id: two, queued: { ahead: 1 } });
  const third = await w.sous("run", "quick");
  assert.equal(third.err, `Run ${idOf(third)} waits for a slot, with 2 runs ahead of it.\n`);

  const status = await w.sous("status");
  assert.equal(status.code, 0, status.err);
  for (const id of [one, two]) assert.match(status.out, new RegExp(`^${id}  queued {7}quick$`, "m"));

  const timedOut = await w.sous("wait", one, "--timeout", "0.5");
  assert.deepEqual([timedOut.code, timedOut.err], [5, `Run ${one} still waits for a slot. The timeout passed.\n`]);

  const waiting = w.sous("wait", one);
  await new Promise((resolve) => setTimeout(resolve, 500));
  writeFileSync(go, "");
  const waited = await waiting;
  assert.deepEqual([waited.code, waited.err], [0, ""]);
  assert.equal(w.record(one).status, "done");
});

test("list_runs of sous mcp takes the status queued", () => {
  const list = MCP_TOOLS.find((tool) => tool.name === "list_runs")!;
  assert.ok(list.inputSchema.properties.status!.enum!.includes("queued"));
});
