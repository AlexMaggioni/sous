// The plan of a run (design 17.1): the workflow after reading. Each text is final, with its inputs
// filled in and its files read, and each agent step's settings are resolved through the layers.
// run.json holds it under `plan`. The files ticket makes it, and the runs tickets read it.

import type { McpServer } from "@sous-run/harnesses";
import type { Avatar } from "@sous-run/sdk";

/** A workflow after reading. A run from a prompt has a plan of one agent step with the id `main`. */
export interface Plan {
  /** The workflow's name. */
  name: string;
  /** The context, or undefined when the workflow has none. */
  context?: string;
  /** In the file's order. The first is where a frame starts. */
  steps: PlanStep[];
  /** The named results, a name and the <step>/<file> it gives, when the workflow has any (triggers design 8.5). The run's view reads the root plan's. */
  results?: Record<string, string>;
  /** The run's plan only: the plan of each helper its agents started, by the helper's frame path (8.3). */
  helpers?: Record<string, Plan>;
}

/** A step of a plan, of one of the five kinds. */
export type PlanStep = AgentStep | ApprovalStep | ScriptStep | WorkflowStep | ParallelStep;

/** What every step has. */
export interface StepBase {
  /** The step's id, unique in its plan. */
  id: string;
  /** Never empty. An exit's `to` is a step id of the same plan, or "done". */
  exits: Exit[];
  /** Artifact references, as written: "<step>/<name>" (7.3). */
  inputs: string[];
  /** The cap on the step's entries in its frame. Left out, there is none. */
  maxEntries?: number;
}

/** A way out of a step. */
export interface Exit {
  /** How the agent, the script's outcome or the person picks it. */
  name: string;
  /** The step id it goes to, or "done". */
  to: string;
  /** Prose for whoever picks: when to take this exit. */
  when?: string;
}

/** A step an agent session does. */
export interface AgentStep extends StepBase {
  /** The step's kind. */
  kind: "agent";
  /** The step's prompt, final. */
  prompt: string;
  /** The session key: the step's `session` name, or its id. */
  session: string;
  /** True when the step starts a new session at each entry instead of going on with its session. */
  fresh: boolean;
  /** The session's settings, resolved through the layers. */
  settings: SessionSettings;
  /** The files the step must save before it hands off. */
  outputs: Output[];
  /** The scripts that run, in order, when the agent hands off. */
  handoff: Script[];
  /** Whether the agent may start helpers, how many one entry may start, and how deep they go. */
  helpers: { mode: "off" | "on" | "ask"; max: number; depth: number };
}

/** The settings of a session, resolved. */
export interface SessionSettings {
  /** The agent's name and file, or neither for a plain session. */
  agent?: string;
  /** The agent's file. */
  agentFile?: string;
  /** The program the session runs on. */
  harness: "claude" | "codex";
  /** The model. Left out, the program's own default. */
  model?: string;
  /** The reasoning effort. Left out, the program's own default. */
  effort?: string;
  /** The role instructions. */
  instructions?: string;
  /** The skills the session may use, by name. */
  skills?: string[];
  /** As McpServer of the harness package. */
  mcpServers?: McpServer[];
  /** The tools the session may use, and those it may not. */
  tools?: { allow?: string[]; deny?: string[] };
  /** The names of the secrets of ~/.sous/secrets.env the session gets as variables (triggers design 8.4). sous reads their values when each turn starts. */
  secrets?: string[];
  /** The avatar the page draws for the session. */
  avatar: Avatar;
}

/** A file a step saves for the steps after it. */
export interface Output {
  /** The file's name. */
  file: string;
  /** What the file holds, for the agent that writes it. */
  description?: string;
  /** A JSON Schema, for a JSON file. */
  schema?: Record<string, unknown>;
}

/** A script file by its path from the project folder, or a command line for bash. */
export type Script = { script: string; args: string[] } | { run: string };

/** A step that waits for the person to pick an exit. */
export interface ApprovalStep extends StepBase {
  /** The step's kind. */
  kind: "approval";
  /** What the person reads, final. */
  text: string;
}

/** A step that runs a script with no agent. */
export interface ScriptStep extends StepBase {
  /** The step's kind. */
  kind: "script";
  /** What runs. */
  command: Script;
  /** A step id or "done". Undefined blocks the run on a failure. */
  onFail?: string;
  /** The files the script must save. */
  outputs: Output[];
  /** The names of the secrets of ~/.sous/secrets.env the script gets as variables (triggers design 8.4). sous reads their values when it starts. */
  secrets?: string[];
}

/** A step that runs another workflow as a frame of its own. */
export interface WorkflowStep extends StepBase {
  /** The step's kind. */
  kind: "workflow";
  /** The nested workflow, read and resolved, with the values of `with` bound. */
  plan: Plan;
}

/** A step that runs its branches at once, each as a frame of its own. */
export interface ParallelStep extends StepBase {
  /** The step's kind. */
  kind: "parallel";
  /** A branch written as one step is a plan of that one step, whose id is the branch's id. */
  branches: { id: string; plan: Plan }[];
}
