// Shared parts of the fake claude and codex programs: the answer a request gets, the value
// built from a JSON schema, the rules file and the request log. Node only, no dependencies.
//
// FAKE_LOG    a file. Each request appends one JSON line to it, with the program's `pid`, so a
//             test can tell which turns shared a process. A user message with more than one text
//             (Claude: text blocks, Codex: text input items) logs them in `texts`. `resume` says
//             whether the program opened the session with a resume.
// FAKE_RULES  a JSON file with a list of rules. The first rule whose `match` regex matches the
//             prompt decides the answer. The prompt is every text of the message, joined with a
//             newline. A rule may also name a `program` (claude or codex), and on Claude a
//             `model`, the session's --model or null for none, so helpers that differ only in
//             their model can take rules of their own.
//               answer     the text, or the value when the request has a schema. A turn on
//                          sous's server takes its schema from the note block's line "The result
//                          of mcp__sous__report must fit this JSON schema: <schema>" when the
//                          request has none of its own, and its text stays the rule's words.
//               delayMs    wait this long before answering
//               initDelayMs  Claude only: wait this long between command_lifecycle started and
//                          the turn's init. Claude Code 2.1.332 took about five seconds.
//               queuedDelayMs  Claude only: the program takes in a message this rule matches
//                          this long after the message arrives, so its command_lifecycle queued
//                          frame comes that late.
//               drop       Claude only: true drops a message this rule matches. The program
//                          sends no frame for it and never runs it, and FAKE_LOG gets a steer
//                          line with state "dropped".
//               hold       wait until a file of this name exists next to FAKE_LOG, or until
//                          the request is interrupted
//               fail       fail with this message
//               limit      fail with a usage limit: { "resetsAt": epoch seconds }. With
//                          "first": true, Claude hits it before any answer. With "silent":
//                          true, Codex sends no rate-limit update before the error. Claude
//                          only: "resetsIn": seconds, in place of resetsAt, puts the reset
//                          that long after the fake hits the limit and logs it as resetsAt.
//               auth       fail as a program that is not logged in
//               exit       the program exits mid-turn with this code, as a crash does
//               stop       Claude ends its answer with this stop reason, such as refusal
//               errorInfo  Codex fails a fail rule's turn with this codexErrorInfo
//               usage      the tokens a failed or stopped turn spent:
//                          { "input", "output", "cacheRead", "cacheWrite" }
//               approval   Codex asks the client first, and logs its answer. A string is a command
//                          to run. An object has a kind: "fileChange" ({ path }), "permissions"
//                          ({ network, fileSystem }), "mcp" ({ server, tool }) for a tool call to
//                          approve, "form" ({ server, message }) for a question from an MCP
//                          server, or "question" ({ message }) for the model's own question.
//               listTools  answer with the names of the tools the session has
//               tool       run this shell command as one tool call before the answer. The
//                          delayMs and hold then last through the tool call, so a message sent
//                          meanwhile lands mid-turn. The program reads it after the tool call.
//               files      { "<path>": "<text>" }: the turn writes these files, by their path from
//                          the program's folder, before it answers, as a model's edits would. A
//                          goal writes them in its last model turn, and only when it runs to the end.
//               run        a shell command the turn runs in the program's folder after it writes
//                          its files and before it answers, as a model's Bash call would, such as
//                          a git commit. A goal runs it with its files. A failed command goes
//                          to FAKE_DEBUG, and the turn answers anyway.
//               calls      a list of tool calls the turn makes in order, after its tool, wait and
//                          question and before its files and its answer: { tool, args, server }.
//                          server names an MCP server and is "sous" when left out. The fake
//                          speaks MCP over plain HTTP JSON-RPC to the server's url with its
//                          headers: initialize, notifications/initialized and tools/list once
//                          per server, then tools/call. Only http servers work. The turn's
//                          FAKE_LOG line then comes after the calls and holds them as
//                          calls: [{ tool, args, server, reply }], server only when the entry
//                          named one. reply is { text, isError } from the result, { status } for
//                          an HTTP error, or { error } for a JSON-RPC error, an unknown server or
//                          one that cannot be reached. The turn goes on after any reply.
//                          Claude: servers come from the same places as the session's list, and
//                          the token reaches the server as a header in the server's options
//                          (headers). Before initialize the fake sends server/discover with
//                          MCP-Protocol-Version 2026-07-28, as Claude Code 2.1.332 does. A 400
//                          (what sous's endpoint gives) or a 403 falls back to initialize
//                          (protocolVersion 2025-11-25). Any other status, such as a 404, ends
//                          the call with { status }, as spike S4 saw. Each call is a
//                          tool_use named mcp__<server>__<tool> and a tool_result, and the
//                          tools/call carries _meta { "claudecode/toolUseId": <that tool_use's
//                          id> }. The step's own calls have parent_tool_use_id null. A
//                          call with no server to a tool Claude Code has built in keeps its own
//                          name and runs in the fake. The built-ins are the init tools spike S4
//                          saw from 2.1.332 (Agent, Task, AskUserQuestion, Bash, Edit,
//                          EnterPlanMode, ExitPlanMode, Monitor, NotebookEdit, Read,
//                          SendMessage, Skill, TaskStop, ToolSearch, WebSearch, Write and the
//                          rest), SubagentHandback, and the older Glob, Grep, WebFetch,
//                          TodoWrite, KillShell and BashOutput, which are not in 2.1.332's init
//                          list but which engine tests, view tests and the scenario-tools golden
//                          file use. claude's BUILT_INS lists them all. Write
//                          { file_path, content } writes the file, Edit { file_path,
//                          old_string, new_string } edits it, Read { file_path } reads it, Bash
//                          { command } runs it, and the rest answer "Done." with nothing done.
//                          Any other name with no server goes to the sous server. Before each
//                          call, and before a tool rule's call, the fake sends the client's
//                          PreToolUse hooks (see Hooks below). A deny refuses the call with
//                          reply { refused: "PreToolUse:<tool> hook error: <reason>" }, the
//                          tool_result the model sees. In permission mode dontAsk, a call that
//                          would ask for permission is refused with reply { refused: "Permission
//                          to use <tool> has been denied because Claude Code is running in don't
//                          ask mode" }, as spike S4 saw, unless allowedTools names it or a
//                          PreToolUse hook answered permissionDecision "allow". The calls that
//                          ask are Write, Edit, NotebookEdit, AskUserQuestion, a Bash command
//                          whose first word is not cat, echo, grep, head, ls, printf, pwd, tail,
//                          true or wc, and every MCP tool. allowedTools names a call by the
//                          tool's name (a "(...)" rule after it is ignored), and an MCP tool also
//                          by mcp__<server> or mcp__<server>__*. Each refusal is in
//                          permission_denials.
//                          Codex: servers come from the thread's config mcp_servers over the
//                          -c overrides, with url and http_headers, env_http_headers or
//                          bearer_token_env_var. The token reaches the server through
//                          bearer_token_env_var: the fake reads the named variable from its
//                          own environment and sends Authorization: Bearer <value>, and an
//                          unset variable fails the call. No server/discover. Each call's
//                          mcpToolCall item id is exec-<uuid>, and its tools/call carries the
//                          _meta a live 0.169.0 run recorded on 2026-11-28 (the engine-protocol
//                          probe of an MCP call and a hook): { callId: <the item's id>,
//                          "x-codex-turn-metadata": { session_id, thread_id, turn_id, model,
//                          reasoning_effort, sandbox, sandbox_mode, turn_started_at_unix_ms,
//                          codex_version "0.169.0", user_input_requested_during_turn, ... },
//                          threadId, sessionId, windowId "<thread>:0", itemId "ctc_...",
//                          progressToken }. The ids are the thread's and the turn's, a
//                          subagent thread's own for its calls. The fake opens the server's
//                          session and lists its tools before it decides on approval. A server
//                          with default_tools_approval_mode "approve", or the tool with
//                          tools.<tool>.approval_mode "approve", runs the call at once.
//                          Otherwise approval policy never runs it under dangerFullAccess and
//                          refuses it under any other sandbox, as 0.169.0 does, and any other
//                          policy asks the client first with mcpServer/elicitation/request,
//                          message 'Allow the <server> MCP server to run tool "<tool>"?' and
//                          the _meta spike S5 recorded: { codex_approval_kind: "mcp_tool_call",
//                          persist: ["session", "always"], tool_name, tool_description (from
//                          tools/list), tool_params, tool_params_display: [{ name, value,
//                          display_name }] }. The call runs only when the client accepts, and
//                          the log entry keeps the answer in approval. Each call is an
//                          mcpToolCall item, completed or failed.
//                          A rule with no calls in a session that has the sous server
//                          reports by itself (see Reports below). calls: [] makes no call, a
//                          silent turn.
//               hooks      false: the turn runs no Stop hook, as when the hook could not run
//               sleep      { ms, after }: after its calls and before its answer, the turn sleeps
//                          ms milliseconds, as Codex's clock.sleep does. A message sent into the
//                          turn ends the sleep early, as new input does in Codex. The turn then
//                          waits `after` milliseconds more (0 when left out) and reads its
//                          messages. FAKE_LOG gets { sleep: "input" | "time" | "interrupted", at }
//                          with the turn's prompt in turnPrompt, at the sleep's end, when `at` is
//                          Date.now(). Claude reads a message that ends the sleep as it reads one
//                          after a tool call.
//               compacts   true: a Codex turn ends with a contextCompaction item after the
//                          agent's last message, as Codex compacts on its own when the
//                          context is full
//               uuids      Claude only: "older" names the turn's prompt in user_message_uuid
//                          alone, as a producer older than user_message_uuids does, and "none"
//                          names it in neither field. Either way the turn's init lists no
//                          uuids. Left out, both fields name it, as Claude Code 2.1.332 does.
//               mark       Claude writes a file of this name next to FAKE_LOG once the turn
//                          has sent its result, so a test can tell the turn ran to its end
//               noSteer    Codex fails turn/steer during the turn as a Codex before 0.169.0
//                          does, with -32600 for a method it cannot parse
//               notSteerable  Codex refuses turn/steer during the turn with
//                          activeTurnNotSteerable and this turn kind, such as "compact"
//               times      apply the rule to the first N matching requests only. The count
//                          comes from earlier lines in FAKE_LOG, so it holds across processes.
//               slash      true: the rule matches only a message whose last text starts with
//                          "/", since Claude Code reads a slash command only from a message's
//                          last text block. false: only a message whose last text does not. A
//                          leading space counts, so " /x" is not a slash prompt.
//               session    the rule matches only this session's requests. A string is the
//                          session id. { "match": regex } tests the id with a regex.
//               system     a regex. The rule matches only when the session's system text matches
//                          it. Claude: the appended system prompt. Codex: developerInstructions.
//                          A session with no such text has the empty string.
//               recall     true: the answer is the canary words found in this session's earlier
//                          user messages, in the order they first came, joined with one space.
//                          A canary word is an all-caps word of four letters or more, with an
//                          optional dash and number: PLUM, KIWI, PELICAN-4417. With none the
//                          answer is "Nothing to recall." A fork's earlier messages start with
//                          its parent's. With a schema the words go in the value's "result"
//                          field, or in its first string field when it has none.
//                          A room turn, whose text starts with "Round <n>. " or whose schema has
//                          decision and next, also reads this turn's prompt, since that holds
//                          what the other members said. It says the words to all with
//                          mcp__sous__say, or says nothing when it finds none, and reports done.
//                          The decider's report carries { decision, next }: the decision is the
//                          words, or an object with the words in its first string field, and
//                          null when it finds none. It names no member to speak next.
//               status     a list of statuses the rule answers in turn, one per matching request,
//                          counted as times counts. The last one repeats once the list runs out.
//                          An entry is a status ("done", "working" or "question") or an object
//                          { status, result, message }. The answer is the status object. A field
//                          the entry gives, null included, stays as given. Left out, "done" has
//                          message null and the result the schema makes, and "working" and
//                          "question" have result null and a made-up message. With a schema the
//                          object goes over the value the schema makes. On sous's server the
//                          turn reports the entry (see Reports).
//                          Without a status rule, an answer that is a status object goes as it
//                          is, and on sous's server it is reported as a status entry.
//               goal       Claude: N. The rule matches only a prompt that starts with "/goal".
//                          The turn plays N model turns. Between two of them the session gets a
//                          user message that starts "Stop hook feedback:", as the goal's Stop
//                          hook sends. One result comes after the last. Each model turn logs a
//                          line { goal: { turn, of } }. With a schema the turn stops after its
//                          first model turn and answers the status "working", as the real
//                          program does when the schema cuts the goal short.
//                          Codex: N turns that thread/goal/set plays by itself, each with its own
//                          turn/started and turn/completed. The rule sees "/goal <objective>".
//                          Without a goal rule the goal plays one turn. test/fakes/codex says more.
//                          On both, the rule's calls play in the last model turn, before its words.
//                          Claude: a goal rule's subagent starts in the first model turn, as
//                          subagent below says, and a background one plays once the result is out.
//                          Codex also takes turnCalls, goalGap, turnDelayMs, startDelayMs and
//                          pauseFails, which test/fakes/codex describes.
//               ask        the model asks the person through the program's own question tool
//                          before it answers. A string is the question, true asks a made-up one.
//                          Claude: the fake sends a can_use_tool control request for
//                          AskUserQuestion with the input { questions: [{ question, header:
//                          "Question", options: [], multiSelect: false }] } and logs the reply as
//                          { ask: { behavior, message, interrupt } }, or { ask: { error } } when
//                          the client answers with an error. A deny with interrupt true ends the
//                          turn as Claude Code 2.1.332 does: an is_error tool result with Claude
//                          Code's own rejection text, the user text "[Request interrupted by user
//                          for tool use]", and a result error_during_execution with stop_reason
//                          tool_use and the call in permission_denials. Any other reply goes on to
//                          the answer. When --disallowedTools names AskUserQuestion the model
//                          never sees the tool, so the fake logs { ask: { skipped: "disallowed" } }
//                          and answers.
//                          Codex: the fake sends item/tool/requestUserInput with one question,
//                          id "question", header "Question", no options and isBlocking true, and
//                          logs the client's reply as { ask: { answers } } or { ask: { error } }.
//                          An error reply goes on to the answer, as the model reads the error.
//                          After an answer the turn waits for turn/interrupt and then completes as
//                          interrupted with no agent message, as 0.169.0 does when the client
//                          refuses the question and interrupts. A turn/interrupt that never comes
//                          leaves the turn waiting, so the client must send it.
//      backgroundShell     Claude only: { command, description, ambient }. The model starts a Bash
//                          command in the background after the turn's calls and before its
//                          answer: a Bash tool_use with run_in_background true, then
//                          background_tasks_changed and task_started with task_type
//                          "local_bash". The turn's Stop hooks list it with type "shell". The
//                          command never runs and its task never ends. With ambient true its
//                          task frames carry ambient, and task_started skip_transcript too, as
//                          Claude Code marks a housekeeping task. With ownTurn { delayMs, calls,
//                          answer } the task ends at once (task_notification completed, then
//                          background_tasks_changed with no tasks), and after the turn's result
//                          the program starts a turn by itself for the finished command, as a
//                          subagent's ownTurn does: init, calls, the answer (or "The command
//                          finished."), the Stop hooks, and a result with neither uuid field.
//                          The session stays running until that turn ends.
//               subagent   the model starts one of the program's own subagents after the turn's
//                          calls and before its answer, and the program plays it in the frame
//                          order the engine-protocol probes recorded: { type, description,
//                          calls, text, ends, background, delayMs, callsBeforeResult, ownTurn,
//                          lateInNextTurn }.
//                          type is the subagent's kind ("general-purpose" when left out),
//                          description its task, calls its tool calls as the calls field takes
//                          them, text its last message, and ends "completed" (the default),
//                          "failed" or "stopped". No frame carries the subagent's task text
//                          beyond the description and the Agent call's prompt. With background
//                          true the parent's turn ends first, and the subagent plays delayMs
//                          later. On Codex delayMs holds a foreground child too.
//                          Claude: an Agent tool_use { description, subagent_type, prompt, and
//                          run_in_background true in the background } with
//                          parent_tool_use_id null and its PreToolUse hooks, then task_started
//                          (task_id "a" and 16 hex digits, tool_use_id the Agent call's id,
//                          task_type "local_agent", is_backgrounded) and the client's
//                          SubagentStart hooks with { agent_id: the task id, agent_type }. Each
//                          call is a tool_use with parent_tool_use_id the Agent call's id, then a
//                          task_progress, then the PreToolUse hooks with agent_id and agent_type
//                          in their input, then its tool_result. The text comes with the same
//                          parent, then the SubagentStop hooks { stop_hook_active: false,
//                          agent_id, agent_type, agent_transcript_path, last_assistant_message },
//                          task_updated { patch: { status } } and task_notification { status,
//                          summary, output_file }. In the foreground all of it comes before the
//                          Agent tool_result, which holds the text and is an error unless the
//                          subagent completed. In the background a background_tasks_changed with
//                          the task comes before task_started, the Agent tool_result "Async
//                          agent launched successfully." comes at once, the subagent's first
//                          callsBeforeResult calls (none when left out) play, and the turn ends
//                          with the task in its Stop hooks' background_tasks ({ id, type
//                          "subagent", status "running", description, agent_type }). A Stop
//                          hook with nothing running gets background_tasks []. The rest comes
//                          after the result, with a background_tasks_changed with no tasks at
//                          the end. The session stays running, with no session_state_changed
//                          idle, until then. With ownTurn the program then starts a turn by
//                          itself, as Claude Code does when a background task ends: init,
//                          ownTurn's calls, its answer (or "The subagent finished."), the Stop
//                          hooks, and a result with neither user_message_uuid nor
//                          user_message_uuids. ownTurn's delayMs holds that turn back, and a
//                          message sent meanwhile waits for it. It logs
//                          { own: true, rule, outcome, calls }. Without ownTurn no turn follows.
//                          On Claude a rule the turn picks after a Stop hook's block may start
//                          a subagent too, after its calls.
//                          Each subagent logs { subagent: { id, type, calls, ended } }. A
//                          message sent during the wait runs after the turn the program starts.
//                          An interrupt during the wait stops the subagent at once: no text and
//                          no SubagentStop, task_updated "killed", task_notification "stopped",
//                          ended "stopped" and no own turn. That is a guess, since no probe
//                          recorded an interrupt during a background subagent. When stdin ends during the wait the
//                          program plays the subagent and its own turn out before it exits.
//                          Claude only: with untilClose true a subagent works until stdin ends,
//                          in place of delayMs in the background, then ends as ends says, and
//                          stdin's end no longer stops its parent's turn, which plays out to its
//                          result. The SDK ends stdin when sous stops the step, so the subagent
//                          ends just after the stop, as when the stop reaches Claude Code just as
//                          the subagent finishes. ownTurn's untilClose true holds the turn the
//                          program starts by itself until stdin ends in the same way.
//                          Codex: the parent's item subAgentActivity kind "started" (id call_ and
//                          32 hex digits, agentThreadId the child's thread, agentPath
//                          "/root/<type>") on the parent's turn, the child's thread/status/changed
//                          idle, then active, and its turn/started with rootTurnId the parent's
//                          turn. No thread/started and no collabAgentToolCall spawnAgent name the
//                          child. In the foreground the parent's collabAgentToolCall "wait" item
//                          starts next. The child's calls, agentMessage and tokenUsage come on
//                          its own thread and turn, then subAgentActivity kind "completed" (id
//                          subagent-completed-<child turn>, "interrupted" when the child
//                          stopped), the child's status idle and turn/completed (itemsView
//                          "summary"; "failed" with an error, or "interrupted"), and the wait
//                          item's completion before the parent's answer. In the background the
//                          parent's answer and turn/completed come first, and the child's
//                          subAgentActivity completed comes after the child's turn/completed
//                          with the parent's old turn id, as frames-nowait-next.jsonl recorded.
//                          lateInNextTurn holds those two late frames until just after the
//                          thread's next turn/started. The program starts no turn by itself.
//                          A foreground child's parent turn stays the thread's active turn until
//                          the child's turn/completed (frames-wait), so turn/steer adds to it and
//                          turn/interrupt stops the child at once: no agentMessage,
//                          turn/completed "interrupted" with no items, subAgentActivity
//                          "interrupted" and ended "stopped". The parent then ends
//                          "interrupted" after the wait item. A background child's parent turn
//                          ends at its own turn/completed (frames-nowait), so a later turn/steer
//                          fails with "no active turn to steer" and a turn/interrupt stops
//                          nothing. A
//                          child's tools/call _meta has the child's thread id in threadId and
//                          thread_id, the parent's in sessionId, session_id and
//                          parent_thread_id, subagent_kind "thread_spawn" and thread_source
//                          "subagent", and no user_input_requested_during_turn. A child's
//                          approval request carries the child's threadId and turnId, after its
//                          status active with activeFlags ["waitingOnApproval"]. The child runs
//                          no Stop hooks, unless stopHooks is true: then it runs the thread's
//                          Stop hooks once after its agentMessage, on its own thread and turn,
//                          with the parent's thread id as session_id and the child's rollout as
//                          transcript_path. A block does not send the child on. Every Stop
//                          hook's input names its thread's rollout in transcript_path. With
//                          stopHooks "asParent" the child's hook input names the parent's
//                          thread, turn and rollout instead, a guess at what Codex may send.
//                          Codex only: approval (a string or object, as a rule's approval) is
//                          asked on the child's thread and turn before its calls. followUp
//                          ({ text, delayMs }) sends a foreground child a second task once it
//                          ends, still in the parent's turn: a subAgentActivity "interacted",
//                          then the child's next turn/started with the parent's turn as
//                          rootTurnId. After the parent's turn/completed that turn waits
//                          delayMs, says followUp.text and completes. With interactedLate a
//                          foreground child's parent turn has a subAgentActivity "interacted"
//                          that starts before the child's turn/completed and completes after
//                          every other frame of the child's, with no next turn of the child's.
//                          These four are guesses, since spike S5 recorded none of them. Each
//                          Codex Stop hook run writes "codex <pid> gate <thread> <path>" to
//                          FAKE_DEBUG, with the SOUS_STOP_GATE the hook got, when it is set.
// FAKE_DEBUG  a file. Each program appends what it reads and writes, for debugging.
//
// Reports. A turn in a session that has a server named sous, whose rule answers and gives no calls,
// no goal, no listTools and no subagent, calls report once before its answer, as a model on sous's protocol
// does. A status rule's entry, or an answer that is a status object, gives the report its status,
// its result when the status is done (the entry's result when set, else the value the schema
// makes) and its message when it is a string. Otherwise, with a schema, of the request or of the
// note block, it is { status: "done", result: <the value> }. With none it is { status: "done" },
// so the step's result is the turn's text. The turn logs its line when it starts, as a turn with no
// calls does, and the report in a line of its own after it: { sessionId, calls, autoReport: true }.
//
// Steering. A message sent into a running turn (Claude: a user message with priority next,
// Codex: turn/steer) adds a line to FAKE_LOG with `steer: { id, text }` and a `state`. Claude
// logs "queued" when it gets the message and "read" when the turn reads it, after its tool call.
// Codex logs "read", or why it refused: "no_active_turn", "wrong_turn", "not_steerable" or
// "unknown_method".
//
// Hooks. A rule needs no field for them: the client registers them.
//   Claude, Stop: when initialize registered hooks.Stop callbacks, the fake sends each one a
//   hook_callback control request with { session_id, transcript_path, cwd, permission_mode,
//   hook_event_name: "Stop", stop_hook_active, last_assistant_message } once a turn that answers
//   has its answer, and before its result. stop_hook_active is false the first time. A reply with
//   decision "block" and a reason makes the turn go on: the reason goes into the session as the
//   user message "Stop hook feedback:\n<reason>", the first rule that matches that whole text
//   gives the next answer and its calls, and the hooks run again with stop_hook_active true. The
//   fake honors three blocks in a turn. Claude Code has no cap, so a fourth block is logged with
//   ignored: true and fails the turn: the result is error_during_execution, and its error names the
//   cap. Otherwise one result comes at the end, with the last answer.
//   Claude, PreToolUse: when initialize registered hooks.PreToolUse callbacks, the fake sends a
//   hook_callback to each whose matcher fits the tool's name, before each scripted call (a calls
//   entry or a tool rule's Bash call), with { session_id, transcript_path, cwd, permission_mode,
//   hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id } and the tool_use_id. A
//   matcher is a regex over the whole name; none, "" or "*" fits every tool. It does so in every
//   permission mode, as Claude Code does. A reply with hookSpecificOutput.permissionDecision
//   "deny", or decision "block", refuses the call: the tool does not run, its tool_result is the
//   error "PreToolUse:<tool> hook error: <reason>" (permissionDecisionReason, else reason), as
//   spike S4 saw, and the result lists the call in permission_denials. Any other reply lets it
//   run, but for dontAsk (see calls).
//   Codex, Stop: when the thread's config has hooks.Stop commands and bypass_hook_trust true, the
//   fake runs each command with sh in the thread's cwd once the turn's agent message is out, with
//   { session_id, turn_id, cwd, hook_event_name: "Stop", stop_hook_active,
//   last_assistant_message } on stdin, as 0.169.0 does. Without bypass_hook_trust in the thread's
//   config the hooks do not run. Each run sends hook/started, then hook/completed with the status
//   "blocked", "completed" or "failed". Stdout { "decision": "block", "reason" } with exit 0
//   blocks: the run gets a feedback entry with the reason, a hookPrompt item carries it, and the
//   turn goes on as Claude's does, in the same turn, with one turn/completed at the end. The
//   rules match the reason itself. As on Claude, a fourth block in a turn is logged with
//   ignored: true and fails the turn: an error notification, then turn/completed "failed" with an
//   error that names the cap.
//   Each hook call logs one line: { stopHook: { active, blocked, answer, ignored } } (Codex adds
//   exit), or { preToolUse: { tool, input, answers, denied, reason } }. A turn that goes on after
//   a block logs { prompt, rule, outcome, continued: true, calls } for the rule that matched,
//   with the text it matched as the prompt.
//
// Sessions. Each program keeps a session's user messages, one JSON line { role, text } each, in
// a folder next to FAKE_LOG, and passes them to decide() for recall.
//
// Held programs. Both fakes run more than one turn in one process, as the real ones do. Claude:
// a user message that comes after a result runs as the next turn, with init again. A message
// with priority next during a turn stays a tell. Codex: a second turn/start on an open thread
// runs as the next turn. Its tokenUsage total runs on across the thread's turns, and last is
// each response's own.
//
// Fork and by hand:
//   Fork. Claude: --fork-session with --resume <parent> copies the parent's messages to the new
//   session, named by --session-id or made up, and the turn goes on in the new one alone. Codex:
//   thread/fork with { threadId, cwd } copies them to a new thread in that cwd.
//   By hand. `claude --resume <id>` with no --input-format and no --print, or `codex resume <id>`,
//   is a person in a terminal. The person's line is FAKE_PERSON when it is set, else
//   "I stepped in. Keep this word in mind: KESTREL-5150." The fake appends it to the session's
//   messages, so recall on the next turn sees it, logs one line { program, byHand: true,
//   sessionId, cwd, args, person, pid }, and exits 0 without reading stdin. args is every
//   argument after the program's name. cwd is Codex's -C folder, else the folder the fake runs
//   in. An empty FAKE_PERSON adds no message. An unknown id prints to stderr and exits 1, as a
//   real resume does. With FAKE_PERSON_WAIT set to a file name, the person takes their time:
//   the fake writes "<name>.in" next to FAKE_LOG once it is open, then waits until a file of
//   that name exists there before it types the line and leaves.

import { execSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const LOGIN_VARS = ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"];

/** The login variables that are set, by name only. */
export function loginPresent(env = process.env) {
  return LOGIN_VARS.filter((name) => env[name] !== undefined && env[name] !== "");
}

export function debug(program, ...parts) {
  const file = process.env.FAKE_DEBUG;
  if (!file) return;
  const text = parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ");
  appendFileSync(file, `${program} ${process.pid} ${text}\n`);
}

function readLines() {
  const file = process.env.FAKE_LOG;
  if (!file || !existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return {};
      }
    });
}

/** A person who takes their time: with FAKE_PERSON_WAIT set, say the person is in, then wait
 *  until the file of that name exists next to FAKE_LOG. */
export async function personStays(env = process.env) {
  const name = env.FAKE_PERSON_WAIT;
  if (!name) return;
  const dir = dirname(env.FAKE_LOG ?? join(process.cwd(), "fake.log"));
  writeFileSync(join(dir, `${name}.in`), String(process.pid));
  while (!existsSync(join(dir, name))) await new Promise((resolve) => setTimeout(resolve, 50));
}

/** What the person types by hand: FAKE_PERSON, else a line with a canary word for recall. */
export function personLine(env = process.env) {
  return env.FAKE_PERSON ?? "I stepped in. Keep this word in mind: KESTREL-5150.";
}

