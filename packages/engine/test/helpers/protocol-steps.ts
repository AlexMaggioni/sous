// A workflow whose steps run on the fake programs with the run's MCP endpoint open, as the worker
// runs them: each session gets sous's server, so the fakes' report calls reach the endpoint.

import { openEndpoint } from "../../src/protocol/endpoint.js";
import { createSteps, type StepsOptions } from "../../src/steps/steps.js";
import { runWorkflow, type JournalEntry, type WorkflowRunOptions } from "../../src/workflow.js";
import { fakePlace, onFakes } from "./fake-steps.js";

for (const name of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[name];

/** The fake programs and the model each harness runs in these tests. */
export const PROGRAMS = [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-6.1-sol"],
] as const;

/** A script with the meta every run needs, around the lines given. */
export const scriptOf = (lines: string) => `export const meta = { name: 'protocol', description: 'steps that end on a report' }\n${lines}`;

/**
 * Runs the script with the fakes on these rules and an open endpoint, and gives the script's
 * result, the journal rows of its agent steps and the fakes' turn lines. The endpoint closes and
 * the programs stop before it returns. `confirm` answers a question the run waits on, as the
 * person's reply after sous join. `onAgentStart` and `onAgentEnd` see each call start and end.
 * `steps` adds to the steps module's options, such as the run's queue.
 */
export async function runOnEndpoint(rules: object[], script: string, extra: Pick<WorkflowRunOptions, "confirm" | "onAgentStart" | "onAgentEnd"> = {}, steps: Pick<StepsOptions, "queue"> = {}) {
  const place = fakePlace(rules);
  const endpoint = await openEndpoint();
  const agent = createSteps(onFakes(place, { endpoint, ...steps }));
  const journal: JournalEntry[] = [];
  try {
    const run = await runWorkflow(script, { agent, persistLogs: false, cwd: place.cwd, onAgentJournal: (entry) => journal.push(entry), ...extra });
    return { run, journal, lines: place.lines() };
  } finally {
    await agent.dispose();
    await endpoint.close();
  }
}
