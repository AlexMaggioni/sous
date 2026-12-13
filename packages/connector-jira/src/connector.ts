// The Jira connector's definition for defineConnector. main.ts runs it.
//
// poll searches the issues updated since its cursor, newest first, with their changelogs and
// comments. Jira's search shows a change some seconds late, so the cursor's time stays MARGIN_MS
// behind the newest change read, and the cursor keeps the ids of the events at or after that time,
// so the next poll gives each of them once. receive checks the secret in the webhook's address.
// report posts a comment on the issue that ends with the report's mark.

import { createHash, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import type { ConnectorDefinition, Delivery, PollAnswer, PollCall, ReceiveAnswer, ReceiveCall, ReportCall, Settings } from "@sous-run/connector";
import { issueDeliveries, jiraTime, REPORT_MARK, webhookDeliveries, type Context } from "./map.js";

/** The issues one search page asks for. */
export const PAGE_SIZE = 50;
/** The search pages one poll reads at most. */
export const PAGE_CAP = 5;
/** How far the cursor's time stays behind the newest change read: five minutes. */
export const MARGIN_MS = 5 * 60 * 1000;

/** The fields a poll's search asks for. */
const FIELDS = "summary,status,labels,assignee,creator,created,updated,description,comment";

/** The settings every verb reads. */
interface Site {
  site: string;
  api: string;
  account: string | null;
}

/**
 * The cursor: a time MARGIN_MS behind the newest change read, or null before any issue, and the
 * time of each event at or after it that a poll gave or the baseline saw, by the event's id.
 */
interface Cursor {
  at: string | null;
  given: Record<string, string>;
}

interface Found {
  key: string;
  fields?: { updated?: string };
}

interface SearchPage {
  issues?: Found[];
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
  const { at, given } = (value ?? {}) as { at?: unknown; given?: unknown };
  const time = (one: unknown) => typeof one === "string" && !Number.isNaN(Date.parse(one));
  const good = typeof value === "object" && (at === null || time(at));
  if (!good || typeof given !== "object" || given === null || Array.isArray(given) || !Object.values(given).every(time)) {
    throw new Error("The cursor is not one this connector wrote. Remove the trigger's state to start again from a baseline.");
  }
  return { at: at as string | null, given: given as Record<string, string> };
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
function jqlTime(at: number): string {
  return new Date(at - 24 * 60 * 60 * 1000).toISOString().slice(0, 16).replace("T", " ");
}

function searchPath(jql: string, token?: string): string {
  const params = new URLSearchParams({ jql, maxResults: String(PAGE_SIZE), fields: FIELDS, expand: "changelog" });
  if (token) params.set("nextPageToken", token);
  return `/rest/api/3/search/jql?${params}`;
}

const updatedOf = (issue: Found) => Date.parse(jiraTime(issue.fields?.updated ?? ""));

/**
 * The issues a search finds, newest first, down to the first one updated before the floor. floor
 * gets the newest issue's update time and gives the floor's, or null to read every page. A poll
 * reads PAGE_CAP pages at most, and writes a line to stderr when the cap stops it.
 */
async function read(site: Site, auth: string, jql: string, floor: (newest: number) => number | null): Promise<Found[]> {
  const issues: Found[] = [];
  let stop: number | null | undefined;
  let token: string | undefined;
  for (let pages = 0; pages < PAGE_CAP; pages += 1) {
    const page = (await call(site, auth, "GET", searchPath(jql, token))) as SearchPage;
    const found = page.issues ?? [];
    if (stop === undefined && found.length) stop = floor(updatedOf(found[0]));
    const older = found.findIndex((issue) => stop != null && updatedOf(issue) < stop);
    issues.push(...(older === -1 ? found : found.slice(0, older)));
    token = page.nextPageToken;
    if (older !== -1 || !token || page.isLast === true) return issues;
  }
  console.error(`The poll read ${PAGE_CAP} pages of ${PAGE_SIZE} issues and stopped there. Changes of the older issues it did not read are lost.`);
  return issues;
}

/**
 * The cursor after a read: its time moves to MARGIN_MS behind the newest issue read, never back,
 * and it keeps the events at or after that time that the cursor before had or this read found.
 */
function nextCursor(issues: Found[], events: Delivery[], before: Cursor): Cursor {
  const newest = issues.length ? updatedOf(issues[0]) - MARGIN_MS : null;
  const at = before.at === null || (newest !== null && newest > Date.parse(before.at)) ? newest : Date.parse(before.at);
  if (at === null) return { at: null, given: {} };
  const all = [...Object.entries(before.given), ...events.map((event): [string, string] => [event.id, event.at])];
  const kept = all.filter(([, time]) => Date.parse(time) >= at).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { at: new Date(at).toISOString(), given: Object.fromEntries(kept) };
}

/** The first poll: no deliveries, and a cursor that has seen every event of the issues read. */
async function baseline(site: Site, auth: string, clause: string, context: Context): Promise<PollAnswer> {
  const issues = await read(site, auth, `${clause} ORDER BY updated DESC`, (newest) => newest - MARGIN_MS);
  const events = issues.flatMap((issue) => issueDeliveries(issue, context));
  return { deliveries: [], cursor: JSON.stringify(nextCursor(issues, events, { at: null, given: {} })) };
}

/** The category key of each status, from GET /rest/api/3/status. */
async function categories(site: Site, auth: string): Promise<Map<string, string>> {
  const statuses = (await call(site, auth, "GET", "/rest/api/3/status")) as { id: string; statusCategory?: { key?: string } }[];
  return new Map(statuses.map((status) => [status.id, status.statusCategory?.key ?? ""]));
}

/** A poll from a cursor: the events at or after its time that it has not given, oldest first. */
async function fromCursor(site: Site, auth: string, clause: string, cursor: Cursor, context: Context): Promise<PollAnswer> {
  const since = cursor.at === null ? null : Date.parse(cursor.at);
  const jql = since === null ? `${clause} ORDER BY updated DESC` : `${clause} AND updated >= "${jqlTime(since)}" ORDER BY updated DESC`;
  const issues = await read(site, auth, jql, () => since);
  const events = () => issues.flatMap((issue) => issueDeliveries(issue, context));
  const fresh = (event: Delivery) => !Object.hasOwn(cursor.given, event.id) && (since === null || Date.parse(event.at) >= since);
  let deliveries = events().filter(fresh);
  if (deliveries.some((delivery) => /^history:[^:]+:status$/.test(delivery.id))) {
    context.categories = await categories(site, auth);
    deliveries = events().filter(fresh);
  }
  // The sort is stable: events at one time keep the order the search gave them.
  deliveries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { deliveries, cursor: JSON.stringify(nextCursor(issues, events(), cursor)) };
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
  // The version of the package.json one folder up. src/ and dist/ both sit one folder below it.
  version: (createRequire(import.meta.url)("../package.json") as { version: string }).version,
  secrets: { poll: ["JIRA_EMAIL", "JIRA_API_TOKEN"], receive: ["JIRA_WEBHOOK_SECRET"], report: ["JIRA_EMAIL", "JIRA_API_TOKEN"] },
  async poll({ settings, cursor, secrets }: PollCall): Promise<PollAnswer> {
    const site = siteOf(settings);
    const clause = clauseOf(settings);
    const from = cursorOf(cursor);
    const auth = signIn(secrets);
    const context: Context = { site: site.site, self: site.account, categories: new Map() };
    return from === null ? baseline(site, auth, clause, context) : fromCursor(site, auth, clause, from, context);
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
