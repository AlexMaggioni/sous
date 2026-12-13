// The trigger file, .sous/triggers.yaml (triggers design 3.1 and 3.2): the reader checks every key
// in code and gives one plain sentence per problem, naming the trigger and the key. The JSON Schema
// in schema/triggers.schema.json accepts and refuses the same example files as the reader, apart
// from what a schema cannot state, such as a cron line's ranges or a regular expression. The walk
// below checks a value against the keywords the schema uses. It is for these tests only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { readTriggerFile } from "../src/file.js";

/** The example of design section 3, with a webhook's map and a connector's report. */
const EXAMPLE = `triggers:
  nightly-deps:
    clock: "0 3 * * *"
    workflow: update-deps
    report: none

  deploy-hook:
    webhook:
      signature: DEPLOY_HOOK_SECRET       # HMAC SHA-256 of the raw body, in a header
      header: X-Signature-256
      prefix: "sha256="
    map:
      id: "{{ headers.x-delivery }}"
      item: "deploy:{{ raw.service }}"
      title: "Deploy of {{ raw.service }}"
      actor.name: "{{ raw.sender.login }}"
      actor.bot: "{{ raw.sender.bot }}"
    when:
      raw.environment: production
    workflow: smoke-test
    inputs:
      service: "{{ raw.service }}"

  issues-labeled:
    connector: "@sous-run/connector-github@0.5.0"
    settings:
      repo: AlexMaggioni/sous
    secrets: [GITHUB_TOKEN]
    poll: 1m
    when:
      kind: labeled
      fields.label: sous
    workflow: implement-ticket
    inputs:
      ticket: "{{ item }}"
      title: "{{ title }}"
    report:
      to: source
      link: pr_url
    concurrency: 2
`;

/** A file of one trigger named `name`, with the given lines of its definition. */
const one = (name: string, ...lines: string[]) => `triggers:\n  ${name}:\n${lines.map((line) => `    ${line}`).join("\n")}\n`;

/** A file of one trigger `t` with the lines, and a workflow. */
const clock = (...lines: string[]) => one("t", 'clock: "0 3 * * *"', "workflow: w", ...lines);
const connector = (...lines: string[]) => one("t", "connector: ./connectors/tracker", "workflow: w", ...lines);
const webhook = (...lines: string[]) => one("t", "webhook: { bearer: HOOK_TOKEN }", "workflow: w", ...lines);

test("the example of the design reads, with each key", () => {
  const read = readTriggerFile(EXAMPLE);
  assert.deepEqual(read.problems, []);
  const [nightly, hook, issues] = read.triggers;
  assert.deepEqual(
    read.triggers.map((trigger) => [trigger.name, trigger.source, trigger.workflow]),
    [
      ["nightly-deps", "clock", "update-deps"],
      ["deploy-hook", "webhook", "smoke-test"],
      ["issues-labeled", "connector", "implement-ticket"],
    ],
  );
  assert.equal(nightly!.clock, "0 3 * * *");
  assert.ok(nightly!.cron, "the cron line is parsed");
  assert.deepEqual(nightly!.report, { to: "none" });
  assert.equal(nightly!.remote, "origin");
  assert.deepEqual(hook!.webhook, { signature: "DEPLOY_HOOK_SECRET", header: "X-Signature-256", prefix: "sha256=" });
  assert.equal(hook!.map?.["actor.bot"], "{{ raw.sender.bot }}");
  assert.deepEqual(hook!.when, { "raw.environment": "production" });
  assert.deepEqual(hook!.inputs, { service: "{{ raw.service }}" });
  assert.equal(issues!.connector, "@sous-run/connector-github@0.5.0");
  assert.deepEqual(issues!.settings, { repo: "AlexMaggioni/sous" });
  assert.deepEqual(issues!.secrets, ["GITHUB_TOKEN"]);
  assert.equal(issues!.poll, 60_000);
  assert.deepEqual(issues!.report, { to: "source", link: "pr_url" });
  assert.equal(issues!.concurrency, 2);
});