export function appendLog(entry) {
  const file = process.env.FAKE_LOG;
  if (!file) return;
  appendFileSync(file, `${JSON.stringify({ ...entry, pid: process.pid })}\n`);
}

function loadRules() {
  const file = process.env.FAKE_RULES;
  if (!file || !existsSync(file)) return [];
  const rules = JSON.parse(readFileSync(file, "utf8"));
  return Array.isArray(rules) ? rules : [];
}

/** The words that stand in for memory: all caps, four letters or more, maybe a dash and a number. */
const CANARY = /\b[A-Z]{4,}(?:-[0-9]+)?\b/g;
/** sous's schema note, a line of its note block, which recall skips: its words are sous's, not the session's. */
const SCHEMA_NOTE = /^The result of mcp__sous__report must fit this JSON schema:.*$/gm;

/** The canary words in some texts, each once, in the order they first come. */
export function canaryWords(texts) {
  const words = [];
  for (const text of texts) for (const word of String(text).replace(SCHEMA_NOTE, "").match(CANARY) ?? []) if (!words.includes(word)) words.push(word);
  return words;
}

/** The user messages a session kept in its file, oldest first. */
export function sessionMessages(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return {};
      }
    })
    .filter((entry) => entry.role === "user" && typeof entry.text === "string")
    .map((entry) => entry.text);
}

