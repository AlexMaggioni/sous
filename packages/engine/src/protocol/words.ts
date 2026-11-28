// What sous tells an agent on the protocol, byte for byte: the lines for the system prompt, the
// stop hook's text, the prompts sous writes itself, and the tools as sous lists them to MCP. These
// are sous's own words, so none of them counts in a call's hash: a new wording never makes an old
// run redo its turns. Nothing here does I/O.
//
// The server is always named sous, so both programs show its tools to the model as
// mcp__sous__report, mcp__sous__say and mcp__sous__start, and the words name them that way. MCP
// itself lists them by their short names, as TOOL_DEFINITIONS has them.

/**
 * The words sous says to an agent.
 *
 * - `system` goes in the system prompt on Claude Code and in the developer instructions on Codex,
 *   for the whole session. Its lines join with "\n", in order, with no line break after the last.
 *   A line with `tool` is there only when the session lists that tool. The first line names all
 *   three tools whatever the session lists.
 * - `stopHook` is the reason the stop hook gives when a turn tries to end with no accepted report.
 *   It refuses the stop once per turn, and the agent goes on in the same turn. It is one line.
 * - `statusQuestion` is the turn sous sends, once, when a turn ended with no report and the hook
 *   did not get one.
 * - `continuation` is the turn after a `working` report, and after the person leaves a session
 *   they stepped into.
 * - `newMessages` is the turn sous starts because the session's queue holds something. The
 *   messages go in the note block.
 * - `roomOpens` is a member's first room turn. The room's rules go in the note block.
 *
 * sous writes a turn's prompt only when nobody else gave that turn any text.
 */
export const WORDS = {
  system: [
    { text: "You work as one step of a sous run. sous gives you the tools mcp__sous__report, mcp__sous__say and mcp__sous__start." },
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
  roomOpens: "The room opens.",
} as const;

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
