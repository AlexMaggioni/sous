// The JSON Schema of an output (design 7.4). sous checks a JSON output against its schema with the
// keywords FORMS lists, each in the one form FORMS gives it, and `sous check` names any other
// keyword in a schema, or a keyword in another form, as a problem, so no schema is half checked.
// jsonProblems checks a file against its schema at the handoff.

import { joined } from "./errors.js";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON types a schema's `type` names. */
const TYPES = ["object", "array", "string", "number", "integer", "boolean", "null"];

const isTypeName = (value: unknown) => typeof value === "string" && TYPES.includes(value);
const isNumber = (value: unknown) => typeof value === "number";
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;

/** The form of a keyword: whether a value has it, and the words that say it. */
type Form = [has: (value: unknown) => boolean, words: string];

/** The keywords sous checks, each in its one form, in the order of design 7.4. */
const FORMS = new Map<string, Form>([
  ["type", [(value) => isTypeName(value) || (Array.isArray(value) && value.length > 0 && value.every(isTypeName)), `one of ${joined(TYPES)}, or a list of one or more of them`]],
  ["properties", [(value) => isObject(value) && Object.values(value).every(isObject), "an object whose every value is a schema, and a schema is always an object"]],
  ["required", [(value) => Array.isArray(value) && value.every((one) => typeof one === "string"), "a list of strings"]],
  ["additionalProperties", [(value) => typeof value === "boolean" || isObject(value), "true, false or a schema"]],
  ["items", [isObject, "one schema"]],
  ["enum", [(value) => Array.isArray(value) && value.length > 0, "a list of one or more values"]],
  ["const", [() => true, "any value"]],
  ["minimum", [isNumber, "a number"]],
  ["maximum", [isNumber, "a number"]],
  ["minLength", [isCount, "an integer of 0 or more"]],
  ["maxLength", [isCount, "an integer of 0 or more"]],
  ["minItems", [isCount, "an integer of 0 or more"]],
  ["maxItems", [isCount, "an integer of 0 or more"]],
]);

const KEYWORDS = [...FORMS.keys()];

/**
 * The problems of a schema that sous cannot check: one for each keyword outside FORMS, and one for
 * each keyword in another form than FORMS gives it, where it is. `where` names the schema's place,
 * such as "output verdict.json of step decide". A level's own keywords come before those of the
 * schemas inside it: each property's, the items', and those of additionalProperties.
 */
export function schemaProblems(schema: unknown, where: string): string[] {
  if (!isObject(schema)) return [`The schema of ${where} must be an object, such as { type: object }.`];
  const problems: string[] = [];
  const walk = (level: Record<string, unknown>, path: string) => {
    const at = path ? ` in ${path}` : "";
    for (const [key, value] of Object.entries(level)) {
      const form = FORMS.get(key);
      if (!form) problems.push(`The schema of ${where} uses the keyword \`${key}\`${at}, which sous does not check. It checks ${joined(KEYWORDS)}.`);
      else if (!form[0](value)) problems.push(`The schema of ${where} has \`${key}: ${JSON.stringify(value)}\`${at}. \`${key}\` takes ${form[1]}.`);
    }
    const inside = (name: string) => (path ? `${path}.${name}` : name);
    if (isObject(level.properties)) for (const [name, one] of Object.entries(level.properties)) if (isObject(one)) walk(one, inside(`properties.${name}`));
    if (isObject(level.items)) walk(level.items, inside("items"));
    if (isObject(level.additionalProperties)) walk(level.additionalProperties, inside("additionalProperties"));
  };
  walk(schema, "");
  return problems;
}

/** What a JSON value is, in the words of an error: "a string", "an object", "null". */
function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}

/** The words of a JSON type a schema names. */
const typeWords = (type: unknown) => (type === "null" ? "null" : type === "array" || type === "object" || type === "integer" ? `an ${String(type)}` : `a ${String(type)}`);

/** Whether `value` is of the JSON type `type`. An integer is a number with no fraction. */
function isType(value: unknown, type: unknown): boolean {
  if (type === "integer") return Number.isInteger(value);
  if (type === "null") return value === null;
  if (type === "array") return Array.isArray(value);
  if (type === "object") return isObject(value);
  return typeof value === type;
}

/** Whether two JSON values are the same, keys in any order. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((one, i) => same(one, b[i]));
  if (isObject(a) || isObject(b)) {
    if (!isObject(a) || !isObject(b) || Object.keys(a).length !== Object.keys(b).length) return false;
    return Object.keys(a).every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
  }
  return a === b;
}

/** "or" between the last two words, commas before. */
const either = (words: string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The sentences of the errors of `value` against `schema`, at `place` ("" for the whole file). */
function check(value: unknown, schema: Record<string, unknown>, place: string, problems: string[]): void {
  const at = place ? `\`${place}\`` : "The file";
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => isType(value, type))) {
      problems.push(`${at} must be ${either(types.map(typeWords))}, and it is ${kindOf(value)}.`);
      return;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((one) => same(one, value))) {
    problems.push(`${at} must be one of ${either(schema.enum.map((one) => JSON.stringify(one)))}, and it is ${JSON.stringify(value)}.`);
  }
  if (Object.hasOwn(schema, "const") && !same(schema.const, value)) problems.push(`${at} must be ${JSON.stringify(schema.const)}, and it is ${JSON.stringify(value)}.`);
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) problems.push(`${at} must be at least ${schema.minimum}, and it is ${value}.`);
    if (typeof schema.maximum === "number" && value > schema.maximum) problems.push(`${at} must be at most ${schema.maximum}, and it is ${value}.`);
  }
  if (typeof value === "string") {
    const length = [...value].length;
    if (typeof schema.minLength === "number" && length < schema.minLength) problems.push(`${at} must have at least ${plural(schema.minLength, "character")}, and it has ${length}.`);
    if (typeof schema.maxLength === "number" && length > schema.maxLength) problems.push(`${at} must have at most ${plural(schema.maxLength, "character")}, and it has ${length}.`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) problems.push(`${at} must have at least ${plural(schema.minItems, "item")}, and it has ${value.length}.`);
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) problems.push(`${at} must have at most ${plural(schema.maxItems, "item")}, and it has ${value.length}.`);
    const items = schema.items;
    if (isObject(items)) value.forEach((one, i) => check(one, items, `${place}[${i}]`, problems));
  }
  if (isObject(value)) {
    const inside = (key: string) => (place ? `${place}.${key}` : key);
    if (Array.isArray(schema.required)) for (const key of schema.required) if (typeof key === "string" && !Object.hasOwn(value, key)) problems.push(`${at} lacks the key \`${key}\`.`);
    const properties = isObject(schema.properties) ? schema.properties : {};
    for (const [key, one] of Object.entries(properties)) if (Object.hasOwn(value, key) && isObject(one)) check(value[key], one, inside(key), problems);
    const others = schema.additionalProperties;
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(properties, key)) continue;
      if (others === false) problems.push(`${at} has the key \`${key}\`, which the schema does not allow.`);
      else if (isObject(others)) check(value[key], others, inside(key), problems);
    }
  }
}

/**
 * The errors of a JSON output's text against its schema, one sentence per error, each naming the
 * place in the file: "The file" for the whole, or the place in backticks, such as `blockers[1]`.
 * A text that does not parse gets one sentence. None means the file fits.
 */
export function jsonProblems(text: string, schema: Record<string, unknown>): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const said = (error as Error).message.trim();
    return [`The file does not parse as JSON. ${said.endsWith(".") ? said : `${said}.`}`];
  }
  const problems: string[] = [];
  check(value, schema, "", problems);
  return problems;
}