/** A status object from a status entry: a status, or { status, result, message }. A "done" with
 *  no result leaves it out, so the value the schema makes gives it. */
export function statusObject(entry) {
  const fields = typeof entry === "string" ? { status: entry } : (entry ?? {});
  const status = fields.status ?? "done";
  const done = status === "done";
  const result = "result" in fields ? { result: fields.result } : done ? {} : { result: null };
  return { status, ...result, message: "message" in fields ? fields.message : done ? null : `Fake status ${status}.` };
}

/** True when a request is a room turn: its text starts with the round, or its schema is the decider's, with decision and next. */
function isRoomTurn(prompt, schema) {
  const properties = schema?.properties;
  return /^Round \d+\. /.test(prompt) || Boolean(properties && typeof properties === "object" && "decision" in properties && "next" in properties);
}

/** A room turn's calls that say `words`: one say to all, then a done report, with the decider's decision when the schema is the decider's. */
function roomTurn(schema, words) {
  const said = words.join(" ");
  const calls = words.length ? [{ tool: "say", args: { to: "all", text: said } }] : [];
  if (!schema?.properties || !("decision" in schema.properties)) return [...calls, { tool: "report", args: { status: "done" } }];
  const made = fabricate(schema).decision;
  const object = made && typeof made === "object" && !Array.isArray(made);
  const key = object ? (Object.keys(made).find((name) => typeof made[name] === "string") ?? "result") : undefined;
  const decision = !words.length ? null : object ? { ...made, [key]: said } : said;
  return [...calls, { tool: "report", args: { status: "done", result: { decision, next: null } } }];
}

