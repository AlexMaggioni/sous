// The Jira connector's definition for defineConnector. main.ts runs it.
//
// poll searches the issues updated since its cursor, newest first, with their changelogs and
// comments. Its cursor is the update time of the newest issue it read and the keys of the issues
// updated at that time, as JSON text. receive checks the secret in the webhook's address. report
// posts a comment on the issue that ends with the report's mark.

import { createHash, timingSafeEqual } from "node:crypto";
import type { ConnectorDefinition, Delivery, PollAnswer, PollCall, ReceiveAnswer, ReceiveCall, ReportCall, Settings } from "@sous-run/connector";
import { issueDeliveries, jiraTime, REPORT_MARK, webhookDeliveries, type Context } from "./map.js";

/** The issues one search page asks for. */
export const PAGE_SIZE = 50;
/** The search pages one poll reads at most. */
export const PAGE_CAP = 5;

/** The fields a poll's search asks for. */
const FIELDS = "summary,status,labels,assignee,creator,created,updated,description,comment";

/** The settings every verb reads. */
interface Site {
  site: string;
  api: string;
  account: string | null;
}

/** The cursor: the newest update time read, and the keys of the issues updated at that time. */
interface Cursor {
  at: string | null;
  keys: string[];
}

interface SearchPage {
  issues?: { key: string; fields?: { updated?: string } }[];
  nextPageToken?: string;
  isLast?: boolean;
}

/** The site, the API's address and the account the settings name as sous's own. */
function siteOf(settings: Settings): Site {
  const { site, api, account } = settings;
  if (typeof site !== "string" || !/^https?:\/\/[^/]/.test(site)) {
    throw new Error("The setting site must be the Atlassian site's address, such as https://acme.atlassian.net.");
  }
  if (api !== undefined && (typeof api !== "string" || !/^https?:\/\/[^/]/.test(api))) {
    throw new Error("The setting api must be an address, such as https://acme.atlassian.net.");
  }
  if (account !== undefined && typeof account !== "string") throw new Error("The setting account must be an account id.");
  const trim = (text: string) => text.replace(/\/+$/, "");
  return { site: trim(site), api: trim(api ?? site), account: account ?? null };
}

/** The search's own clause, from the project or the jql setting. */
function clauseOf(settings: Settings): string {
  const { project, jql } = settings;
  if (jql !== undefined) {
    if (typeof jql !== "string" || !jql.trim()) throw new Error("The setting jql must be a JQL query.");
    if (/\border\s+by\b/i.test(jql)) throw new Error("The setting jql must not have an ORDER BY: the poll orders by update time.");
    return `(${jql})`;
  }
  if (project === undefined) throw new Error("Set project or jql: the poll needs to know which issues to read.");
  if (typeof project !== "string" || !project.trim()) throw new Error("The setting project must be a project key, such as ENG.");
  return `(project = "${project.replace(/["\\]/g, "\\$&")}")`;
}

function cursorOf(text: string | null): Cursor | null {
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  const { at, keys } = (value ?? {}) as { at?: unknown; keys?: unknown };
  const good = typeof value === "object" && (at === null || (typeof at === "string" && !Number.isNaN(Date.parse(at))));
  if (!good || !Array.isArray(keys) || !keys.every((key) => typeof key === "string")) {
    throw new Error("The cursor is not one this connector wrote. Remove the trigger's state to start again from a baseline.");
  }
  return { at: at as string | null, keys: keys as string[] };
}

/** The Basic sign-in of the email and the API token. */
function signIn(secrets: Record<string, string>): string {
  return `Basic ${Buffer.from(`${secrets.JIRA_EMAIL}:${secrets.JIRA_API_TOKEN}`).toString("base64")}`;
}

