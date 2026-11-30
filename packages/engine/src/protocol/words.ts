// What sous tells an agent on the protocol, byte for byte: the lines for the system prompt, the
// stop hook's text, the prompts sous writes itself, and the tools as sous lists them to MCP. These
// are sous's own words, so none of them counts in a call's hash: a new wording never makes an old
// run redo its turns. Nothing here does I/O.
//
// The server is always named sous, so both programs show its tools to the model as
// mcp__sous__report, mcp__sous__say and mcp__sous__start, and the words name them that way. MCP
// itself lists them by their short names, as TOOL_DEFINITIONS has them.

import type { RefusalCode, ToolName } from "./calls.js";

/**
 * The reply text of each refused call, by its code. The first sentence says what sous refused and
 * why, and the next ones what to do instead. The one who refuses may add a sentence that names
 * what is allowed or what did not fit, after this text.
 */
const REFUSALS = {
  outside_grant:
    "sous refused this call because your grant does not allow it. Use only the tools sous lists for you, and send messages only to the agents you are allowed to reach.",
  bad_arguments: "sous refused this call because its arguments do not fit the tool's input schema. Fix the arguments and call the tool again.",
  bad_result:
    "sous refused this report because its result does not fit the step's schema. Call mcp__sous__report again with a result that fits the schema.",
  ask_off:
    'sous refused this question because this step runs with questions off, and nobody will answer it. Decide for yourself, finish the task, and call mcp__sous__report with status "done" and your result.',
  no_step: "sous refused this call because no step runs now, so there is no agent to message or start. Work with the person in this session instead.",
  session_ended: "sous refused this message because an agent you sent it to has ended. Send messages only to agents that still run.",
  subagent:
    "sous refused this call because only the agent that started you reports to sous and starts helpers. Do not call mcp__sous__report or mcp__sous__start. Give your result to the agent that started you, as your final answer.",
  name_taken: "sous refused this start because another agent of the run has that name. Call mcp__sous__start again with a name no other agent has.",
  limit:
    "sous refused this start because it goes past your grant's limit on helpers that run at one time, or names a model the grant does not allow. Wait until a helper finishes, or leave out the model.",
  unknown_tool: "sous refused this call because sous has no tool of that name. Use only the tools sous lists for you.",
} as const satisfies Record<RefusalCode, string>;

/**
 * The words sous says to an agent.
 *
 * - `system` holds the lines of the system words after the first, which systemWords() makes. A
 *   line with `tool` is there only when the session lists that tool.
 * - `stopHook` is the reason the stop hook gives when a turn tries to end with no accepted report.
 *   It refuses the stop once per turn, and the agent goes on in the same turn. It is one line.
 * - `statusQuestion` is the turn sous sends, once, when a turn ended with no report and the hook
 *   did not get one.
 * - `continuation` is the turn after a `working` report, and after the person leaves a session
 *   they stepped into.
 * - `newMessages` is the turn sous starts because the session's queue holds something. The
 *   messages go in the note block.
 * - `messages` opens the note block's part that delivers the session's messages. Each message
 *   follows on its own lines: "From <label>:" with the sender's label, or with `person` for the
 *   person's, then the text as the sender wrote it. A blank line comes before each message.
 * - `roomOpens` is a member's first room turn. The room's rules go in the note block.
 * - `schemaNote` goes in the note block of each turn of a step with a schema, followed by the
 *   schema's JSON. A room's decider gets the room's schema the same way.
 * - `reported` is the reply to a report sous took while a step runs.
 * - `noStepReport` is the reply to a `report` in a session `sous join` opened on a run with no
 *   worker, or in a session whose step ended. No step runs then, so sous takes the report and
 *   changes nothing.
 * - `stepUnknown` is the reply to a `report` in a session `sous join` opened on a resumed run,
 *   before a turn of its step ran on the run's worker, so sous cannot check the report yet.
 * - `deciderOnly` follows the bad_result text when a room member other than the decider sent a
 *   result in a turn of the room's talk.
 * - `noDecider` follows the bad_result text when a member of a room with no decider sent a result
 *   in a turn of the room's talk.
 * - `joinedNoResult` refuses, with bad_result, a done report with no result from a session `sous
 *   join` opened, on a step with no schema. sous never sees the text of the person's turn.
 * - `refusals` is the reply text of a refused call, one per refusal code.
 *
 * sous writes a turn's prompt only when nobody else gave that turn any text.
 */