/** True when a value is a status object already: a status, and no field but result and message. */
function isStatus(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.status !== "string") return false;
  return Object.keys(value).every((name) => name === "status" || name === "result" || name === "message");
}

/** The value a schema makes, with fields laid over it when it makes an object. */
export function valueWith(schema, fields) {
  const made = schema ? fabricate(schema) : undefined;
  return made && typeof made === "object" && !Array.isArray(made) ? { ...made, ...fields } : { ...fields };
}

/** True when a rule's session field names this session. */
function sameSession(wanted, session) {
  if (typeof session !== "string") return false;
  if (typeof wanted === "string") return wanted === session;
  return typeof wanted?.match === "string" && new RegExp(wanted.match).test(session);
}

/**
 * The answer for one request. Returns { rule, kind, text, value, delayMs, hold, message,
 * resetsAt, resetsIn, first, silent, usage, approval, listTools, tool, notSteerable, noSteer,
 * mark, stop, errorInfo, code, goal, ask, files, run }. kind is "answer", "fail", "limit", "auth"
 * or "exit".
 *
 * context holds what a rule may match beyond the prompt: { session, system, earlier, last }, the
 * session id, its system text, the user messages it got before this one and the message's last
 * text, which a slash rule reads (the whole prompt when it is left out). A program that
 * leaves it out gets no match from a rule with session or system, and recalls nothing.
 */
