// The Linear connector's definition, which src/main.ts hands to defineConnector. It asks Linear's
// GraphQL API with node's fetch and checks a webhook's signature with node:crypto. linear.ts maps
// what it reads to deliveries.

import { createHmac, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import type { ConnectorDefinition, Delivery, PollAnswer, PollCall, ReceiveAnswer, ReceiveCall, ReportCall, Settings } from "@sous-run/connector";
import { MARK, commentDelivery, issueDeliveries, webhookDeliveries, type HistoryEntry, type LinearComment, type LinearIssue } from "./linear.js";

/** What settings.user must be. */
const SELF = "the id of the Linear user sous acts as, a machine account of its own";

/** Linear's API, when settings.api does not name another. */
const DEFAULT_API = "https://api.linear.app";

/** How many pages of issues, of comments, and of one issue's further history, one poll reads at most. */
const MAX_PAGES = 5;

/**
 * Page sizes. Linear refuses a query over 10,000 points of complexity, and a connection multiplies
 * its children's points by its page size, so the pages stay small: about 2,100 points a page of
 * issues and 1,600 a page of comments. The queries select no plain list of records, such as a
 * history entry's addedLabels, in case Linear counts one as 50 records. test/cost.test.ts reckons
 * them.
 */
const ISSUE_PAGE = 10;
const COMMENT_PAGE = 50;
const HISTORY_FIRST = 20;
const HISTORY_PAGE = 50;
const LABEL_PAGE = 20;
const LABEL_LOOKUP = 250;

/** The cursor of a baseline on a team with no issue and no comment yet. */
const START_OF_TIME = "1970-01-01T00:00:00.000Z";

/** A Linear issue as `linear:<identifier>`, such as linear:ENG-12. */
const ITEM = /^linear:([A-Za-z0-9]+-\d+)$/;

const TEAM_FILTER = "team: { key: { eq: $team } }";
const USER = "id name app";
const BOT = "name type";
const STATE = "name type";
const LABELS = `labels(first: ${LABEL_PAGE}) { nodes { id name } }`;
const ENTRY = `id createdAt actor { ${USER} } botActor { ${BOT} } addedLabelIds removedLabelIds fromState { ${STATE} } toState { ${STATE} } fromAssignee { id name } fromAssigneeId toAssignee { id name } fromTitle toTitle updatedDescription`;

const LATEST = `query SousLatest($team: String!) { issues(first: 1, orderBy: updatedAt, filter: { ${TEAM_FILTER} }) { nodes { updatedAt } } comments(first: 1, orderBy: createdAt, filter: { issue: { ${TEAM_FILTER} } }) { nodes { createdAt } } }`;

const ISSUES = `query SousIssues($team: String!, $since: DateTimeOrDuration!, $page: String) { issues(last: ${ISSUE_PAGE}, before: $page, orderBy: updatedAt, filter: { ${TEAM_FILTER}, updatedAt: { gt: $since } }) { nodes { id identifier title description url createdAt updatedAt state { ${STATE} } ${LABELS} creator { ${USER} } botActor { ${BOT} } history(first: ${HISTORY_FIRST}) { nodes { ${ENTRY} } pageInfo { hasNextPage endCursor } } } pageInfo { hasPreviousPage endCursor } } }`;

const HISTORY = `query SousHistory($issue: String!, $page: String) { issue(id: $issue) { history(first: ${HISTORY_PAGE}, after: $page) { nodes { ${ENTRY} } pageInfo { hasNextPage endCursor } } } }`;

const COMMENTS = `query SousComments($team: String!, $since: DateTimeOrDuration!, $upper: DateTimeOrDuration!, $page: String) { comments(last: ${COMMENT_PAGE}, before: $page, orderBy: createdAt, filter: { createdAt: { gt: $since, lte: $upper }, issue: { ${TEAM_FILTER} } }) { nodes { id body url createdAt user { ${USER} } botActor { ${BOT} } issue { id identifier title url state { ${STATE} } ${LABELS} } } pageInfo { hasPreviousPage endCursor } } }`;

/** The names of labels a history entry names by id alone, archived ones too. */
const LABEL_NAMES = `query SousLabels($ids: [ID!]!) { issueLabels(first: ${LABEL_LOOKUP}, includeArchived: true, filter: { id: { in: $ids } }) { nodes { id name } } }`;

const REPORT = "mutation SousReport($issue: String!, $body: String!) { commentCreate(input: { issueId: $issue, body: $body }) { success comment { id url } } }";

interface Connection<T> {
  nodes: T[];
  pageInfo?: { hasNextPage?: boolean; hasPreviousPage?: boolean; endCursor: string | null };
}

/**
 * Where the next poll goes on. `issues` and `comments` are the times up to which each list gave
 * every event. `scan`, when a poll stopped at its cap in the issues, is the update time of the last
 * issue it read: the next poll reads the issues from there, still giving events after `issues`.
 */
interface Position {
  issues: string;
  comments: string;
  scan?: string;
}

export const connector: ConnectorDefinition = {
  name: "linear",
  // The version of the package.json one folder up. src/ and dist/ both sit one folder below it.
  version: (createRequire(import.meta.url)("../package.json") as { version: string }).version,
  secrets: { poll: ["LINEAR_API_KEY"], receive: ["LINEAR_WEBHOOK_SECRET"], report: ["LINEAR_API_KEY"] },
  poll,
  receive,
  report,
};

/**
 * Reads the team's events after the cursor. The rules:
 *
 * - First it asks for the team's latest issue change and latest comment. The later of the two is
 *   the upper time: this poll gives only events at or before it, so a change made while the poll
 *   reads its pages comes in the next poll.
 * - With no cursor, it reads no events and answers the upper time as the cursor, or the start of
 *   time when the team has none.
 * - With a cursor, it reads the issues updated after it, oldest first, with their history, then
 *   the comments made after it and at or before the upper time, oldest first. It reads a list only
 *   when that list's own latest time is past the list's place in the cursor, or an issue scan is
 *   under way. Each list goes on while Linear says more records come, up to MAX_PAGES pages.
 * - It answers the deliveries oldest first, by time then id. The next cursor is the upper time,
 *   or, when a list stopped at its cap, where that list goes on (see Position). A cursor that is
 *   one time is the same for both lists.
 * - It asks nothing about the API key's own user. Only settings.user makes a user's events a bot's.
 */
async function poll(call: PollCall): Promise<PollAnswer> {
  const api = apiOf(call.settings);
  const team = teamOf(call.settings);
  const self = optionalText(call.settings, "user", SELF);
  const ask = (query: string, variables: Record<string, unknown>) => graphql(api, call.secrets.LINEAR_API_KEY!, query, variables);
  const position = call.cursor === null ? null : readCursor(call.cursor);
  const data = await ask(LATEST, { team });
  const timeOf = (list: unknown, field: string) => latest(nodesOf(list).map((node) => node[field]).filter((time): time is string => typeof time === "string"));
  const latestIssue = timeOf(data.issues, "updatedAt");
  const latestComment = timeOf(data.comments, "createdAt");
  const upper = latest([latestIssue, latestComment].filter((time): time is string => time !== undefined)) ?? START_OF_TIME;
  if (position === null) return { deliveries: [], cursor: upper };
  const top = Date.parse(upper);
  const moved = (time: string | undefined, since: string) => time !== undefined && Date.parse(time) > Date.parse(since);
  // A list that did not move since its place in the cursor has nothing up to the upper time.
  const next: Position = { ...position, issues: latest([position.issues, upper])!, comments: latest([position.comments, upper])! };
  const deliveries: Delivery[] = [];
  if (position.scan !== undefined || moved(latestIssue, position.issues)) {
    next.issues = position.issues;
    // gt one millisecond before the scan time reads the issue with that very time again.
    const since = position.scan === undefined ? position.issues : before(position.scan);
    const { records, done } = await readPages<LinearIssue>(async (page) => (await ask(ISSUES, { team, since, page })).issues);
    const after = Date.parse(position.issues);
    const histories = new Map<LinearIssue, HistoryEntry[]>();
    for (const issue of records) histories.set(issue, await historyOf(issue, after, ask));
    const names = await labelNames(histories, (time) => time > after && time <= top, ask);
    for (const [issue, entries] of histories) deliveries.push(...issueDeliveries(issue, entries, after, top, self, names));
    delete next.scan;
    if (done) next.issues = latest([position.issues, upper])!;
    // An issue read past the upper time may hide one changed between the two: go on from the upper time.
    else next.scan = Date.parse(records.at(-1)!.updatedAt) < top ? records.at(-1)!.updatedAt : upper;
  }
  if (moved(latestComment, position.comments)) {
    const since = position.comments;
    const { records, done } = await readPages<LinearComment>(async (page) => (await ask(COMMENTS, { team, since, upper, page })).comments);
    const after = Date.parse(since);
    for (const comment of records) {
      const time = Date.parse(comment.createdAt);
      const one = time > after && time <= top ? commentDelivery(comment, self) : null;
      if (one) deliveries.push(one);
    }
    // A comment past the cap may share the last one's time, so the next poll reads that time again.
    next.comments = done ? upper : before(records.at(-1)!.createdAt);
  }
  deliveries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { deliveries, cursor: writeCursor(next) };
}

/**
 * The records of up to MAX_PAGES pages read with `last` and `before`, oldest first, and whether the
 * list ended. Linear's rule: more records follow while pageInfo.hasPreviousPage is true, and the
 * page's endCursor is the next `before`. A page may be shorter than asked.
 */
async function readPages<T>(read: (page: string | null) => Promise<unknown>): Promise<{ records: T[]; done: boolean }> {
  const records: T[] = [];
  let page: string | null = null;
  for (let n = 0; n < MAX_PAGES; n++) {
    const connection = (await read(page)) as Connection<T> | undefined;
    if (!isObject(connection) || !Array.isArray(connection.nodes)) throw new Error("Linear's answer has no list of records.");
    records.push(...connection.nodes);
    const end = connection.pageInfo?.endCursor;
    if (connection.pageInfo?.hasPreviousPage !== true || !end) return { records, done: true };
    page = end;
  }
  return { records, done: false };
}

/**
 * The issue's history entries, newest first: the first page the issue came with, then further
 * pages while the oldest entry read is still after `after`, up to MAX_PAGES more. When there is
 * still more, the poll gives what it read and writes to stderr that it stopped.
 */
async function historyOf(issue: LinearIssue, after: number, ask: Ask): Promise<HistoryEntry[]> {
  const entries = [...(issue.history?.nodes ?? [])];
  let info = issue.history?.pageInfo;
  const more = () => info?.hasNextPage === true && !!info.endCursor && entries.length > 0 && Date.parse(entries.at(-1)!.createdAt) > after;
  for (let n = 0; n < MAX_PAGES && more(); n++) {
    const data = await ask(HISTORY, { issue: issue.id, page: info!.endCursor });
    const history = isObject(data.issue) ? (data.issue.history as Connection<HistoryEntry> | undefined) : undefined;
    if (!isObject(history) || !Array.isArray(history.nodes)) throw new Error("Linear's answer has no list of records.");
    entries.push(...history.nodes);
    info = history.pageInfo;
  }
  if (more()) {
    console.error(`Linear issue ${issue.identifier} has more history since the last poll than one poll reads, ${HISTORY_FIRST + MAX_PAGES * HISTORY_PAGE} entries. The poll gives the newest ${entries.length} and skips the older ones.`);
  }
  return entries;
}

/**
 * The names of the labels the entries in the poll's window add or remove. The issues' own labels
 * name most of them; one request per 250 others asks Linear for the rest. A label Linear no longer
 * has stays unnamed.
 */
async function labelNames(histories: Map<LinearIssue, HistoryEntry[]>, inWindow: (time: number) => boolean, ask: Ask): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const wanted = new Set<string>();
  for (const [issue, entries] of histories) {
    for (const label of issue.labels?.nodes ?? []) names.set(label.id, label.name);
    for (const entry of entries.filter((one) => inWindow(Date.parse(one.createdAt)))) for (const id of [...(entry.addedLabelIds ?? []), ...(entry.removedLabelIds ?? [])]) wanted.add(id);
  }
  const missing = [...wanted].filter((id) => !names.has(id));
  for (let start = 0; start < missing.length; start += LABEL_LOOKUP) {
    const data = await ask(LABEL_NAMES, { ids: missing.slice(start, start + LABEL_LOOKUP) });
    for (const label of nodesOf(data.issueLabels)) if (typeof label.id === "string" && typeof label.name === "string") names.set(label.id, label.name);
  }
  return names;
}

