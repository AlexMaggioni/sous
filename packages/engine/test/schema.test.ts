// The JSON Schemas of a workflow file and of an agent file (design 3 and 4.1): the example of 3.1
// and the agent of 4.1 match them, and the keys each place of the schemas takes are the keys the
// reader takes there, in both directions. The walk below checks a value against the keywords the
// two schemas use. It is for these tests only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { readAgentFile } from "../src/agents.js";
import { readWorkflow } from "../src/workflow.js";
import { folder, IMPLEMENTER, TICKET, WRAP_UP } from "./helpers/files.js";

type Schema = Record<string, unknown>;

const load = (name: string): Schema => JSON.parse(readFileSync(new URL(`../schema/${name}.schema.json`, import.meta.url), "utf8")) as Schema;
const WORKFLOW = load("workflow");
const AGENT = load("agent");

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The keywords the walk knows. Any other keyword in a schema fails the walk, so it never skips one. */
const KNOWN = ["$schema", "$id", "$defs", "title", "description", "$ref", "type", "enum", "const", "pattern", "minLength", "minimum", "minItems", "maxItems", "items", "properties", "required", "additionalProperties", "propertyNames", "oneOf", "not"];

function typeOf(value: unknown): string[] {
  if (value === null) return ["null"];
  if (Array.isArray(value)) return ["array"];
  if (typeof value === "number") return Number.isInteger(value) ? ["number", "integer"] : ["number"];
  return [typeof value];
}

/** The definition a $ref of the form #/$defs/<name> names in `root`. */
function deref(ref: string, root: Schema): Schema {
  const name = /^#\/\$defs\/(.+)$/.exec(ref)?.[1];
  const found = name === undefined ? undefined : (root.$defs as Record<string, Schema>)[name];
  if (!found) throw new Error(`The schema has no definition ${ref}.`);
  return found;
}

/** The places where `value` does not match `schema`, each as "<path>: <what>". None when it matches. */
function mismatches(value: unknown, schema: Schema, root: Schema, path = "$"): string[] {
  const unknown = Object.keys(schema).find((key) => !KNOWN.includes(key));
  if (unknown !== undefined) throw new Error(`The walk does not know the keyword ${unknown}, at ${path}.`);
  const found: string[] = [];
  if (typeof schema.$ref === "string") found.push(...mismatches(value, deref(schema.$ref, root), root, path));
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? (schema.type as string[]) : [schema.type as string];
    if (!typeOf(value).some((type) => types.includes(type))) return [...found, `${path}: is not of the type ${types.join(" or ")}`];
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) found.push(`${path}: is not one of ${schema.enum.join(", ")}`);
  if ("const" in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) found.push(`${path}: is not ${JSON.stringify(schema.const)}`);
  if (typeof value === "string") {
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value)) found.push(`${path}: does not match ${schema.pattern}`);
    if (typeof schema.minLength === "number" && value.length < schema.minLength) found.push(`${path}: is too short`);
  }
  if (typeof value === "number" && typeof schema.minimum === "number" && value < schema.minimum) found.push(`${path}: is below ${schema.minimum}`);
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) found.push(`${path}: has too few items`);
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) found.push(`${path}: has too many items`);
    if (isObject(schema.items)) value.forEach((item, index) => found.push(...mismatches(item, schema.items as Schema, root, `${path}[${index}]`)));
  }
  if (isObject(value)) {
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required ?? []) as string[]) if (!(key in value)) found.push(`${path}: lacks ${key}`);
    for (const [key, item] of Object.entries(value)) {
      if (isObject(schema.propertyNames)) found.push(...mismatches(key, schema.propertyNames, root, `${path} key ${key}`));
      if (key in properties) found.push(...mismatches(item, properties[key]!, root, `${path}.${key}`));
      else if (schema.additionalProperties === false) found.push(`${path}: has the key ${key}`);
      else if (isObject(schema.additionalProperties)) found.push(...mismatches(item, schema.additionalProperties, root, `${path}.${key}`));
    }
  }
  if (Array.isArray(schema.oneOf)) {
    const matching = (schema.oneOf as Schema[]).filter((one) => mismatches(value, one, root, path).length === 0).length;
    if (matching !== 1) found.push(`${path}: matches ${matching} of oneOf`);
  }
  if (isObject(schema.not) && mismatches(value, schema.not, root, path).length === 0) found.push(`${path}: matches what not refuses`);
  return found;
}

/** The frontmatter of an agent file, parsed. */
const frontmatter = (file: string): unknown => parse(/^---\n([\s\S]*?)\n---\n/.exec(file)![1]!);

/** Every map of properties in a schema, with where it is. */
function propertyMaps(schema: unknown, path = "$"): [string, Record<string, Schema>][] {
  if (Array.isArray(schema)) return schema.flatMap((item, index) => propertyMaps(item, `${path}[${index}]`));
  if (!isObject(schema)) return [];
  const own: [string, Record<string, Schema>][] = isObject(schema.properties) ? [[path, schema.properties as Record<string, Schema>]] : [];
  return [...own, ...Object.entries(schema).flatMap(([key, value]) => propertyMaps(key === "properties" ? Object.values(value as object) : value, `${path}.${key}`))];
}