export function decide(program, prompt, schema, context = {}) {
  const asked = schema ?? (context.sous ? noteSchema(prompt) : undefined) ?? undefined;
  const decision = { ...decideRule(program, prompt, asked, { ...context, noted: !schema && asked !== undefined }), schema: asked };
  if (!context.sous || decision.kind !== "answer" || decision.calls !== undefined || decision.goal !== undefined || decision.listTools || decision.subagent) return decision;
  return { ...decision, calls: [{ tool: "report", args: reportOf(asked, decision) }], autoReport: true };
}

/** The schema a turn's note block gives the result of report, or undefined when it gives none. */
function noteSchema(prompt) {
  const line = /^The result of mcp__sous__report must fit this JSON schema: (.*)$/m.exec(prompt);
  return line ? parseJson(line[1]) : undefined;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The report a turn on sous's server makes by itself when its rule has no calls. A status rule's
 * entry, or an answer that is a status object, gives its status, its result when the status is
 * done and the result is set (else the value the schema makes), and its message when it is a
 * string. Otherwise it is done with the value for a schema, and done with no result with none, so
 * the step's result is the turn's text.
 */
function reportOf(schema, decision) {
  const fields = decision.fields ?? (isStatus(decision.value) ? decision.value : undefined);
  if (!fields) return schema ? { status: "done", result: decision.value } : { status: "done" };
  const set = fields.result !== undefined && fields.result !== null;
  const result = fields.status !== "done" ? {} : set ? { result: fields.result } : schema ? { result: fabricate(schema) } : {};
  return { status: fields.status, ...result, ...(typeof fields.message === "string" ? { message: fields.message } : {}) };
}

function decideRule(program, prompt, schema, context) {
  const rules = loadRules();
  const earlier = readLines();
  let picked;
  for (const [index, rule] of rules.entries()) {
    if (rule.program && rule.program !== program) continue;
    const last = context.last ?? prompt;
    // A rule matches the turn's texts joined, or the prompt alone, as a program reads a command
    // from the prompt's own text when a note block comes before it.
    if (rule.match && !new RegExp(rule.match).test(prompt) && !new RegExp(rule.match).test(last)) continue;
    if (rule.slash !== undefined && last.startsWith("/") !== Boolean(rule.slash)) continue;
    if (rule.goal !== undefined && !/^\/goal(\s|$)/.test(last)) continue;
    if (rule.session !== undefined && !sameSession(rule.session, context.session)) continue;
    if (rule.system !== undefined && !new RegExp(rule.system).test(context.system ?? "")) continue;
    if (rule.model !== undefined && rule.model !== context.model) continue;
    const used = earlier.filter((line) => line.rule === index).length;
    if (rule.times !== undefined && used >= rule.times) continue;
    picked = { index, rule, used };
    break;
  }
  const rule = picked?.rule ?? {};
  const out = { rule: picked?.index ?? null, noHooks: rule.hooks === false, delayMs: rule.delayMs ?? 0, initDelayMs: rule.initDelayMs ?? 0, queuedDelayMs: rule.queuedDelayMs ?? 0, drop: rule.drop === true, hold: rule.hold, usage: rule.usage, approval: rule.approval, listTools: rule.listTools === true, tool: rule.tool, notSteerable: rule.notSteerable, noSteer: rule.noSteer === true, mark: rule.mark, stop: rule.stop, errorInfo: rule.errorInfo, goal: rule.goal, turnCalls: rule.turnCalls, goalGap: rule.goalGap, turnDelayMs: rule.turnDelayMs, startDelayMs: rule.startDelayMs, pauseFails: rule.pauseFails === true, lateInterrupt: rule.lateInterrupt === true, lateReply: rule.lateReply === true, ask: rule.ask, files: rule.files, run: rule.run, calls: Array.isArray(rule.calls) ? rule.calls : undefined, subagent: rule.subagent && typeof rule.subagent === "object" ? rule.subagent : undefined, backgroundShell: rule.backgroundShell && typeof rule.backgroundShell === "object" ? rule.backgroundShell : undefined, compacts: rule.compacts === true, uuids: rule.uuids, sleep: rule.sleep && typeof rule.sleep === "object" ? rule.sleep : undefined };
  if (rule.exit !== undefined) return { ...out, kind: "exit", code: rule.exit };
  if (rule.limit) return { ...out, kind: "limit", resetsAt: rule.limit.resetsAt, resetsIn: rule.limit.resetsIn, first: rule.limit.first === true, silent: rule.limit.silent === true };
  if (rule.auth) return { ...out, kind: "auth" };
  if (rule.fail) return { ...out, kind: "fail", message: rule.fail };
  let fields;
  if (Array.isArray(rule.status) && rule.status.length) fields = statusObject(rule.status[Math.min(picked.used, rule.status.length - 1)]);
  if (rule.recall) {
    if (isRoomTurn(prompt, schema)) return { ...out, kind: "answer", text: `Fake ${program} answer.`, calls: roomTurn(schema, canaryWords([...(context.earlier ?? []), prompt])) };
    const words = canaryWords(context.earlier ?? []);
    const said = words.length ? words.join(" ") : "Nothing to recall.";
    if (!schema && !fields) return { ...out, kind: "answer", text: said };
    const value = valueWith(schema, fields ?? {});
    const key = "result" in value || !schema ? "result" : (Object.keys(value).find((name) => typeof value[name] === "string") ?? "result");
    value[key] = said;
    return { ...out, kind: "answer", text: JSON.stringify(value), value };
  }
  if (fields) {
    const value = valueWith(schema, fields);
    return { ...out, kind: "answer", text: JSON.stringify(value), value, fields };
  }
  let value;
  if (schema) {
    value = rule.answer === undefined ? fabricate(schema) : typeof rule.answer === "string" ? parseOr(rule.answer) : rule.answer;
  } else if (isStatus(rule.answer)) value = rule.answer;
  const text = schema && !context.noted ? JSON.stringify(value) : typeof rule.answer === "string" ? rule.answer : rule.answer === undefined ? `Fake ${program} answer.` : JSON.stringify(rule.answer);
  return { ...out, kind: "answer", text, value };
}

/** Makes a decision's edits in `cwd`, as a model's would: writes its files, by their path from
 *  `cwd`, then runs its shell command there. */
export function makeEdits(decision, cwd) {
  for (const [path, text] of Object.entries(decision.files ?? {})) {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, String(text));
  }
  if (!decision.run) return;
  try {
    execSync(decision.run, { cwd, stdio: "ignore", shell: "/bin/sh" });
  } catch (error) {
    debug("run", `failed: ${decision.run}: ${error.message}`);
  }
}

