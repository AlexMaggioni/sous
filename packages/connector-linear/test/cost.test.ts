// Linear refuses a query whose complexity passes 10,000 points
// (https://linear.app/developers/rate-limiting): "Each property is 0.1 point, each object is 1
// point", and "any connection multiplies its children's points based on the given pagination
// argument, or the default 50". The recordings answer any query, so this test reckons the cost of
// each query the connector sends, from its text.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { label, makeComment, makeIssue, startStandIn } from "./helpers/standin.js";
import { loadCase, startReplay } from "./helpers/replay.js";

const LIMIT = 10_000;

interface Field {
  name: string;
  args: Record<string, string>;
  children: Field[] | null;
}

/** The fields of the operation's top selection set. Fragments and directives are not used. */
function parse(query: string): Field[] {
  const tokens: string[] = query.match(/\.\.\.|[A-Za-z_$][\w]*|-?\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*"|[{}()\[\]:!,=]/g) ?? [];
  let at = tokens.indexOf("{");
  const selection = (): Field[] => {
    assert.equal(tokens[at++], "{");
    const fields: Field[] = [];
    while (tokens[at] !== "}") {
      let name = tokens[at++]!;
      if (tokens[at] === ":") {
        at++;
        name = tokens[at++]!;
      }
      const args: Record<string, string> = {};
      if (tokens[at] === "(") {
        at++;
        let depth = 0;
        let key: string | null = null;
        while (depth > 0 || tokens[at] !== ")") {
          const token = tokens[at++]!;
          if (token === "{" || token === "[") depth++;
          else if (token === "}" || token === "]") depth--;
          else if (depth === 0 && tokens[at] === ":") key = token;
          else if (depth === 0 && key !== null && token !== ":" && token !== ",") {
            args[key] = token;
            key = null;
          }
        }
        at++;
      }
      fields.push({ name, args, children: tokens[at] === "{" ? selection() : null });
    }
    at++;
    return fields;
  };
  return selection();
}

/** A connection is a field that takes a page size or selects `nodes` or `edges`. */
function isConnection(field: Field): boolean {
  return "first" in field.args || "last" in field.args || (field.children ?? []).some((child) => child.name === "nodes" || child.name === "edges");
}

/** The points of the fields: 0.1 a property, 1 an object, and a connection's children times its page size. */
function points(fields: Field[]): number {
  let total = 0;
  for (const field of fields) {
    if (field.children === null) {
      total += 0.1;
      continue;
    }
    const inner = points(field.children);
    if (!isConnection(field)) {
      total += 1 + inner;
      continue;
    }
    const size = field.args.first ?? field.args.last;
    // A size given by a variable could be up to 250, Linear's largest page.
    const pages = size === undefined ? 50 : /^\d+$/.test(size) ? Number(size) : 250;
    total += 1 + pages * inner;
  }
  return total;
}

function connectionsWithoutSize(fields: Field[], path = ""): string[] {
  return fields.flatMap((field) => [
    ...(isConnection(field) && !/^\d+$/.test(field.args.first ?? field.args.last ?? "") ? [`${path}${field.name}`] : []),
    ...connectionsWithoutSize(field.children ?? [], `${path}${field.name}.`),
  ]);
}

/** Every query a baseline, a poll that reads every list, and a report send. */
async function sentQueries(): Promise<string[]> {
  const issue = makeIssue(1, "2026-12-01T09:00:00.000Z");
  for (let n = 0; n < 80; n++) label(issue, `entry-${String(n).padStart(3, "0")}`, new Date(Date.parse("2026-12-13T10:00:00.000Z") + (n + 1) * 1000).toISOString());
  const standIn = await startStandIn([issue], [makeComment("comment-1", issue, "2026-12-13T10:00:30.000Z")]);
  const queries: string[] = [];
  try {
    await connector.poll!({ settings: { team: "ENG", api: standIn.api }, cursor: null, secrets: { LINEAR_API_KEY: "k" } });
    await connector.poll!({ settings: { team: "ENG", api: standIn.api }, cursor: "2026-12-13T09:00:00.000Z", secrets: { LINEAR_API_KEY: "k" } });
    queries.push(...standIn.asked.map((asked) => asked.query));
  } finally {
    await standIn.close();
  }
  const recorded = loadCase("12-report.json");
  const replay = await startReplay(recorded.exchanges);
  try {
    await connector.report!({ ...recorded.request, settings: { api: replay.api }, secrets: recorded.secrets });
    queries.push(...replay.requests.map((request) => (request.body as { query: string }).query));
  } finally {
    await replay.close();
  }
  return [...new Set(queries)];
}

test("the cost reckoning follows Linear's rules on a small query", () => {
  // issues: 1 + 10 × (nodes 1 + id 0.1 + labels (1 + 5 × (nodes 1 + name 0.1))) = 1 + 10 × 7.6
  assert.equal(Math.round(points(parse("query Q { issues(first: 10) { nodes { id labels(first: 5) { nodes { name } } } } }")) * 10) / 10, 77);
  assert.equal(Math.round(points(parse("query Q { viewer { id name } }")) * 10) / 10, 1.2);
  assert.equal(Math.round(points(parse("query Q { comments { nodes { id } } }")) * 10) / 10, 56);
});

test("every query the connector sends costs less than Linear's limit of 10,000 points", async () => {
  const queries = await sentQueries();
  assert.ok(queries.some((query) => /history\(/.test(query)), "no query read the history");
  assert.ok(queries.some((query) => /comments\(/.test(query) && /createdAt: \{ gt/.test(query)), "no query read the comments");
  for (const query of queries) {
    const cost = Math.ceil(points(parse(query)));
    assert.ok(cost < LIMIT, `this query costs ${cost} points: ${query}`);
  }
});

test("every connection the connector asks for gives its page size", async () => {
  for (const query of await sentQueries()) assert.deepEqual(connectionsWithoutSize(parse(query)), [], query);
});