/** Each bad file, with the one sentence the reader gives for it. */
const BAD: [string, string][] = [
  ["triggers: [", ""],
  ["", ".sous/triggers.yaml must be a map with the key triggers."],
  ["trigger: {}\ntriggers: {}\n", '.sous/triggers.yaml has the key "trigger", and its one key is triggers.'],
  ["triggers: [a, b]\n", "triggers must map each trigger's name to its definition."],
  ['triggers:\n  Nightly_Deps:\n    clock: "0 3 * * *"\n    workflow: w\n', "Nightly_Deps: a trigger's name is lowercase letters, digits and dashes."],
  ["triggers:\n  t: nightly\n", "t: the definition must be a map of keys."],
  [clock("schedule: daily"), 't: the key "schedule" is not a key of a trigger.'],
  [one("t", "workflow: w"), "t: a trigger needs one source key: clock, webhook or connector."],
  [one("t", 'clock: "0 3 * * *"', "webhook: { bearer: A }", "workflow: w"), "t: a trigger has one source key, and this one has clock and webhook."],
  [one("t", 'clock: "0 3 * * *"'), "t: workflow is missing, and every trigger needs one."],
  [one("t", 'clock: "0 3 * * *"', "workflow: [a]"), "t: workflow must be the workflow's name or path, as text."],
  [one("t", "clock: 5", "workflow: w"), "t: clock must be a cron line of five fields, as text."],
  [one("t", 'clock: "0 24 * * *"', "workflow: w"), 't: clock "0 24 * * *" does not read: the hour field has 24, and hours go from 0 to 23.'],
  [one("t", "webhook: { bearer: A, token: B }", "workflow: w"), "t: webhook takes one of bearer, token or signature, each the name of a secret."],
  [one("t", "webhook: { secret: A }", "workflow: w"), 't: webhook has the key "secret", and it takes bearer, token, signature, header and prefix.'],
  [one("t", "webhook: { bearer: A, header: X-Sig }", "workflow: w"), "t: webhook takes header and prefix only with signature."],
  [one("t", 'webhook: { bearer: "my secret" }', "workflow: w"), 't: webhook bearer is "my secret", and a secret\'s name is letters, digits and underscores, not starting with a digit.'],
  [one("t", "connector: tracker@latest", "workflow: w"), 't: connector is "tracker@latest", and it must be an npm package with an exact version, such as name@1.2.3, or a path that starts with ./ or /.'],
  [connector("settings: [a]"), "t: settings must be a map."],
  [connector("secrets: [1TOKEN]"), "t: secrets must be a list of secret names: letters, digits and underscores, not starting with a digit."],
  [one("issues-labeled", "connector: ./tracker", "workflow: w", "poll: 5s"), "issues-labeled: poll is 5s, and it must be at least 10s."],
  [connector("poll: soon"), 't: poll is "soon", and it must be a whole number with s, m or h, such as 30s, 5m or 1h.'],
  [clock("poll: 1m"), "t: poll is only for a connector trigger."],
  [clock("settings: {}"), "t: settings is only for a connector trigger."],
  [clock("secrets: [A]"), "t: secrets is only for a connector trigger."],
  [connector("map: { id: x }"), "t: map is only for a webhook trigger."],
  [webhook("map: { user: x }"), 't: map has the key "user", and its keys are id, item, kind, title, body, link, at, actor.name, actor.bot, labels and fields.<name>.'],
  [webhook("map: { id: [x] }"), "t: map id must be a template, as text."],
  [clock("when: [kind]"), "t: when must map a path of the delivery to a condition."],
  [clock("when: { environment: production }"), 't: when has the path "environment", and a path starts with one of id, source, kind, item, actor, title, body, link, at, labels, fields or raw.'],
  [clock("when: { kind: { equals: tick } }"), "t: when kind has a condition sous does not know. A condition is text, a number, a boolean, a list of them, or a map of one key: contains, starts, matches, exists or not."],
  [clock("when: { kind: [] }"), "t: when kind has a condition sous does not know. A condition is text, a number, a boolean, a list of them, or a map of one key: contains, starts, matches, exists or not."],
  [clock('when: { title: { matches: "(" } }'), ""],
  [clock("inputs: [a]"), "t: inputs must map each input's name to a template."],
  [clock("inputs: { ticket: { a: 1 } }"), "t: input ticket must be text, a number or a boolean."],
  [clock("remote: [a]"), "t: remote must be the name of a git remote, as text."],
  [clock("branch: 3"), "t: branch must be text."],
  [clock("report: later"), "t: report must be source, none, or a map with to."],
  [clock("report: { to: none, when: done }"), 't: report has the key "when", and it takes to, settings, secrets, queued and link.'],
  [clock("report: { to: slack }"), 't: report to is "slack", and it must be source, none, or a connector as the connector key takes it.'],
  [clock("report: { to: none, queued: yes }"), "t: report queued must be true or false."],
  [clock("report: { to: none, link: [a] }"), "t: report link must be the name of a result, as text."],
  [clock("report: { to: ./reporter, settings: [a] }"), "t: report settings must be a map."],
  [clock("report: { to: ./reporter, secrets: [1A] }"), "t: report secrets must be a list of secret names: letters, digits and underscores, not starting with a digit."],
  [clock("report: source"), "t: report to source is only for a connector trigger, since a clock trigger has no service to tell. Give none or a connector."],
  [webhook("report: { to: source, link: url }"), "t: report to source is only for a connector trigger, since a webhook trigger has no service to tell. Give none or a connector."],
  [clock("concurrency: 0"), "t: concurrency is 0, and it must be a whole number of at least 1."],
];