/** The first limit rule for a program, for a program that reads its limits on request. */
export function limitRule(program) {
  return loadRules().find((rule) => rule.limit && (!rule.program || rule.program === program))?.limit;
}

function parseOr(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait for the rule's delay and hold. Resolves early when `stopped()` turns true. */
export async function waitFor(decision, stopped) {
  const until = Date.now() + (decision.delayMs ?? 0);
  while (Date.now() < until && !stopped()) await sleep(Math.min(50, until - Date.now()));
  if (!decision.hold) return;
  const gate = join(dirname(process.env.FAKE_LOG ?? "."), decision.hold);
  while (!existsSync(gate) && !stopped()) await sleep(50);
}

/**
 * A rule's sleep: until `woken()` or `stopped()` turns true, or its ms pass, and on input `after` ms
 * more. Gives how it ended: "input", "time" or "interrupted".
 */
export async function sleepTurn(rule, woken, stopped) {
  const until = Date.now() + (rule.ms ?? 0);
  while (Date.now() < until && !woken() && !stopped()) await sleep(Math.min(50, until - Date.now()));
  const ended = stopped() ? "interrupted" : woken() ? "input" : "time";
  const more = Date.now() + (ended === "input" ? (rule.after ?? 0) : 0);
  while (Date.now() < more && !stopped()) await sleep(Math.min(50, more - Date.now()));
  return ended;
}

/**
 * A value that fits a JSON schema, built the same way every time. Const first, then the first
 * enum value, the default, the first variant; objects get every property, arrays get one to
 * three items, strings follow their format and length limits.
 */
export function fabricate(schema, hint = "value", depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 16) return null;
  if ("const" in schema) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if ("default" in schema) return schema.default;
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    if (Array.isArray(schema[key]) && schema[key].length) {
      const variant = schema[key].find((item) => item && item.type !== "null") ?? schema[key][0];
      return fabricate(variant, hint, depth + 1);
    }
  }
  let type = schema.type;
  if (Array.isArray(type)) type = type.find((item) => item !== "null") ?? type[0];
  if (!type && schema.properties) type = "object";
  if (!type && schema.items) type = "array";
  switch (type) {
    case "object": {
      const out = {};
      for (const [name, sub] of Object.entries(schema.properties ?? {})) out[name] = fabricate(sub, name, depth + 1);
      for (const name of schema.required ?? []) if (!(name in out)) out[name] = `fake-${name}`;
      return out;
    }
    case "array": {
      const count = Math.min(Math.max(schema.minItems ?? 1, 1), schema.maxItems ?? 3, 3);
      return Array.from({ length: count }, (_, i) => fabricate(schema.items ?? {}, `${hint}-${i + 1}`, depth + 1));
    }
    case "string": {
      if (schema.format === "uri" || schema.format === "url") return "https://example.invalid/fake";
      if (schema.format === "date-time") return "2024-01-01T00:00:00Z";
      if (schema.format === "date") return "2024-01-01";
      let text = `fake-${hint}`;
      if (schema.minLength && text.length < schema.minLength) text = text.padEnd(schema.minLength, "x");
      if (schema.maxLength !== undefined && text.length > schema.maxLength) text = text.slice(0, schema.maxLength);
      return text;
    }
    case "integer":
    case "number":
      if (schema.minimum !== undefined) return schema.minimum;
      if (schema.exclusiveMinimum !== undefined) return schema.exclusiveMinimum + 1;
      if (schema.maximum !== undefined && schema.maximum < 1) return schema.maximum;
      return 1;
    case "boolean":
      return true;
    case "null":
      return null;
    default:
      return null;
  }
}