test("both schemas are of draft 2020-12, and every key in them has a description", () => {
  for (const schema of [WORKFLOW, AGENT]) {
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    for (const [path, properties] of propertyMaps(schema)) {
      for (const [key, value] of Object.entries(properties)) assert.ok(typeof value.description === "string" && value.description.length > 0, `${path}.${key} has no description`);
    }
  }
});

test("the package publishes its schemas", () => {
  const files = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { files: string[] }).files;
  assert.ok(files.includes("schema"));
});

test("the workflows of design 3.1 match the workflow schema, and the agents of 4.1 match the agent schema", () => {
  assert.deepEqual(mismatches(parse(TICKET), WORKFLOW, WORKFLOW), []);
  assert.deepEqual(mismatches(parse(WRAP_UP), WORKFLOW, WORKFLOW), []);
  assert.deepEqual(mismatches(frontmatter(IMPLEMENTER), AGENT, AGENT), []);
  assert.deepEqual(mismatches({ description: "Reviews a change.", model: "opus" }, AGENT, AGENT), []);
});

test("the schemas refuse what the reader refuses", () => {
  const steps = (step: Record<string, unknown>) => mismatches({ steps: [step] }, WORKFLOW, WORKFLOW);
  assert.notDeepEqual(steps({ id: "a", prompt: "Do a.", zzz: 1 }), []);
  assert.notDeepEqual(steps({ id: "a", prompt: "Do a.", approval: "Look." }), []);
  assert.notDeepEqual(steps({ id: "a" }), []);
  assert.notDeepEqual(steps({ id: "done", prompt: "Do a." }), []);
  assert.notDeepEqual(steps({ id: "a", script: "x.sh", run: "echo" }), []);
  assert.notDeepEqual(steps({ id: "a", run: "echo", args: ["x"] }), []);
  assert.notDeepEqual(steps({ id: "p", parallel: [{ id: "x", run: "echo", args: ["x"] }, { id: "y", prompt: "Do y." }] }), []);
  assert.deepEqual(steps({ id: "p", parallel: [{ id: "x", script: "x.sh", args: ["x"] }, { id: "y", run: "echo" }] }), []);
  const inputs = (name: string) => mismatches({ inputs: { [name]: {} }, steps: [{ id: "a", prompt: "Do a." }] }, WORKFLOW, WORKFLOW);
  assert.notDeepEqual(inputs("my input"), []);
  assert.notDeepEqual(inputs("place"), []);
  assert.notDeepEqual(inputs("set"), []);
  assert.deepEqual(inputs("ticket"), []);
  assert.notDeepEqual(steps({ id: "a", run: "echo", to: [{ step: "b" }, { step: "c" }] }), []);
  assert.notDeepEqual(steps({ id: "a", parallel: [{ id: "x", prompt: "Do x.", to: "done" }] }), []);
  assert.notDeepEqual(mismatches({ steps: [] }, WORKFLOW, WORKFLOW), []);
  assert.notDeepEqual(mismatches({ place: "cloud", steps: [{ id: "a", prompt: "Do a." }] }, WORKFLOW, WORKFLOW), []);
  assert.notDeepEqual(mismatches({ avatar: { shape: "star" } }, AGENT, AGENT), []);
  assert.notDeepEqual(mismatches({ mcp_servers: { s: { command: "x", url: "y" } } }, AGENT, AGENT), []);
});

/** The keys of the object form at `def` of `root`: its properties, or those of its object in oneOf. */
function schemaKeys(def: Schema, root: Schema): string[] {
  const schema = typeof def.$ref === "string" ? deref(def.$ref, root) : def;
  if (isObject(schema.properties)) return Object.keys(schema.properties);
  const object = (schema.oneOf as Schema[]).map((one) => (typeof one.$ref === "string" ? deref(one.$ref, root) : one)).find((one) => isObject(one.properties));
  return Object.keys(object!.properties as object);
}

/** The keys a reader's sentence about the unknown key zzz says the place takes. */
function readerKeys(problems: string[]): string[] {
  const unknown = problems.find((problem) => problem.includes("`zzz`"));
  if (unknown !== undefined) return /It takes (.+)\.$/.exec(unknown)![1]!.split(", ");
  const settings = problems.find((problem) => problem.includes("has the key zzz"));
  assert.ok(settings !== undefined, `no sentence names zzz: ${problems.join(" | ")}`);
  return /which is not one of (.+)\.$/.exec(settings)![1]!.split(/, | and /);
}

const defs = WORKFLOW.$defs as Record<string, Schema>;
const sorted = (keys: string[]) => [...keys].sort();