/** Calls the Jira API and gives its JSON answer, or fails with a sentence that has the status. */
async function call(site: Site, auth: string, method: string, path: string, body?: unknown): Promise<unknown> {
  const headers: Record<string, string> = { authorization: auth, accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${site.api}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text();
  if (!response.ok) throw new Error(`Jira answered ${response.status} to ${method} ${path.split("?")[0]}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/** Jira's JQL time a day before a time, in UTC. A day covers any zone the token user's JQL reads in. */
function jqlTime(at: string): string {
  return new Date(Date.parse(at) - 24 * 60 * 60 * 1000).toISOString().slice(0, 16).replace("T", " ");
}

function searchPath(jql: string, fields: string, token?: string, expand = true): string {
  const params = new URLSearchParams({ jql, maxResults: String(PAGE_SIZE), fields });
  if (expand) params.set("expand", "changelog");
  if (token) params.set("nextPageToken", token);
  return `/rest/api/3/search/jql?${params}`;
}

const updatedOf = (issue: { fields?: { updated?: string } }) => jiraTime(issue.fields?.updated ?? "");

/** The cursor after a read: the newest issue's update time and the keys updated then. */
function nextCursor(issues: { key: string; fields?: { updated?: string } }[], before: Cursor | null): Cursor {
  if (issues.length === 0) return before ?? { at: null, keys: [] };
  const at = updatedOf(issues[0]);
  const keys = issues.filter((issue) => Date.parse(updatedOf(issue)) === Date.parse(at)).map((issue) => issue.key);
  if (before?.at && Date.parse(before.at) === Date.parse(at)) keys.push(...before.keys.filter((key) => !keys.includes(key)));
  return { at, keys };
}

/** The first poll: no deliveries, and the cursor of the newest issue. */
async function baseline(site: Site, auth: string, clause: string): Promise<PollAnswer> {
  const page = (await call(site, auth, "GET", searchPath(`${clause} ORDER BY updated DESC`, "updated", undefined, false))) as SearchPage;
  return { deliveries: [], cursor: JSON.stringify(nextCursor(page.issues ?? [], null)) };
}

/** Whether an event is after the cursor: later than its time, or at it on an issue it has not seen. */
function after(delivery: Delivery, cursor: Cursor): boolean {
  if (cursor.at === null) return true;
  const at = Date.parse(delivery.at);
  const mark = Date.parse(cursor.at);
  return at > mark || (at === mark && !cursor.keys.includes((delivery.item ?? "").slice("jira:".length)));
}

/** The category key of each status, from GET /rest/api/3/status. */
async function categories(site: Site, auth: string): Promise<Map<string, string>> {
  const statuses = (await call(site, auth, "GET", "/rest/api/3/status")) as { id: string; statusCategory?: { key?: string } }[];
  return new Map(statuses.map((status) => [status.id, status.statusCategory?.key ?? ""]));
}

/** A poll from a cursor: the events after it, oldest first, and the cursor of the newest issue read. */
async function fromCursor(site: Site, auth: string, clause: string, cursor: Cursor): Promise<PollAnswer> {
  const jql = cursor.at === null ? `${clause} ORDER BY updated DESC` : `${clause} AND updated >= "${jqlTime(cursor.at)}" ORDER BY updated DESC`;
  const issues: { key: string; fields?: { updated?: string } }[] = [];
  let token: string | undefined;
  for (let pages = 0; pages < PAGE_CAP; pages += 1) {
    const page = (await call(site, auth, "GET", searchPath(jql, FIELDS, token))) as SearchPage;
    const read = page.issues ?? [];
    const older = read.findIndex((issue) => cursor.at !== null && Date.parse(updatedOf(issue)) < Date.parse(cursor.at));
    issues.push(...(older === -1 ? read : read.slice(0, older)));
    token = page.nextPageToken;
    if (older !== -1 || !token || page.isLast === true) break;
  }
  const context: Context = { site: site.site, self: site.account, categories: new Map() };
  const map = () => issues.flatMap((issue) => issueDeliveries(issue, context)).filter((delivery) => after(delivery, cursor));
  let deliveries = map();
  if (deliveries.some((delivery) => /^history:[^:]+:status$/.test(delivery.id))) {
    context.categories = await categories(site, auth);
    deliveries = map();
  }
  // The sort is stable: events at one time keep the order the search gave them.
  deliveries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { deliveries, cursor: JSON.stringify(nextCursor(issues, cursor)) };
}

/** Whether two texts are equal, in a time that does not depend on where they differ. */
function same(given: string, expected: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(given), digest(expected)) && given.length === expected.length;
}

/** The comment's body in the Atlassian document format: the text, then the link, then the mark. */
function commentOf(text: string, link: string | undefined): unknown {
  const content: unknown[] = [{ type: "text", text }];
  if (link) content.push({ type: "text", text: " " }, { type: "text", text: link, marks: [{ type: "link", attrs: { href: link } }] });
  const mark = { type: "paragraph", content: [{ type: "text", text: REPORT_MARK }] };
  return { body: { type: "doc", version: 1, content: [{ type: "paragraph", content }, mark] } };
}

export const jira = {
  name: "jira",
  version: "0.2.0",
  secrets: { poll: ["JIRA_EMAIL", "JIRA_API_TOKEN"], receive: ["JIRA_WEBHOOK_SECRET"], report: ["JIRA_EMAIL", "JIRA_API_TOKEN"] },
  async poll({ settings, cursor, secrets }: PollCall): Promise<PollAnswer> {
    const site = siteOf(settings);
    const clause = clauseOf(settings);
    const from = cursorOf(cursor);
    const auth = signIn(secrets);
    return from === null ? baseline(site, auth, clause) : fromCursor(site, auth, clause, from);
  },
  async receive({ settings, query, body, secrets }: ReceiveCall): Promise<ReceiveAnswer> {
    const site = siteOf(settings);
    const given = query.secret;
    if (given === undefined) return { accept: false, why: "The webhook's address has no secret parameter." };
    if (!same(given, secrets.JIRA_WEBHOOK_SECRET ?? "")) return { accept: false, why: "The address's secret does not match." };
    let payload: unknown;
    try {
      payload = JSON.parse(body.toString("utf8"));
    } catch {
      return { accept: false, why: "The webhook's body is not JSON." };
    }
    if (typeof payload !== "object" || payload === null) return { accept: false, why: "The webhook's body is not a JSON object." };
    return { accept: true, deliveries: webhookDeliveries(payload, { site: site.site, self: site.account, categories: new Map() }) };
  },
  async report({ settings, item, text, link, secrets }: ReportCall): Promise<void> {
    const site = siteOf(settings);
    if (item === undefined) throw new Error("The report has no item: a Jira report comments on an issue.");
    if (!item.startsWith("jira:")) throw new Error(`The item ${item} is not a Jira issue: a Jira item starts with jira:.`);
    const key = item.slice("jira:".length);
    await call(site, signIn(secrets), "POST", `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, commentOf(text, link));
  },
} satisfies ConnectorDefinition;
