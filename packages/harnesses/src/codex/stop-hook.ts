// sous's Stop hook for Codex. Codex runs it with node when a turn tries to end, with the stop's
// JSON on stdin: session_id, turn_id and stop_hook_active. It asks sous's endpoint, at
// SOUS_STOP_URL with the bearer SOUS_TOKEN, whether the turn has an accepted report call. Only the
// answer { reported: false } refuses the stop: the hook prints Codex's block answer with the reason
// in SOUS_STOP_REASON, and the agent goes on in the same turn. It refuses at most once per turn: a
// stop that a refusal already sent back has stop_hook_active set, and passes. Any other answer, a
// missing variable, an error or a malformed result lets the stop pass, and the engine's status
// question covers a turn with no report.
//
// A subagent's thread runs the same hooks. The file at SOUS_STOP_GATE, which sous's process
// writes (StopGate in program.ts), names the one stop the hook may refuse: the step's thread and
// current turn while no child runs. Any other stop passes without asking. Without SOUS_STOP_GATE
// the hook asks for every stop.

import { refusable, stopHookPlace } from "./program.js";

/** How long the hook waits for the endpoint. Codex gives the hook 30 seconds. */
const ASK_MS = 10_000;

interface StopInput {
  session_id?: unknown;
  turn_id?: unknown;
  stop_hook_active?: unknown;
}

async function readInput(): Promise<StopInput> {
  let text = "";
  for await (const chunk of process.stdin) text += String(chunk);
  try {
    const input: unknown = JSON.parse(text);
    return input !== null && typeof input === "object" ? (input as StopInput) : {};
  } catch {
    return {};
  }
}

/** Whether the endpoint answered { reported: false } for the turn. */
async function unreported(url: string, token: string, turnId: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sous/turnReported", params: { turnId } }),
      signal: AbortSignal.timeout(ASK_MS),
    });
    if (!response.ok) return false;
    const answer = (await response.json()) as { result?: { reported?: unknown } | null };
    return answer.result?.reported === false;
  } catch {
    return false;
  }
}

const input = await readInput();
const { url, token, reason, gate } = stopHookPlace();
const gated = gate === undefined || refusable(gate, input.session_id, input.turn_id);
if (input.stop_hook_active !== true && gated && url && token && reason && typeof input.turn_id === "string") {
  if (await unreported(url, token, input.turn_id)) process.stdout.write(JSON.stringify({ decision: "block", reason }));
}