export const WORDS = {
  system: [
    { text: '- When the task is finished, call mcp__sous__report with status "done" and your result.' },
    { text: '- When you end a turn with work left, call mcp__sous__report with status "working" and say what is left.' },
    { text: '- When you need the person, call mcp__sous__report with status "question", or use your question tool.' },
    { text: "- mcp__sous__say sends a message to another agent you are allowed to reach.", tool: "say" },
    { text: "- mcp__sous__start starts a helper agent on a task of its own. Its result comes back to you.", tool: "start" },
    { text: "The last report of a turn is the one that counts. What you write as text is for the log." },
  ],
  stopHook:
    'You have not reported to sous in this turn. Call mcp__sous__report with status "done" and your result, "working" if work is left, or "question" if you need the person. Then end your turn.',
  statusQuestion: 'Call mcp__sous__report with your status: "done" with your result, "working", or "question".',
  continuation: "Continue the task.",
  newMessages: "You have new messages.",
  messages: "Messages sent to you since your last turn:",
  person: "the person",
  roomOpens: "The room opens.",
  schemaNote: "The result of mcp__sous__report must fit this JSON schema:",
  reported: "sous took this report. The last report of a turn is the one that counts.",
  noStepReport: "sous took this report, but no step runs now, so it changes nothing. Work with the person in this session.",
  stepUnknown: "sous refused this report because the run resumed and sous does not know this session's step yet. Work with the person. Once they leave, the step goes on, and its agent reports then.",
  deciderOnly: "In this room only the decider's report carries a result. Call mcp__sous__report again with no result.",
  noDecider: "This room has no decider, so no member's report carries a result. Call mcp__sous__report again with no result.",
  joinedNoResult: "sous refused this report because it says done with no result, and sous does not see the text of your turn. Call mcp__sous__report again with the answer in result.",
  refusals: REFUSALS,
  /**
   * The text of a child's message to its parent, which sous writes, after "From <child>:" in the
   * note block. A done report's result follows as JSON on the next line.
   */
  child: {
    done: "It reported done.",
    doneWith: "It reported done, with this result:",
    failed: (reason: string) => `It failed: ${reason}`,
    asked: "It asked the person a question, and waits for the answer.",
    /** The reason a child's parent hears when the person stopped the child. */
    stopped: "the person stopped it with sous stop --step.",
  },
  /** The reply to an accepted say, with the recipients' labels in the order the call named them. */
  said: (labels: readonly string[]) =>
    labels.length < 2 ? `Sent to ${labels.join("")}. It reads it at the start of its next turn.` : `Sent to ${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}. Each reads it at the start of its next turn.`,
  /**
   * The note sous steers into a turn that reported working and still runs, once per turn, when a
   * message reaches its session's queue (steps/waiting-note.ts). It is not a message: no row
   * delivers it.
   */
  messageWaits: "A message waits for you. You read it once you end this turn with mcp__sous__report, so stop waiting and end the turn.",
  /**
   * The reply to an accepted start, which launched the helper `name`. The parent reads the
   * helper's result in a later turn, so it ends its turn rather than wait inside it.
   */
  started: (name: string) => `Started ${name}. Its result comes to you in a later turn, once you end this one with mcp__sous__report and status "working", so do not wait or sleep for it.`,
  /**
   * The reply to a start whose name has a line under this parent already: it gives that helper
   * back and launches nothing. It holds for a helper that still runs and for one that has finished
   * or ended, whose news may have reached the parent already.
   */
  givenBack: (name: string) => `${name} is your helper already, from an earlier start, so sous started nothing new. Its result, or why it ended, comes to you in a later turn if it has not come already.`,
  /** The sentences a refused say or start adds after the refusal, before the labels in reach. */
  grant: {
    outOfReach: (labels: readonly string[]) => `You cannot reach ${labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`}.`,
    allOutsideRoom: '"all" names the members of a room, and this turn is in no room.',
    noStart: "Your grant does not let you start helpers.",
    /** A start in a turn of a room's talk, whose grant has no `start`. */
    roomTurn: "A room turn cannot start helpers. The room's order ends your turn, so a helper's result would reach nobody.",
    /** A start past the grant's `max`. */
    overMax: (max: number) => `Your grant lets ${max} ${max === 1 ? "helper" : "helpers"} of yours run at one time, and ${max === 1 ? "one runs" : "that many run"} now.`,
    /** A start whose model is not the one the grant names. */
    notModel: (model: string, allowed: string) => `Your grant lets your helpers use only the model ${allowed}, not ${model}.`,
    /**
     * A start whose model the parent's program cannot run, since a helper runs on its parent's
     * program. A bare model name routes by the run's model routing, so the sentence says to write
     * the model with the parent's program, or to leave it out.
     */
    otherProgram: (model: string, program: string) =>
      `A helper runs on your own program, ${program}, which cannot run the model ${model}. Write a model of ${program} with its program, as in ${program}/<model>, or leave the model out.`,
    /** A start whose name is empty or has a space at either end, which no script label can have. */
    badName: "A helper's name has at least one character, and no space at either end.",
  },
} as const;

/** The tools a session lists, in the order sous lists them: `report` always, then those of `tools`. */
export function listedTools(tools: readonly ToolName[]): ToolName[] {
  return TOOL_DEFINITIONS.map((tool) => tool.name).filter((name) => name === "report" || tools.includes(name));
}

/** The tools by the names the model sees, joined as "A", "A and B" or "A, B and C". */
function toolNames(tools: readonly ToolName[]): string {
  const names = tools.map((name) => `mcp__sous__${name}`);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * The line that ends a refused call's reply, with the labels the session may reach:
 * "You can reach: lead, reviewer.", or "You can reach no session." when it reaches none.
 */
export function reachLine(reach: readonly string[]): string {
  return reach.length === 0 ? "You can reach no session." : `You can reach: ${reach.join(", ")}.`;
}

/**
 * The system words for a session that lists `report` and `tools`. They go in the system prompt on
 * Claude Code and in the developer instructions on Codex, for the whole session. The first line
 * names only the tools the session lists, "the tool" for `report` alone, and the say and start
 * lines are there only when the session lists those tools. The lines join with "\n", with no line
 * break after the last. With all three tools listed, the text is DESIGN.md's block byte for byte.
 */
export function systemWords(tools: readonly ToolName[]): string {
  const listed = listedTools(tools);
  const first = `You work as one step of a sous run. sous gives you the tool${listed.length > 1 ? "s" : ""} ${toolNames(listed)}.`;
  const lines = WORDS.system.filter((line) => !("tool" in line) || listed.includes(line.tool)).map((line) => line.text);
  return [first, ...lines].join("\n");
}

/**
 * The three tools as sous lists them to MCP in its answer to `tools/list`, in this order. Each
 * `inputSchema` is JSON Schema data. A session lists only the tools it can use: `report` always,
 * `say` when it can reach at least one session, and `start` when its grant has it.
 *
 * `report`'s `result` takes any JSON here. The engine checks it against the step's schema when the
 * call comes, and a misfit is the tool's error in the same turn.
 */
export const TOOL_DEFINITIONS = [
  {
    name: "report",
    description:
      'Tell sous where your task stands. "done" with your result when the task is finished, "working" with what is left when you end a turn with work left, "question" with your question when you need the person. The last report of a turn counts.',
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["done", "working", "question"], description: "Where the task stands." },
        result: { description: 'With "done", your result. It must fit the step\'s schema when the step has one.' },
        message: { type: "string", description: 'With "working", what is left. With "question", the question for the person.' },
      },
      required: ["status"],
      additionalProperties: false,
    },
  },
  {
    name: "say",
    description: 'Send a message to other agents you are allowed to reach, by their labels, or to "all" in a room. It arrives at the start of their next turn.',
    inputSchema: {
      type: "object",
      properties: {
        to: {
          anyOf: [
            { type: "array", items: { type: "string" }, minItems: 1, description: "The labels of the agents to reach." },
            { type: "string", enum: ["all"], description: "Every member of the room this turn is in." },
          ],
        },
        text: { type: "string", description: "The message." },
      },
      required: ["to", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "start",
    description: "Start a helper agent on a task of its own. It answers with the helper's name at once, and the helper's result comes back to you in a later turn.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The helper's label. No other agent of the run may have it." },
        prompt: { type: "string", description: "The helper's task, as typed. A slash command runs as in a new session." },
        model: { type: "string", description: "The helper's model. When your grant names a model, only that one. Left out, the grant's model, else yours." },
      },
      required: ["name", "prompt"],
      additionalProperties: false,
    },
  },
] as const;
