// The JSON Schema of an output (design 7.4). sous checks a JSON output against its schema with the
// keywords KEYWORDS lists, and `sous check` names any other keyword in a schema as a problem, so no
// schema is half checked. The check of a file against a schema joins this module with the ticket
// that enforces outputs.

import { joined } from "./errors.js";

/** The keywords sous checks, in the order of design 7.4. */
const KEYWORDS = ["type", "properties", "required", "additionalProperties", "items", "enum", "const", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems"];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The problems of a schema that sous cannot check: one for each keyword outside KEYWORDS, where it
 * is. `where` names the schema's place, such as "output verdict.json of step decide". A level's own
 * keywords come before those of the schemas inside it: each property's, the items', and those of
 * additionalProperties.
 */
export function schemaProblems(schema: unknown, where: string): string[] {
  if (!isObject(schema)) return [`The schema of ${where} must be an object, such as { type: object }.`];
  const problems: string[] = [];
  const walk = (level: Record<string, unknown>, path: string) => {
    for (const key of Object.keys(level)) {
      if (!KEYWORDS.includes(key)) problems.push(`The schema of ${where} uses the keyword \`${key}\`${path ? ` in ${path}` : ""}, which sous does not check. It checks ${joined(KEYWORDS)}.`);
    }
    const inside = (name: string) => (path ? `${path}.${name}` : name);
    if (isObject(level.properties)) for (const [name, one] of Object.entries(level.properties)) if (isObject(one)) walk(one, inside(`properties.${name}`));
    if (isObject(level.items)) walk(level.items, inside("items"));
    if (isObject(level.additionalProperties)) walk(level.additionalProperties, inside("additionalProperties"));
  };
  walk(schema, "");
  return problems;
}