test("each place of the workflow schema takes the keys the reader takes there, in both directions", () => {
  const read = (yaml: string) => readerKeys(readWorkflow(yaml, "/p/.sous/workflows/w.yaml").problems);
  const step = (lines: string) => read(`steps:\n  - id: a\n${lines}`);
  const branch = (lines: string) => read(`steps:\n  - id: r\n    parallel:\n      - id: x\n${lines}`);
  const places: [string, string[], string[]][] = [
    ["the top", read("zzz: 1\nsteps:\n  - { id: a, prompt: x }\n"), Object.keys(WORKFLOW.properties as object)],
    ["an input", read("inputs: { i: { zzz: 1 } }\nsteps:\n  - { id: a, prompt: x }\n"), schemaKeys(defs.input!, WORKFLOW)],
    ["the defaults", read("defaults: { zzz: 1 }\nsteps:\n  - { id: a, prompt: x }\n"), schemaKeys(defs.defaults!, WORKFLOW)],
    ["a stdio server", read("defaults: { mcp_servers: { s: { command: x, zzz: 1 } } }\nsteps:\n  - { id: a, prompt: x }\n"), schemaKeys(defs.stdioServer!, WORKFLOW)],
    ["an HTTP server", read("defaults: { mcp_servers: { s: { url: x, zzz: 1 } } }\nsteps:\n  - { id: a, prompt: x }\n"), schemaKeys(defs.httpServer!, WORKFLOW)],
    ["tools", read("defaults: { tools: { zzz: [] } }\nsteps:\n  - { id: a, prompt: x }\n"), schemaKeys(defs.tools!, WORKFLOW)],
    ["helpers", read("defaults: { helpers: { zzz: 1 } }\nsteps:\n  - { id: a, prompt: x }\n"), schemaKeys(defs.helpers!, WORKFLOW)],
    ["an agent step", step("    prompt: x\n    zzz: 1\n"), schemaKeys(defs.agentStep!, WORKFLOW)],
    ["an approval step", step("    approval: x\n    zzz: 1\n"), schemaKeys(defs.approvalStep!, WORKFLOW)],
    ["a script step", step("    script: x.sh\n    zzz: 1\n"), schemaKeys(defs.scriptStep!, WORKFLOW)],
    ["a workflow step", step("    workflow: w\n    zzz: 1\n"), schemaKeys(defs.workflowStep!, WORKFLOW)],
    ["a parallel step", step("    parallel: [{ id: x, prompt: x }]\n    zzz: 1\n"), schemaKeys(defs.parallelStep!, WORKFLOW)],
    ["an exit", step("    prompt: x\n    to: [{ step: done, zzz: 1 }]\n"), schemaKeys(defs.exit!, WORKFLOW)],
    ["an output", step("    prompt: x\n    outputs: { f.json: { zzz: 1 } }\n"), schemaKeys(defs.outputs!.additionalProperties as Schema, WORKFLOW)],
    ["a handoff script", step("    prompt: x\n    handoff: [{ script: x.sh, zzz: 1 }]\n"), Object.keys(((defs.handoff!.items as Schema).oneOf as Schema[])[1]!.properties as object)],
    ["a handoff command", step("    prompt: x\n    handoff: [{ run: x, zzz: 1 }]\n"), Object.keys(((defs.handoff!.items as Schema).oneOf as Schema[])[2]!.properties as object)],
    ["a text from a file", step("    prompt: { file: x.md, zzz: 1 }\n"), schemaKeys(defs.text!, WORKFLOW)],
    ["an agent branch", branch("        prompt: x\n        zzz: 1\n"), schemaKeys(defs.agentBranch!, WORKFLOW)],
    ["a script branch", branch("        run: x\n        zzz: 1\n"), schemaKeys(defs.scriptBranch!, WORKFLOW)],
    ["a workflow branch", branch("        workflow: w\n        zzz: 1\n"), schemaKeys(defs.workflowBranch!, WORKFLOW)],
  ];
  for (const [place, reader, schema] of places) assert.deepEqual(sorted(reader), sorted(schema), place);
});

test("each place of the agent schema takes the keys the reader of an agent file takes there, in both directions", (t) => {
  const dir = folder(t, {
    "top.md": "---\nzzz: 1\n---\nBody.\n",
    "avatar.md": "---\navatar: { zzz: 1 }\n---\nBody.\n",
    "stdio.md": "---\nmcp_servers: { s: { command: x, zzz: 1 } }\n---\nBody.\n",
    "http.md": "---\nmcp_servers: { s: { url: x, zzz: 1 } }\n---\nBody.\n",
    "tools.md": "---\ntools: { zzz: [] }\n---\nBody.\n",
  });
  const read = (name: string) => readerKeys(readAgentFile(join(dir, name)).problems);
  const properties = AGENT.properties as Record<string, Schema>;
  const agentDefs = AGENT.$defs as Record<string, Schema>;
  assert.deepEqual(sorted(read("top.md")), sorted(Object.keys(properties)));
  assert.deepEqual(sorted(read("avatar.md")), sorted(Object.keys(properties.avatar!.properties as object)));
  assert.deepEqual(sorted(read("stdio.md")), sorted(Object.keys(agentDefs.stdioServer!.properties as object)));
  assert.deepEqual(sorted(read("http.md")), sorted(Object.keys(agentDefs.httpServer!.properties as object)));
  assert.deepEqual(sorted(read("tools.md")), sorted(Object.keys(properties.tools!.properties as object)));
});