test("the reader refuses each bad key with its sentence", () => {
  for (const [text, sentence] of BAD) {
    const problems = readTriggerFile(text).problems;
    assert.equal(problems.length, 1, `${text}\ngave ${JSON.stringify(problems)}`);
    if (sentence) assert.equal(problems[0], sentence, text);
  }
  assert.match(readTriggerFile("triggers: [").problems[0]!, /^\.sous\/triggers\.yaml does not read as YAML: ./);
  assert.match(readTriggerFile(clock('when: { title: { matches: "(" } }')).problems[0]!, /^t: when title matches "\(", which is not a regular expression: ./);
});

test("a file with problems still lists each trigger it names, and gives every problem", () => {
  const read = readTriggerFile(`triggers:
  good:
    clock: "*/5 * * * *"
    workflow: w
  bad:
    clock: "0 3 * * *"
    poll: 1s
  odd: 3
`);
  assert.deepEqual(
    read.triggers.map((trigger) => [trigger.name, trigger.source]),
    [
      ["good", "clock"],
      ["bad", "clock"],
      ["odd", "unknown"],
    ],
  );
  assert.deepEqual(read.problems, [
    "bad: poll is only for a connector trigger.",
    "bad: workflow is missing, and every trigger needs one.",
    "odd: the definition must be a map of keys.",
  ]);
});

// ── The schema ──────────────────────────────────────────────────────────────────────────────────

type Schema = Record<string, unknown>;

const SCHEMA = JSON.parse(readFileSync(new URL("../schema/triggers.schema.json", import.meta.url), "utf8")) as Schema;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The keywords the walk knows. Any other keyword in the schema fails the walk, so it never skips one. */
const KNOWN = ["$schema", "$id", "$defs", "title", "description", "$ref", "type", "enum", "const", "pattern", "minLength", "minimum", "minItems", "items", "properties", "required", "additionalProperties", "propertyNames", "oneOf", "not"];

function typeOf(value: unknown): string[] {
  if (value === null) return ["null"];
  if (Array.isArray(value)) return ["array"];
  if (typeof value === "number") return Number.isInteger(value) ? ["number", "integer"] : ["number"];
  return [typeof value];
}

/** The definition a $ref of the form #/$defs/<name> names. */
function deref(ref: string): Schema {
  const name = /^#\/\$defs\/(.+)$/.exec(ref)?.[1];
  const found = name === undefined ? undefined : (SCHEMA.$defs as Record<string, Schema>)[name];
  if (!found) throw new Error(`The schema has no definition ${ref}.`);
  return found;
}

