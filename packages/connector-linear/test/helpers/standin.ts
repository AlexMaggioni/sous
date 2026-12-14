// A stand-in for Linear's GraphQL API that keeps a team's issues and comments and answers the
// poll's queries from them, as Linear would: filters by time, orders by time, and pages with
// first/after (newest first) or last/before (oldest first). A test can change the records between
// two requests, as a person would while a poll runs.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Delivery } from "@sous-run/connector";
import { connector } from "../../src/index.js";

export interface Entry {
  id: string;
  createdAt: string;
  [field: string]: unknown;
}

export interface Issue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
  state: { name: string; type: string };
  labels: { id: string; name: string }[];
  creator: { id: string; name: string; app: boolean } | null;
  botActor: null;
  history: Entry[];
}

export interface Comment {
  id: string;
  body: string;
  url: string;
  createdAt: string;
  user: { id: string; name: string; app: boolean } | null;
  botActor: null;
  issue: string;
}

export interface Asked {
  operation: string;
  query: string;
  variables: Record<string, unknown>;
}

export interface StandIn {
  api: string;
  issues: Issue[];
  comments: Comment[];
  /** Each request, in order, by its operation name. */
  asked: Asked[];
  /** At most this many records a page, whatever the query asks, as a server under load may answer. */
  pageLimit?: number;
  close(): Promise<void>;
}

/**
 * Starts the stand-in on a free port of 127.0.0.1. `afterAnswer` runs after each answer, with the
 * request, so a test can change the records then. A query the stand-in does not know gets a 400.
 */
export async function startStandIn(issues: Issue[], comments: Comment[], afterAnswer?: (asked: Asked, standIn: StandIn) => void): Promise<StandIn> {
  const asked: Asked[] = [];
  const standIn: StandIn = { api: "", issues, comments, asked, close: async () => undefined };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { query: string; variables: Record<string, unknown> };
      const one: Asked = { operation: /^\s*(?:query|mutation)\s+(\w+)/.exec(body.query)?.[1] ?? "", query: body.query, variables: body.variables ?? {} };
      asked.push(one);
      let status = 200;
      let answer: unknown;
      try {
        answer = { data: respond(standIn, one) };
      } catch (error) {
        status = 400;
        answer = { errors: [{ message: (error as Error).message }] };
      }
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
      afterAnswer?.(one, standIn);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  standIn.api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  standIn.close = () => new Promise((resolve) => server.close(() => resolve()));
  return standIn;
}

function respond(standIn: StandIn, { operation, query, variables }: Asked): unknown {
  const team = String(variables.team ?? "");
  const onTeam = (identifier: string) => identifier.split("-")[0] === team;
  const since = time(variables.since ?? variables.after);
  if (operation === "SousLatest" || operation === "SousBaseline") {
    const issues = standIn.issues.filter((issue) => onTeam(issue.identifier)).sort(byTime("updatedAt")).reverse();
    const comments = standIn.comments.filter((comment) => onTeam(issueOf(standIn, comment.issue).identifier)).sort(byTime("createdAt")).reverse();
    return { issues: { nodes: issues.slice(0, 1).map(({ updatedAt }) => ({ updatedAt })) }, comments: { nodes: comments.slice(0, 1).map(({ createdAt }) => ({ createdAt })) } };
  }
  if (operation === "SousIssues") {
    const found = standIn.issues.filter((issue) => onTeam(issue.identifier) && time(issue.updatedAt) > since).sort(byTime("updatedAt"));
    return { issues: page(query, "issues", found, variables.page, (issue) => issueNode(query, issue), false, standIn.pageLimit) };
  }
  if (operation === "SousHistory") {
    const issue = issueOf(standIn, String(variables.issue));
    return { issue: { history: page(query, "history", newestFirst(issue.history), variables.page, (entry) => entryNode(query, entry), true, standIn.pageLimit) } };
  }
  if (operation === "SousComments") {
    const upper = variables.upper === undefined ? Infinity : time(variables.upper);
    const found = standIn.comments
      .filter((comment) => onTeam(issueOf(standIn, comment.issue).identifier) && time(comment.createdAt) > since && time(comment.createdAt) <= upper)
      .sort(byTime("createdAt"));
    return {
      comments: page(query, "comments", found, variables.page, (comment) => {
        const issue = issueOf(standIn, comment.issue);
        return { ...comment, issue: { id: issue.id, identifier: issue.identifier, title: issue.title, url: issue.url, state: issue.state, labels: { nodes: issue.labels } } };
      }, false, standIn.pageLimit),
    };
  }
  if (operation === "SousLabels") {
    // The labels named anywhere in the records; a label no record names is deleted.
    const known = new Map<string, string>();
    for (const issue of standIn.issues) {
      for (const label of issue.labels) known.set(label.id, label.name);
      for (const entry of issue.history) {
        for (const field of ["addedLabels", "removedLabels"]) for (const label of (entry[field] as { id: string; name: string }[] | null) ?? []) known.set(label.id, label.name);
      }
    }
    const ids = (variables.ids as string[]) ?? [];
    return { issueLabels: { nodes: ids.filter((id) => known.has(id)).map((id) => ({ id, name: known.get(id) })), pageInfo: { hasNextPage: false, endCursor: null } } };
  }
  throw new Error(`The stand-in does not know the operation "${operation}".`);
}

