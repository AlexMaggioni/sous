// The doctor's checks of a trigger that is on (design 8.8), past its file: each connector it runs
// answers describe, and each secret its file names is in secrets.env. The part's checks() calls
// these for each trigger on whose file reads.

import type { DoctorCheck } from "@sous-run/sdk";
import { connectorsOf } from "./calls.js";
import { connectorEntry } from "./connector-entry.js";
import type { Trigger } from "./file.js";
import { homeFiles, readSecrets, serverEnv } from "./home.js";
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
 * - The trigger gets the check secretsCheck gives, after its connector checks.
 * - A failed check's text starts with the project folder. A trigger with no connector gets no
 *   connector check.
 */
export async function triggerChecks(home: string, project: string, trigger: Trigger, limitMs = DESCRIBE_LIMIT_MS): Promise<DoctorCheck[]> {
  const settings = [...new Set(connectorsOf(trigger))];
  const connectors = await Promise.all(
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
  const secrets = secretsCheck(home, project, trigger);
  return secrets ? [...connectors, secrets] : connectors;
}

/**
 * The secrets check of one trigger that is on, named `trigger <name> secrets` (choice 37). The
 * rules:
 *
 * - The names are those the trigger's file gives: its `secrets`, its report's `secrets`, and its
 *   webhook's bearer, token or signature. A trigger that names none gets no check.
 * - The connector's describe lists the secrets of every verb, so it is not the list: a trigger that
 *   polls would fail for a webhook secret it never reads.
 * - Each name must be in secrets.env with a value that is not empty, as a webhook's proof needs.
 * - A failed check names each missing secret and the file's path, never a value. A file that
 *   cannot be read fails with its path and the reason.
 */
function secretsCheck(home: string, project: string, trigger: Trigger): DoctorCheck | undefined {
  const proof = trigger.webhook && (trigger.webhook.bearer ?? trigger.webhook.token ?? trigger.webhook.signature);
  const names = [...new Set([...(trigger.secrets ?? []), ...(trigger.report?.secrets ?? []), ...(proof ? [proof] : [])])];
  if (names.length === 0) return undefined;
  const name = `trigger ${trigger.name} secrets`;
  const file = homeFiles(home).secrets;
  let held: Record<string, string>;
  try {
    held = readSecrets(home);
  } catch (error) {
    return { name, state: "failed", text: `${project}: sous could not read ${file}: ${(error as Error).message}` };
  }
  const missing = names.filter((one) => !held[one]);
  if (missing.length === 0) return { name, state: "ok", text: "ok" };
  const listed = missing.length === 1 ? `the secret ${missing[0]}` : `the secrets ${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}`;
  return { name, state: "failed", text: `${project}: the trigger names ${listed}, which ${file} does not hold.` };
}