/** The places where `value` does not match `schema`, each as "<path>: <what>". None when it matches. */
function mismatches(value: unknown, schema: Schema, path = "$"): string[] {
  const unknown = Object.keys(schema).find((key) => !KNOWN.includes(key));
  if (unknown !== undefined) throw new Error(`The walk does not know the keyword ${unknown}, at ${path}.`);
  const found: string[] = [];
  if (typeof schema.$ref === "string") found.push(...mismatches(value, deref(schema.$ref), path));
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
    if (isObject(schema.items)) value.forEach((item, index) => found.push(...mismatches(item, schema.items as Schema, `${path}[${index}]`)));
  }
  if (isObject(value)) {
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required ?? []) as string[]) if (!(key in value)) found.push(`${path}: lacks ${key}`);
    for (const [key, item] of Object.entries(value)) {
      if (isObject(schema.propertyNames)) found.push(...mismatches(key, schema.propertyNames, `${path} key ${key}`));
      if (key in properties) found.push(...mismatches(item, properties[key]!, `${path}.${key}`));
      else if (schema.additionalProperties === false) found.push(`${path}: has the key ${key}`);
      else if (isObject(schema.additionalProperties)) found.push(...mismatches(item, schema.additionalProperties, `${path}.${key}`));
    }
  }
  if (Array.isArray(schema.oneOf)) {
    const matching = (schema.oneOf as Schema[]).filter((branch) => mismatches(value, branch, path).length === 0).length;
    if (matching !== 1) found.push(`${path}: matches ${matching} of oneOf`);
  }
  if (isObject(schema.not) && mismatches(value, schema.not, path).length === 0) found.push(`${path}: matches what not refuses`);
  return found;
}

/** The good files the schema and the reader both accept. */
const GOOD = [
  EXAMPLE,
  "triggers: {}\n",
  connector("report: source", "remote: upstream", 'branch: "release/{{ fields.label }}"', "concurrency: 1"),
  clock("report: none", "remote: upstream", 'branch: "release/{{ fields.label }}"', "concurrency: 1"),
  webhook("report: { to: none, queued: true }"),
  clock("inputs: { a: text, b: 3, c: true }"),
  clock("when: { kind: tick, fields.n: [1, 2], labels: { contains: sous }, title: { starts: Fix }, body: { matches: ^a }, item: { exists: false }, raw.x: { not: { not: 3 } } }"),
  one("t", "webhook: { token: HOOK_TOKEN }", "workflow: w"),
  one("t", "webhook: { signature: HOOK_SECRET }", "workflow: w", "map: { labels: '{{ raw.labels }}', fields.service: '{{ raw.service }}' }"),
  one("t", "connector: /opt/connectors/tracker", "workflow: w", "poll: 10s"),
  one("t", "connector: tracker@1.2.3-rc.1", "workflow: w", "poll: 2h", "settings: { api: 'http://127.0.0.1:1' }", "secrets: []"),
  clock("report: { to: '@sous-run/connector-github@0.5.0', settings: {}, secrets: [GITHUB_TOKEN], queued: true, link: pr_url }"),
];

/** The bad files a schema can state: all but the two the reader alone sees, a cron line's ranges and a regular expression. */
const STATED = BAD.filter(([text]) => text !== "triggers: [" && !text.includes('"0 24 * * *"') && !text.includes('matches: "("'));

test("the schema and the reader accept and refuse the same example files", () => {
  for (const text of GOOD) {
    assert.deepEqual(readTriggerFile(text).problems, [], text);
    assert.deepEqual(mismatches(parse(text), SCHEMA), [], text);
  }
  for (const [text] of STATED) {
    assert.ok(readTriggerFile(text).problems.length > 0, `the reader takes ${text}`);
    assert.ok(mismatches(parse(text), SCHEMA).length > 0, `the schema takes ${text}`);
  }
  assert.equal(STATED.length, BAD.length - 3);
});
