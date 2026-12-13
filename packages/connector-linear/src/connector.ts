// The Linear connector's definition, which src/main.ts hands to defineConnector. It asks Linear's
// GraphQL API with node's fetch and checks a webhook's signature with node:crypto. linear.ts maps
// what it reads to deliveries.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { ConnectorDefinition, Delivery, PollAnswer, PollCall, ReceiveAnswer, ReceiveCall, ReportCall, Settings } from "@sous-run/connector";
import { MARK, commentDelivery, issueDeliveries, webhookDeliveries, type LinearComment, type LinearIssue } from "./linear.js";

/** What settings.user must be. */
const SELF = "the id of the Linear user sous acts as, a machine account of its own";

/** Linear's API, when settings.api does not name another. */
const DEFAULT_API = "https://api.linear.app";

/** How many pages of issues, and of comments, one poll reads at most. */
const MAX_PAGES = 5;

/** The cursor of a baseline on a team with no issue and no comment yet. */
const START_OF_TIME = "1970-01-01T00:00:00.000Z";

/** A Linear issue as `linear:<identifier>`, such as linear:ENG-12. */
const ITEM = /^linear:([A-Za-z0-9]+-\d+)$/;

const TEAM_FILTER = "team: { key: { eq: $team } }";
const USER = "id name app";
const BOT = "name type";
const STATE = "name type";
const LABELS = "labels { nodes { id name } }";
const PAGE_INFO = "pageInfo { hasNextPage endCursor }";

const BASELINE = `query SousBaseline($team: String!) { issues(first: 1, orderBy: updatedAt, filter: { ${TEAM_FILTER} }) { nodes { updatedAt } } comments(first: 1, filter: { issue: { ${TEAM_FILTER} } }) { nodes { createdAt } } }`;

const HISTORY = `history(first: 50) { nodes { id createdAt actor { ${USER} } botActor { ${BOT} } addedLabels { id name } removedLabels { id name } fromState { ${STATE} } toState { ${STATE} } toAssignee { id name } fromTitle toTitle updatedDescription } }`;

const ISSUES = `query SousIssues($team: String!, $after: DateTimeOrDuration!, $page: String) { issues(first: 50, after: $page, orderBy: updatedAt, filter: { ${TEAM_FILTER}, updatedAt: { gt: $after } }) { nodes { id identifier title description url createdAt updatedAt state { ${STATE} } ${LABELS} creator { ${USER} } botActor { ${BOT} } ${HISTORY} } ${PAGE_INFO} } }`;

const COMMENTS = `query SousComments($team: String!, $after: DateTimeOrDuration!, $page: String) { comments(first: 50, after: $page, orderBy: createdAt, filter: { createdAt: { gt: $after }, issue: { ${TEAM_FILTER} } }) { nodes { id body url createdAt user { ${USER} } botActor { ${BOT} } issue { id identifier title url state { ${STATE} } ${LABELS} } } ${PAGE_INFO} } }`;

const REPORT = "mutation SousReport($issue: String!, $body: String!) { commentCreate(input: { issueId: $issue, body: $body }) { success comment { id url } } }";

interface Connection<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

export const connector: ConnectorDefinition = {
  name: "linear",
  version: "0.2.0",
  secrets: { poll: ["LINEAR_API_KEY"], receive: ["LINEAR_WEBHOOK_SECRET"], report: ["LINEAR_API_KEY"] },
  poll,
  receive,
  report,
};

/**
 * Reads the team's events after the cursor time. The rules:
 *
 * - With no cursor, it reads no events: it answers the time of the team's latest change or
 *   comment as the cursor, or the start of time when the team has none.
 * - With a cursor, it reads the issues updated after it, newest first, with their history, then
 *   the comments created after it, newest first. Each list stops at a record at or before the
 *   cursor, or after MAX_PAGES pages.
 * - It answers the deliveries oldest first, by time then id, and the latest time it read as the
 *   new cursor.
 * - It asks nothing about the API key's own user. Only settings.user makes a user's events a bot's.
 */
async function poll(call: PollCall): Promise<PollAnswer> {
  const api = apiOf(call.settings);
  const team = teamOf(call.settings);
  const ask = (query: string, variables: Record<string, unknown>) => graphql(api, call.secrets.LINEAR_API_KEY!, query, variables);
  if (call.cursor === null) {
    const data = await ask(BASELINE, { team });
    const times = [...nodesOf(data.issues).map((node) => node.updatedAt), ...nodesOf(data.comments).map((node) => node.createdAt)];
    return { deliveries: [], cursor: latest(times.filter((time): time is string => typeof time === "string")) ?? START_OF_TIME };
  }
  const after = Date.parse(call.cursor);
  if (Number.isNaN(after)) throw new Error(`The cursor "${call.cursor}" is not a time. Poll with no cursor to start again.`);
  const self = optionalText(call.settings, "user", SELF);
  const issues = await readPages<LinearIssue>(after, (issue) => issue.updatedAt, async (page) => {
    const data = await ask(ISSUES, { team, after: call.cursor, page });
    return data.issues as Connection<LinearIssue>;
  });
  const comments = await readPages<LinearComment>(after, (comment) => comment.createdAt, async (page) => {
    const data = await ask(COMMENTS, { team, after: call.cursor, page });
    return data.comments as Connection<LinearComment>;
  });
  const deliveries: Delivery[] = [
    ...issues.flatMap((issue) => issueDeliveries(issue, after, self)),
    ...comments.map((comment) => commentDelivery(comment, self)).filter((one): one is Delivery => one !== null),
  ];
  deliveries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const times = [call.cursor, ...issues.map((issue) => issue.updatedAt), ...comments.map((comment) => comment.createdAt), ...deliveries.map((one) => one.at)];
  return { deliveries, cursor: latest(times) ?? call.cursor };
}

