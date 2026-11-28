// A fake of the Linear GraphQL queries the linear-issue source sends. It tells the query by its
// operation name and applies the IssueFilter the source built to its tickets, so a filter with a
// field this fake does not know fails as Linear would refuse it. It answers as a fetch.

import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";

export interface FakeIssue {
  id: string;
  identifier: string;
  number: number;
  title: string;
  description: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  branchName: string;
  priority: number;
  team: { key: string; name: string };
  state: { id: string; name: string; type: string };
  project: { id: string; name: string } | null;
  assignee: { name: string; displayName: string; email: string; isMe: boolean } | null;
  labels: { nodes: Array<{ name: string }> };
  creator: { name: string; displayName: string; isMe: boolean; guest: boolean; app: boolean } | null;
  botActor: { name: string; type: string } | null;
}

export const STATES = {
  todo: { id: "state-todo", name: "Todo", type: "unstarted" },
  doing: { id: "state-doing", name: "In Progress", type: "started" },
  done: { id: "state-done", name: "Done", type: "completed" },
  canceled: { id: "state-canceled", name: "Canceled", type: "canceled" },
};

export const ME = { name: "Me Person", displayName: "me", email: "me@example.test", isMe: true };
export const ALICE = { name: "Alice Smith", displayName: "alice", email: "alice@example.test", isMe: false };

export interface FakeLinear {
  issues: FakeIssue[];
  clock: Date;
  key: string;
  remaining: number;
  /** Each query's operation name and variables, in order. */
  calls: Array<{ operation: string; variables: Record<string, unknown> }>;
  add(over?: Partial<FakeIssue>): FakeIssue;
  change(id: string, change: Partial<FakeIssue>): FakeIssue;
  tick(ms: number): void;
  fetch: typeof fetch;
  /** Serve the fake on 127.0.0.1. Gives its URL and a close. */
  listen(): Promise<{ url: string; close(): Promise<void> }>;
}

const FIELDS = new Set(["and", "or", "some", "team", "key", "name", "assignee", "isMe", "email", "displayName", "labels", "state", "type", "project", "id", "priority", "updatedAt"]);
const COMPARATORS = new Set(["eq", "neq", "eqIgnoreCase", "in", "nin", "gte", "gt", "lte", "lt", "null"]);

class FilterError extends Error {}

function compare(value: unknown, comparator: Record<string, unknown>): boolean {
  const lower = (text: unknown) => String(text).toLowerCase();
  const time = (text: unknown) => Date.parse(String(text));
  return Object.entries(comparator).every(([op, want]) => {
    switch (op) {
      case "eq":
        return value === want;
      case "neq":
        return value !== want;
      case "eqIgnoreCase":
        return lower(value) === lower(want);
      case "in":
        return (want as unknown[]).includes(value);
      case "nin":
        return !(want as unknown[]).includes(value);
      case "gte":
        return time(value) >= time(want);
      case "null":
        return (value === null || value === undefined) === want;
      default:
        throw new FilterError(`the fake does not compare with ${op}`);
    }
  });
}

/** Throw as Linear would on a field or a comparator the filter type lacks, before any ticket is read. */
function validate(filter: unknown): void {
  if (Array.isArray(filter)) return filter.forEach(validate);
  if (!filter || typeof filter !== "object") return;
  for (const [key, sub] of Object.entries(filter)) {
    if (COMPARATORS.has(key)) continue;
    if (!FIELDS.has(key)) throw new FilterError(`Field "${key}" is not defined by type "IssueFilter"`);
    validate(sub);
  }
}

/** Whether `value` meets `filter`, an IssueFilter or a part of one. */
export function meets(value: unknown, filter: Record<string, unknown>): boolean {
  if (Object.keys(filter).some((key) => COMPARATORS.has(key))) return compare(value, filter);
  return Object.entries(filter).every(([key, sub]) => {
    if (!FIELDS.has(key)) throw new FilterError(`Field "${key}" is not defined by type "IssueFilter"`);
    if (key === "and") return (sub as Array<Record<string, unknown>>).every((part) => meets(value, part));
    if (key === "or") return (sub as Array<Record<string, unknown>>).some((part) => meets(value, part));
    if (key === "some") return ((value as { nodes?: unknown[] })?.nodes ?? []).some((node) => meets(node, sub as Record<string, unknown>));
    const field = (value as Record<string, unknown> | null)?.[key];
    if (field === null || field === undefined) return (sub as { null?: boolean }).null === true;
    return meets(field, sub as Record<string, unknown>);
  });
}