/** An issue as the issues query gives it, with its newest history entries first. */
function issueNode(query: string, issue: Issue): unknown {
  const { history, labels, ...rest } = issue;
  return { ...rest, labels: { nodes: labels }, history: page(query, "history", newestFirst(history), null, (entry) => entryNode(query, entry), true) };
}

/** A history entry with only the label lists and the former assignee's fields the query asks for. */
function entryNode(query: string, entry: Entry): Entry {
  const { addedLabels, removedLabels, fromAssignee, fromAssigneeId, ...rest } = entry;
  return {
    ...rest,
    ...(/addedLabels \{/.test(query) ? { addedLabels, removedLabels } : {}),
    ...(/fromAssignee \{/.test(query) ? { fromAssignee: fromAssignee ?? null } : {}),
    ...(/\bfromAssigneeId\b/.test(query) ? { fromAssigneeId: fromAssigneeId ?? null } : {}),
  };
}

/**
 * One page of a connection, from records in oldest-first order. `first: n` gives the newest n
 * after the `after` cursor, newest first; `last: n` gives the oldest n after the `before` cursor,
 * oldest first. A cursor is a record's id. `newest` says the records are already newest first.
 * `limit` caps the page below the size asked; pageInfo still says whether more records follow.
 */
function page<T extends { id: string }>(query: string, field: string, records: T[], cursor: unknown, node: (record: T) => unknown, newest = false, limit = Infinity): unknown {
  const size = new RegExp(`${field}\\((?:[^)]*?)\\b(first|last): (\\d+)`).exec(query);
  const ordered = newest ? records : size?.[1] === "last" ? records : [...records].reverse();
  const count = Math.min(size ? Number(size[2]) : 50, limit);
  const start = typeof cursor === "string" ? ordered.findIndex((record) => record.id === cursor) + 1 : 0;
  const nodes = ordered.slice(start, start + count);
  const more = start + count < ordered.length;
  return { nodes: nodes.map(node), pageInfo: { hasNextPage: more, hasPreviousPage: more, endCursor: nodes.at(-1)?.id ?? null } };
}

function newestFirst(entries: Entry[]): Entry[] {
  return [...entries].sort(byTime("createdAt")).reverse();
}

function issueOf(standIn: StandIn, id: string): Issue {
  const issue = standIn.issues.find((one) => one.id === id || one.identifier === id);
  if (!issue) throw new Error(`No issue ${id}.`);
  return issue;
}

function byTime<K extends string>(field: K): (a: Record<K, string> & { id: string }, b: Record<K, string> & { id: string }) => number {
  return (a, b) => time(a[field]) - time(b[field]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function time(value: unknown): number {
  return typeof value === "string" ? Date.parse(value) : -Infinity;
}

/** An issue of the team ENG, made at `createdAt`, with no history yet. */
export function makeIssue(n: number, createdAt: string): Issue {
  return {
    id: `issue-${String(n).padStart(4, "0")}`, identifier: `ENG-${n}`, title: `Issue ${n}`, description: null,
    url: `https://linear.app/acme/issue/ENG-${n}`, createdAt, updatedAt: createdAt,
    state: { name: "Todo", type: "unstarted" }, labels: [], creator: { id: "ada", name: "Ada", app: false }, botActor: null, history: [],
  };
}

/** Adds a history entry that adds the label `sous` to the issue at the time, and moves its updatedAt. */
export function label(issue: Issue, id: string, at: string): void {
  issue.history.push({
    id, createdAt: at, actor: { id: "ada", name: "Ada", app: false }, botActor: null,
    addedLabels: [{ id: "label-sous", name: "sous" }], addedLabelIds: ["label-sous"], removedLabels: null, removedLabelIds: null,
    fromState: null, toState: null, toAssignee: null, fromTitle: null, toTitle: null, updatedDescription: null,
  });
  issue.labels = [{ id: "label-sous", name: "sous" }];
  if (Date.parse(at) > Date.parse(issue.updatedAt)) issue.updatedAt = at;
}

/** A comment by Ada on the issue at the time. */
export function makeComment(id: string, issue: Issue, at: string, body = "A comment."): Comment {
  return { id, body, url: `${issue.url}#comment-${id}`, createdAt: at, user: { id: "ada", name: "Ada", app: false }, botActor: null, issue: issue.id };
}

/** A history entry by Ada that changes nothing but what `changes` gives. */
export function historyEntry(id: string, createdAt: string, changes: Record<string, unknown>): Entry {
  return {
    id, createdAt, actor: { id: "ada", name: "Ada", app: false }, botActor: null, addedLabels: null, addedLabelIds: null, removedLabels: null, removedLabelIds: null,
    fromState: null, toState: null, toAssignee: null, fromTitle: null, toTitle: null, updatedDescription: null, ...changes,
  };
}

/** Polls the issue ENG-1, made at `createdAt` with the history entries given, from `cursor`, and answers the deliveries. */
export async function pollIssue(createdAt: string, history: Entry[], cursor: string): Promise<Delivery[]> {
  const issue = makeIssue(1, createdAt);
  issue.history = history;
  issue.updatedAt = [createdAt, ...history.map((one) => one.createdAt)].sort().at(-1)!;
  const standIn = await startStandIn([issue], []);
  try {
    const answer = await connector.poll!({ settings: { team: "ENG", api: standIn.api }, cursor, secrets: { LINEAR_API_KEY: "lin_api_test" } });
    return answer.deliveries;
  } finally {
    await standIn.close();
  }
}