/** The records of up to MAX_PAGES pages, newest first, until one is at or before `after`. */
async function readPages<T>(after: number, timeOf: (node: T) => string, read: (page: string | null) => Promise<Connection<T>>): Promise<T[]> {
  const records: T[] = [];
  let page: string | null = null;
  for (let n = 0; n < MAX_PAGES; n++) {
    const connection = await read(page);
    if (!connection || !Array.isArray(connection.nodes)) throw new Error("Linear's answer has no list of records.");
    for (const node of connection.nodes) {
      if (Date.parse(timeOf(node)) <= after) return records;
      records.push(node);
    }
    if (!connection.pageInfo?.hasNextPage || !connection.pageInfo.endCursor) return records;
    page = connection.pageInfo.endCursor;
  }
  return records;
}

/**
 * Checks the webhook's Linear-Signature header, the hex HMAC-SHA256 of the raw body keyed by the
 * webhook's signing secret, in constant time. A missing, malformed or wrong signature, or a body
 * that is not JSON, is refused. An old webhookTimestamp is not: sous drops a delivery it has seen.
 */
async function receive(call: ReceiveCall): Promise<ReceiveAnswer> {
  const given = call.headers["linear-signature"];
  if (typeof given !== "string" || given === "") return { accept: false, why: "The webhook has no Linear-Signature header." };
  if (!/^[0-9a-fA-F]{64}$/.test(given)) return { accept: false, why: "The Linear-Signature header is not a hex SHA-256 signature." };
  const expected = createHmac("sha256", call.secrets.LINEAR_WEBHOOK_SECRET!).update(call.body).digest();
  if (!timingSafeEqual(Buffer.from(given, "hex"), expected)) return { accept: false, why: "The Linear-Signature header does not match the body." };
  let payload: unknown;
  try {
    payload = JSON.parse(call.body.toString("utf8"));
  } catch {
    return { accept: false, why: "The webhook's body is not JSON." };
  }
  if (!isObject(payload)) return { accept: false, why: "The webhook's body is not a JSON object." };
  const team = optionalText(call.settings, "team", "the key of the Linear team to watch, such as ENG");
  const user = optionalText(call.settings, "user", SELF);
  return { accept: true, deliveries: webhookDeliveries(payload, { ...(team ? { team } : {}), ...(user ? { user } : {}) }) };
}

/** Posts the text, the link when there is one, and the mark as the last line, as a comment on the item's issue. */
async function report(call: ReportCall): Promise<void> {
  if (call.item === undefined) throw new Error("The report has no item, so there is no Linear issue to comment on.");
  const issue = ITEM.exec(call.item)?.[1];
  if (!issue) throw new Error(`The item ${call.item} is not a Linear issue. A Linear item looks like linear:ENG-12.`);
  const body = [call.text, ...(call.link ? [call.link] : []), MARK].join("\n\n");
  const data = await graphql(apiOf(call.settings), call.secrets.LINEAR_API_KEY!, REPORT, { issue, body });
  const created = isObject(data.commentCreate) ? data.commentCreate : null;
  if (created?.success !== true) throw new Error(`Linear did not create the comment on ${issue}.`);
}

/** Sends one GraphQL request and answers its data. Linear's refusal is an error with its sentence. */
async function graphql(api: string, key: string, query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${api}/graphql`, {
      method: "POST",
      headers: { authorization: key, "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
  } catch {
    throw new Error(`Linear could not be reached at ${api}.`);
  }
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const errors = isObject(body) && Array.isArray(body.errors) ? body.errors : [];
  const message = errors.map((error) => (isObject(error) && typeof error.message === "string" ? error.message : "")).find((one) => one !== "");
  if (!response.ok) throw new Error(`Linear answered ${response.status}${message ? `: ${message}` : "."}`);
  if (message) throw new Error(`Linear refused the request: ${message}`);
  if (!isObject(body) || !isObject(body.data)) throw new Error("Linear's answer has no data.");
  return body.data;
}

/** settings.api without a trailing slash, or Linear's own address. */
function apiOf(settings: Settings): string {
  const api = settings.api ?? DEFAULT_API;
  if (typeof api !== "string" || api === "") throw new Error(`settings.api must be the address of Linear's API, such as ${DEFAULT_API}.`);
  return api.replace(/\/+$/, "");
}

function teamOf(settings: Settings): string {
  const team = optionalText(settings, "team", "the key of the Linear team to watch, such as ENG");
  if (!team) throw new Error("Set settings.team to the key of the Linear team to watch, such as ENG.");
  return team;
}

/** A setting that may be absent, and is text when given. */
function optionalText(settings: Settings, name: string, what: string): string | undefined {
  const value = settings[name];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new Error(`settings.${name} must be ${what}.`);
  return value;
}

function nodesOf(connection: unknown): Record<string, unknown>[] {
  return isObject(connection) && Array.isArray(connection.nodes) ? connection.nodes.filter(isObject) : [];
}

/** The latest of the times, as given, or undefined when there is none. */
function latest(times: string[]): string | undefined {
  let best: string | undefined;
  for (const time of times) if (best === undefined || Date.parse(time) > Date.parse(best)) best = time;
  return best;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