/** One millisecond before the time, so `gt` reads that very time again. */
function before(time: string): string {
  return new Date(Date.parse(time) - 1).toISOString();
}

type Ask = (query: string, variables: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** The cursor as a Position. A cursor is one time, or the JSON of a Position. */
function readCursor(cursor: string): Position {
  const wrong = new Error(`The cursor "${cursor}" is not a time. Poll with no cursor to start again.`);
  let position: Position;
  if (cursor.startsWith("{")) {
    let value: unknown;
    try {
      value = JSON.parse(cursor);
    } catch {
      throw wrong;
    }
    if (!isObject(value)) throw wrong;
    position = { issues: value.issues as string, comments: value.comments as string, ...(value.scan === undefined ? {} : { scan: value.scan as string }) };
  } else {
    position = { issues: cursor, comments: cursor };
  }
  for (const time of Object.values(position)) if (typeof time !== "string" || Number.isNaN(Date.parse(time))) throw wrong;
  return position;
}

function writeCursor(position: Position): string {
  return position.scan === undefined && position.issues === position.comments ? position.issues : JSON.stringify(position);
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
  try {
    new Headers({ authorization: key });
  } catch {
    throw new Error("LINEAR_API_KEY is not a valid header value. Check it for a line break or a character that is not ASCII.");
  }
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