export function fakeLinear(start = new Date("2026-11-20T10:00:00Z")): FakeLinear {
  let count = 0;
  const fake: FakeLinear = {
    issues: [],
    clock: new Date(start),
    key: "lin_api_test",
    remaining: 4000,
    calls: [],
    add(over = {}) {
      count++;
      const at = fake.clock.toISOString();
      const issue: FakeIssue = {
        id: randomUUID(),
        identifier: `ENG-${count}`,
        number: count,
        title: `Ticket ${count}`,
        description: `What ticket ${count} is about.`,
        url: `https://linear.app/acme/issue/ENG-${count}/ticket-${count}`,
        createdAt: at,
        updatedAt: at,
        archivedAt: null,
        branchName: `me/eng-${count}-ticket-${count}`,
        priority: 0,
        team: { key: "ENG", name: "Engineering" },
        state: STATES.todo,
        project: null,
        assignee: ME,
        labels: { nodes: [] },
        creator: { name: ALICE.name, displayName: ALICE.displayName, isMe: false, guest: false, app: false },
        botActor: null,
        ...over,
      };
      fake.issues.push(issue);
      return issue;
    },
    change(id, change) {
      const issue = fake.issues.find((each) => each.id === id);
      if (!issue) throw new Error(`the fake has no ticket ${id}`);
      Object.assign(issue, change, { updatedAt: fake.clock.toISOString() });
      return issue;
    },
    tick(ms) {
      fake.clock = new Date(fake.clock.getTime() + ms);
    },
    fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const answer = handle(fake, headers.get("authorization") ?? "", JSON.parse(String(init?.body ?? "{}")));
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
    }) as typeof fetch,
    async listen() {
      const server: Server = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => (body += chunk));
        request.on("end", () => {
          const answer = handle(fake, String(request.headers.authorization ?? ""), JSON.parse(body || "{}"));
          response.writeHead(answer.status, answer.headers);
          response.end(JSON.stringify(answer.body));
        });
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("the fake has no port");
      return { url: `http://127.0.0.1:${address.port}/graphql`, close: () => new Promise((done) => server.close(() => done())) };
    },
  };
  return fake;
}

/** One page of a connection: `first` items after the cursor, which is an index. */
function page<T>(items: T[], first: number, after: unknown) {
  const from = after ? Number(after) : 0;
  const nodes = items.slice(from, from + first);
  return { nodes, pageInfo: { hasNextPage: from + first < items.length, endCursor: String(from + nodes.length) } };
}

const newest = (field: "updatedAt" | "createdAt") => (a: FakeIssue, b: FakeIssue) => b[field].localeCompare(a[field]) || b.number - a.number;

function handle(fake: FakeLinear, authorization: string, request: { query?: string; variables?: Record<string, unknown> }) {
  const headers = {
    "content-type": "application/json",
    date: fake.clock.toUTCString(),
    "x-ratelimit-requests-remaining": String(fake.remaining),
    "x-ratelimit-requests-reset": String(fake.clock.getTime() + 1_800_000),
  };
  const operation = /query (\w+)/.exec(request.query ?? "")?.[1] ?? "";
  const variables = request.variables ?? {};
  fake.calls.push({ operation, variables });
  if (authorization !== fake.key) return { status: 400, headers, body: { errors: [{ message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } }] } };
  const live = fake.issues.filter((issue) => !issue.archivedAt);
  try {
    validate(variables.filter);
    validate(variables.closed);
    const filtered = (filter: unknown, all = live) => all.filter((issue) => meets(issue, filter as Record<string, unknown>));
    switch (operation) {
      case "Start":
        return { status: 200, headers, body: { data: { issues: page(filtered(variables.filter).sort(newest("createdAt")), 100, variables.after) } } };
      case "Poll": {
        const data: Record<string, unknown> = { issues: page(filtered(variables.filter).sort(newest("updatedAt")), 50, variables.after) };
        if (variables.closed) data.closed = page(filtered(variables.closed, fake.issues), 250, null);
        return { status: 200, headers, body: { data } };
      }
      case "One": {
        const id = String(variables.id);
        const issue = fake.issues.find((each) => each.id === id || each.identifier === id) ?? null;
        return issue ? { status: 200, headers, body: { data: { issue } } } : { status: 200, headers, body: { data: { issue: null }, errors: [{ message: "Entity not found: Issue" }] } };
      }
      case "Matches":
        return { status: 200, headers, body: { data: { issues: page(filtered(variables.filter, fake.issues), 1, null) } } };
      default:
        return { status: 400, headers, body: { errors: [{ message: `the fake does not know the query ${operation}` }] } };
    }
  } catch (error) {
    if (error instanceof FilterError) return { status: 400, headers, body: { errors: [{ message: error.message }] } };
    throw error;
  }
}

/** A state id that is not one of STATES, for a status the tests make up. */
export const stateId = (name: string) => `state-${createHash("sha1").update(name).digest("hex").slice(0, 8)}`;
