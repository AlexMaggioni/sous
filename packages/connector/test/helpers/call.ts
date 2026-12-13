// The input of answerCall for one call of the program, and the sentence of an error answer.

import assert from "node:assert/strict";
import type { ProgramInput } from "../../src/answer.js";

/** The program's input for a verb, a request and an environment. */
export function input(verb: string, request: unknown, env: Record<string, string> = {}): ProgramInput {
  return { argv: ["node", "/connectors/example.mjs", verb], stdin: JSON.stringify(request), env };
}

/** The error sentence of an output, after checking that it is an error. */
export function errorOf(output: { answer: unknown; code: number }): string {
  assert.equal(output.code, 1, JSON.stringify(output.answer));
  const answer = output.answer as { error?: unknown };
  assert.deepEqual(Object.keys(answer), ["error"]);
  assert.equal(typeof answer.error, "string");
  return answer.error as string;
}
