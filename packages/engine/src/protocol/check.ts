// What sous refuses of a call before any session's handler sees it: a name that is none of the
// tools, a tool the session does not list, and arguments that do not fit the tool's input schema.
// The endpoint checks each call with it, and so does a report a test's or the dry run's runner
// makes in memory. Nothing here does I/O.

import { Check, Errors } from "typebox/value";
import type { CallReply, ToolName } from "./calls.js";
import { TOOL_DEFINITIONS, WORDS } from "./words.js";

/**
 * The refusal of a call to `name` with `args` in a session that lists `listed`, or undefined when
 * the call goes on to the session's handler. The reply's text is the code's refusal text, and for
 * arguments that do not fit, a sentence that names what did not fit. An unlisted `start` gets the
 * start check's own sentence too (WORDS.grant.noStart), as a start refused by the grant does. The
 * endpoint adds the line of the labels the session may reach.
 */
export function refusalOf(listed: readonly ToolName[], name: string, args: unknown): (CallReply & { accepted: false }) | undefined {
  const definition = TOOL_DEFINITIONS.find((tool) => tool.name === name);
  if (definition === undefined) return { accepted: false, code: "unknown_tool", text: WORDS.refusals.unknown_tool };
  if (!listed.includes(definition.name)) return { accepted: false, code: "outside_grant", text: definition.name === "start" ? `${WORDS.refusals.outside_grant} ${WORDS.grant.noStart}` : WORDS.refusals.outside_grant };
  if (!Check(definition.inputSchema, args)) return { accepted: false, code: "bad_arguments", text: `${WORDS.refusals.bad_arguments} ${misfit(definition.inputSchema, args)}` };
  return undefined;
}

/** What did not fit the tool's input schema, in a sentence that names the argument or the values. */
function misfit(schema: object, args: unknown): string {
  const [first] = Errors(schema, args);
  const params = (first?.params ?? {}) as { additionalProperties?: string[]; allowedValues?: unknown[]; requiredProperties?: string[] };
  const where = first?.instancePath ? `The argument "${first.instancePath.slice(1).replaceAll("/", ".")}"` : "The arguments";
  if (params.additionalProperties) return `The tool does not take ${joined(params.additionalProperties, "or")}.`;
  if (params.requiredProperties) return `The tool needs ${joined(params.requiredProperties, "and")}.`;
  if (params.allowedValues) return `${where} must be ${joined(params.allowedValues.map((value) => JSON.stringify(value)), "or")}.`;
  return `${where} ${first?.message ?? "do not fit"}.`;
}

/** "A", "A or B", "A, B or C", with `word` before the last. */
function joined(items: readonly string[], word: string): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`;
}
