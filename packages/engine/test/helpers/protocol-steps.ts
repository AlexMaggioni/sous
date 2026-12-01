// A workflow whose steps run on the fake programs with the run's MCP endpoint open, as the worker
// runs them: each session gets sous's server, so the fakes' report calls reach the endpoint.

import { openEndpoint } from "../../src/protocol/endpoint.js";
import { createSteps, type StepsOptions } from "../../src/steps/steps.js";
import { runWorkflow, type JournalEntry, type WorkflowRunOptions } from "../../src/workflow.js";
import { fakePlace, onFakes, type FakePlace } from "./fake-steps.js";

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
 * person's reply after sous join. `onAgentStart` and `onAgentEnd` see each call start and end,
 * `onAgentAttempt` gets each attempt's controller, as a host that cancels a step does, `maxAgents`
 * caps the run's calls, `agentRetries` gives a failed step more tries, and `defaultModel` is the
 * run's config default. `runId`, `resume` and `signal` name the run, give the rows it resumes from and stop it. `onAgentJournal` gets each row
 * too, so a test keeps the rows of a run that throws. `steps` adds to the steps module's options, such as
 * the run's queue, its child lines, the machine's slots, the steering board and the activity's listener. `place` is the fakes' folder, whose `cwd` the run works in.
 * `given` is a place an earlier run used, as a resumed run finds its programs' sessions there: it
 * takes these rules, and `lines` are then the lines of this run alone.
 */
export async function runOnEndpoint(
  rules: object[],
  script: string,
  extra: Pick<WorkflowRunOptions, "confirm" | "onAgentStart" | "onAgentEnd" | "onAgentAttempt" | "maxAgents" | "defaultModel" | "runId" | "resume" | "signal" | "onAgentJournal" | "onCallRecord" | "agentRetries"> = {},
  steps: Pick<StepsOptions, "queue" | "children" | "slots" | "steering" | "onActivity"> = {},
  given?: FakePlace,
) {
  const place = given ?? fakePlace(rules);
  given?.rules(rules);
  const before = place.lines().length;
  const endpoint = await openEndpoint();
  const agent = createSteps(onFakes(place, { endpoint, ...steps }));
  const journal: JournalEntry[] = [];
  try {
    const { onAgentJournal, ...rest } = extra;
    const run = await runWorkflow(script, { agent, persistLogs: false, cwd: place.cwd, onAgentJournal: (entry) => {
      journal.push(entry);
      onAgentJournal?.(entry);
    }, ...rest });
    return { run, journal, lines: place.lines().slice(before), place };
  } finally {
    await agent.dispose();
    await endpoint.close();
  }
}