/** MCP servers by name and transport, from a map of name to config. */
export function mcpSummary(servers) {
  return Object.entries(servers ?? {})
    .map(([name, config]) => ({ name, transport: config?.type ?? (config?.url ? "http" : "stdio") }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Newline-delimited JSON from a stream, one parsed message per call. */
export function readJsonLines(stream, onMessage) {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      onMessage(message);
    }
  });
}

/** MCP sessions this process opened, by url and headers: { id, ready }. */
const mcpSessions = new Map();

/** A JSON-RPC message from an MCP reply, which is JSON or an event stream with data lines. */
function mcpMessage(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);
  const data = trimmed.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim());
  for (const line of data.reverse()) {
    const message = JSON.parse(line);
    if (message.id !== undefined) return message;
  }
  return undefined;
}

/** One MCP request over HTTP, with extra headers if given. Returns { message } or { status } or { error }. */
async function mcpPost(server, session, body, extra = {}) {
  try {
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...extra, ...(session.id ? { "mcp-session-id": session.id } : {}), ...server.headers },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
      signal: AbortSignal.timeout(30_000),
    });
    const id = response.headers.get("mcp-session-id");
    if (id) session.id = id;
    const text = await response.text();
    if (!response.ok) return { status: response.status };
    if (body.id === undefined) return {};
    const message = mcpMessage(text);
    if (!message) return { error: "the server sent no reply" };
    if (message.error) return { error: message.error.message ?? String(message.error.code) };
    return { message };
  } catch (error) {
    return { error: error?.cause?.code ?? error?.message ?? String(error) };
  }
}

/** The protocol version of the server/discover probe Claude Code 2.1.332 sends first (spike S4). */
const DISCOVER_VERSION = "2026-07-28";

let mcpIds = 0;

/**
 * Opens an MCP session on an http server { url, headers }, once per url and headers: initialize,
 * notifications/initialized and tools/list. Options:
 * - client: the clientInfo name.
 * - discover: send server/discover with MCP-Protocol-Version 2026-07-28 before all of that, as
 *   Claude Code 2.1.332 does. A 400 or a 403 falls back to initialize, with protocolVersion
 *   2025-11-25. Any other HTTP status ends there, as a 404 does in spike S4. A 200 skips initialize
 *   and notifications/initialized and goes on to tools/list. A server that cannot be reached ends
 *   there too.
 * Returns { session } with session.tools from tools/list, or the reply a calls entry logs:
 * { status } or { error }.
 */
async function mcpOpen(server, { client = "fake", discover = false } = {}) {
  const key = JSON.stringify([server.url, server.headers ?? {}]);
  const open = mcpSessions.get(key);
  if (open?.ready) return { session: open };
  const session = { id: undefined, ready: false, tools: [] };
  const info = { name: client, version: "0" };
  let opened = false;
  if (discover) {
    const probe = await mcpPost(
      server,
      session,
      { id: `server-discover-probe-${++mcpIds}`, method: "server/discover", params: { _meta: { "io.modelcontextprotocol/protocolVersion": DISCOVER_VERSION, "io.modelcontextprotocol/clientInfo": info, "io.modelcontextprotocol/clientCapabilities": {} } } },
      { "mcp-protocol-version": DISCOVER_VERSION },
    );
    if (probe.error) return probe;
    if (probe.status !== undefined && probe.status !== 400 && probe.status !== 403) return probe;
    opened = probe.message !== undefined;
  }
  if (!opened) {
    const init = await mcpPost(server, session, { id: ++mcpIds, method: "initialize", params: { protocolVersion: discover ? "2025-11-25" : "2025-06-18", capabilities: {}, clientInfo: info } });
    if (!init.message) return init;
    const initialized = await mcpPost(server, session, { method: "notifications/initialized" });
    if (initialized.status || initialized.error) return initialized;
  }
  const listed = await mcpPost(server, session, { id: ++mcpIds, method: "tools/list", params: {} });
  if (!listed.message) return listed;
  session.tools = Array.isArray(listed.message.result?.tools) ? listed.message.result.tools : [];
  session.ready = true;
  mcpSessions.set(key, session);
  return { session };
}

/**
 * The tools an http MCP server { url, headers } lists, opening its session first as mcpOpen does.
 * Returns { tools } or the reply a calls entry logs: { status } or { error }.
 */
export async function mcpTools(server, options = {}) {
  const opened = await mcpOpen(server, options);
  return opened.session ? { tools: opened.session.tools } : opened;
}

/**
 * Calls one tool on an http MCP server { url, headers }, as a model's call does. Opens the session
 * first, as mcpOpen does with the same options. meta is the tools/call _meta object. Returns the
 * reply a calls entry logs: { text, isError }, { status } or { error }.
 */
export async function mcpCall(server, tool, args, { client = "fake", discover = false, meta } = {}) {
  const opened = await mcpOpen(server, { client, discover });
  if (!opened.session) return opened;
  const called = await mcpPost(server, opened.session, { id: ++mcpIds, method: "tools/call", params: { name: tool, arguments: args ?? {}, ...(meta ? { _meta: meta } : {}) } });
  if (!called.message) return called;
  const result = called.message.result ?? {};
  const text = (Array.isArray(result.content) ? result.content : []).filter((block) => block?.type === "text").map((block) => block.text).join("\n");
  return { text, isError: result.isError === true };
}

/** The log entry of one calls entry: { tool, args, server } as the rule gave them, then more. */
export const callEntry = (call, fields) => ({ tool: call.tool, args: call.args ?? {}, ...(call.server !== undefined ? { server: call.server } : {}), ...fields });
