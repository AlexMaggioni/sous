// The part's stop returns once a receive's deliveries have their run requests answered, rather
// than spinning on promises that have settled. Such a spin starves every timer of its own process,
// so the test runs this same file again in a child process, as the scenario, and kills the child
// after its time limit.
//
// The scenario turns a receiving trigger on, holds the engine's answer to the run request, sends
// one accepted hook, and once the run is asked for, stops the part, with a 200 ms timer that frees
// the engine's answer. It prints "stopped" when the stop returns, then exits.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const SELF = fileURLToPath(import.meta.url);
const RECEIVER = fileURLToPath(new URL("./fixtures/receiver", import.meta.url));
const LIMIT_MS = 15_000;
/** Set in the child, which runs the scenario instead of the test. */
const SCENARIO = "SOUS_TEST_STOP_SCENARIO";

async function scenario(): Promise<void> {
  const dir = tempFolder();
  const file = `triggers:
  hooked:
    connector: ${JSON.stringify(RECEIVER)}
    settings: ${JSON.stringify({ dir, mode: "accept" })}
    secrets: [RECEIVER_SECRET]
    workflow: build
`;
  const s = await setup(triggersPart, file, new Date("2027-01-04T10:00:00.000Z"));
  await s.secrets("RECEIVER_SECRET=receiver-secret-1\n");
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  s.engine.answer = async (_start, index) => {
    await gate;
    return { status: 200, json: { id: `run-${index + 1}` } };
  };
  await s.call("POST", ["on"], { body: { project: s.project, names: ["hooked"] } });
  const answer = s.hook([s.hash, "hooked"], { body: JSON.stringify({ ids: ["one"] }) });
  await until(() => s.engine.starts.length === 1, "the run request");
  setTimeout(open, 200);
  await s.part.stop!();
  process.stdout.write("stopped\n");
  await answer;
  await s.close();
  process.exit(0);
}

if (process.env[SCENARIO]) {
  await scenario();
} else {
  test("stop returns after a receive whose run request waits on the engine", async () => {
    const child = spawn(process.execPath, ["--import", "tsx", SELF], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, [SCENARIO]: "1" } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const ended = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve(false);
      }, LIMIT_MS);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    assert.ok(ended, `The part's stop did not return within ${LIMIT_MS} ms. stderr: ${stderr}`);
    assert.equal(stdout, "stopped\n", stderr);
  });
}
