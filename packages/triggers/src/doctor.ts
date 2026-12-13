// The doctor's checks of a trigger that is on (design 8.8), past its file: each connector it runs
// answers describe. The part's checks() calls these for each trigger on whose file reads.

import type { DoctorCheck } from "@sous-run/sdk";
import { connectorsOf } from "./calls.js";
import { connectorEntry } from "./connector-entry.js";
import type { Trigger } from "./file.js";
import { serverEnv } from "./home.js";
import { callConnector, connectorEnv } from "./runner.js";

/** How long the doctor waits for a connector's describe, in milliseconds. */
const DESCRIBE_LIMIT_MS = 10_000;

/**
 * The checks of one trigger that is on, in the project `project`. The rules:
 *
 * - Each connector the trigger runs gets one check: the source's is named `trigger <name>
 *   connector`, and the report's, when it is another connector, `trigger <name> report connector`.
 * - A connector whose entry is not found fails with connectorEntry's sentence, so an npm
 *   connector that is not installed says to turn the trigger on again.
 * - Else the connector runs describe, with no secret and the limit `limitMs`. An answer that
 *   passes the protocol's check is ok, and a failure gives the runner's sentence.
 * - A failed check's text starts with the project folder. A trigger with no connector gets none.
 */
export async function triggerChecks(home: string, project: string, trigger: Trigger, limitMs = DESCRIBE_LIMIT_MS): Promise<DoctorCheck[]> {
  const settings = [...new Set(connectorsOf(trigger))];
  return Promise.all(
    settings.map(async (setting): Promise<DoctorCheck> => {
      const name = setting === trigger.connector ? `trigger ${trigger.name} connector` : `trigger ${trigger.name} report connector`;
      const found = connectorEntry(setting, project, home, trigger.name);
      if ("problem" in found) return { name, state: "failed", text: `${project}: ${found.problem}` };
      try {
        await callConnector({ entry: found.entry, name: setting, verb: "describe", request: {}, env: connectorEnv(serverEnv(), {}), timeoutMs: limitMs });
        return { name, state: "ok", text: "ok" };
      } catch (error) {
        return { name, state: "failed", text: `${project}: ${(error as Error).message}` };
      }
    }),
  );
}
