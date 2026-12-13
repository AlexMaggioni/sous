// The GitLab connector's definition for defineConnector: poll, receive and report
// (docs/features/triggers/DESIGN.md 6.5). It talks to GitLab's REST API with fetch, at
// settings.api, and reads its secrets from the helper's call.

import { timingSafeEqual } from "node:crypto";
import type { ConnectorDefinition, Delivery, PollAnswer, PollCall, ReceiveAnswer, ReceiveCall, ReportCall } from "@sous-run/connector";
import {
  eventDelivery,
  hookDeliveries,
  labelDelivery,
  MARK,
  projectOf,
  type Context,
  type GitLabEvent,
  type GitLabIssue,
  type GitLabLabelEvent,
} from "./map.js";

/** GitLab's API address, when settings.api is left out. */
export const DEFAULT_API = "https://gitlab.com/api/v4";

/** The most pages of 100 a poll reads from one list of events. */
export const PAGES = 10;

const PER_PAGE = 100;

/**
 * The most issues whose label events one poll reads. With the two event lists, the issue list and
 * the issues of new events, a poll makes about 45 requests, under GitLab.com's limit of 100 a
 * minute on the Free plan. A poll after more updates goes on from there the next time.
 */
const LABEL_READS = 40;

/** The time a poll of a project with no issue starts from. */
const FIRST = "1970-01-01T00:00:00.000Z";

/**
 * Where an event list stopped: the newest event id read, or, before the list showed any event, the
 * time its events must be after.
 */
type Mark = number | string;

/** Where the poll before stopped. */
interface Cursor {
  /** The issue events after this mark are new. */
  issue: Mark;
  /** The comments after this mark are new. */
  note: Mark;
  /** The updated_after of the next issue list. */
  issues: string;
  /** The page of that list to read, past 1 only when more issues than a page share that time. */
  page: number;
  /** The label events after this time are new, unless seen names them. */
  labels: string;
  /** The label events after the labels time that a poll gave already, by id, with their time. */
  seen: [number, string][];
}

/** A trigger's settings, read and checked. */
interface Settings {
  api: string;
  project: string;
  /** The username of sous's own account, when the person gives sous one: its actions are a bot's. */
  user?: string;
}

/**
 * The settings, checked: api (http or https, GitLab's own by default, with no slash at the end),
 * project (a numeric id or a path, required when `needProject`) and user (optional). A problem
 * throws a sentence that names the setting.
 */
function readSettings(settings: Record<string, unknown>, needProject: boolean): Settings {
  const api = settings.api ?? DEFAULT_API;
  if (typeof api !== "string" || !/^https?:\/\/[^/]/.test(api)) {
    throw new Error("The setting api must be the address of GitLab's API, such as https://gitlab.example.com/api/v4.");
  }
  const raw = settings.project;
  let project = "";
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) project = String(raw);
  else if (typeof raw === "string") project = raw.trim();
  else if (raw !== undefined) throw new Error("The setting project must be the project's numeric id or its path, such as acme/app.");
  if (needProject && !project) {
    throw new Error(
      raw === undefined
        ? "The setting project is missing. Give the project's numeric id or its path, such as acme/app."
        : "The setting project is empty. Give the project's numeric id or its path, such as acme/app.",
    );
  }
  const user = settings.user;
  if (user !== undefined && (typeof user !== "string" || !user)) throw new Error("The setting user must be a GitLab username.");
  return { api: api.replace(/\/+$/, ""), project, ...(user ? { user } : {}) };
}

/** GitLab's message in an error answer, or the answer's text. */
async function messageOf(response: Response): Promise<string> {
  const body = await response.text();
  try {
    const parsed = JSON.parse(body) as { message?: unknown; error?: unknown };
    const message = parsed.message ?? parsed.error;
    if (message !== undefined) return typeof message === "string" ? message : JSON.stringify(message);
  } catch {
    // The answer is not JSON: its text is the message.
  }
  return body.slice(0, 300);
}

/**
 * Calls GitLab's API with the token, and gives the JSON answer and whether a list has a next page,
 * by its x-next-page header or a Link header with rel="next". An answer that is not 2xx throws.
 */
async function request(settings: Settings, token: string, method: string, path: string, body?: unknown): Promise<{ json: unknown; more: boolean }> {
  const response = await fetch(`${settings.api}${path}`, {
    method,
    headers: {
      "PRIVATE-TOKEN": token,
      accept: "application/json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`GitLab answered ${response.status} to ${method} ${path}: ${await messageOf(response)}`);
  const more = Boolean(response.headers.get("x-next-page")?.trim()) || /rel="next"/.test(response.headers.get("link") ?? "");
  return { json: await response.json(), more };
}

/** One page of a list, and whether a next page follows; or a sentence that says GitLab gave something else. */
async function pageOf<T>(settings: Settings, token: string, path: string): Promise<{ items: T[]; more: boolean }> {
  const { json, more } = await request(settings, token, "GET", path);
  if (!Array.isArray(json)) throw new Error(`GitLab answered GET ${path} with something other than a list.`);
  return { items: json as T[], more };
}

/** The project as it goes in a path: a path such as acme/app becomes acme%2Fapp. */
const projectPath = (settings: Settings) => `/projects/${encodeURIComponent(settings.project)}`;

/** Whether a text is a time Date can read. */
const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

/** Whether a value is a mark: an event id, or a time. */
const isMark = (value: unknown): value is Mark => (typeof value === "number" && Number.isInteger(value) && value >= 0) || isTime(value);

/** The cursor a poll wrote, or a sentence that says the text is not one. */
function readCursor(text: string): Cursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  const cursor = parsed as Partial<Cursor> | undefined;
  if (
    !cursor ||
    !isMark(cursor.issue) ||
    !isMark(cursor.note) ||
    !isTime(cursor.issues) ||
    !isTime(cursor.labels) ||
    typeof cursor.page !== "number" ||
    !Number.isInteger(cursor.page) ||
    cursor.page < 1 ||
    !Array.isArray(cursor.seen) ||
    !cursor.seen.every((pair) => Array.isArray(pair) && typeof pair[0] === "number" && isTime(pair[1]))
  ) {
    throw new Error(`The cursor ${JSON.stringify(text)} is not one the gitlab connector wrote. Remove the trigger's state to start again.`);
  }
  return cursor as Cursor;
}

/** The later of two ISO times. */
const later = (a: string, b: string) => (Date.parse(b) > Date.parse(a) ? b : a);

/** Whether an event is after a mark: a higher id than the mark's, or a later time. */
const isAfter = (event: GitLabEvent, mark: Mark) => (typeof mark === "number" ? event.id > mark : Date.parse(event.created_at) > Date.parse(mark));

/** The path of a page of the events of a target type, newest first. */
const eventsPath = (settings: Settings, target: string, page: number) =>
  `${projectPath(settings)}/events?${new URLSearchParams({ target_type: target, per_page: String(PER_PAGE), page: String(page) })}`;

/**
 * The events of a target type after a mark, newest first, and the mark the next poll starts from.
 * It reads pages of 100 newest first. GitLab leaves out the events the token may not see after it
 * pages them, so a page can be short or empty while later pages hold events: it stops at a page
 * that reaches an event not after the mark, at the last page, or after PAGES pages.
 */
async function eventsAfter(settings: Settings, token: string, target: string, mark: Mark): Promise<{ events: GitLabEvent[]; mark: Mark }> {
  const found = new Map<number, GitLabEvent>();
  for (let page = 1; page <= PAGES; page += 1) {
    const { items, more } = await pageOf<GitLabEvent>(settings, token, eventsPath(settings, target, page));
    for (const event of items) if (isAfter(event, mark) && !found.has(event.id)) found.set(event.id, event);
    if (!more || items.some((event) => !isAfter(event, mark))) break;
  }
  const events = [...found.values()];
  return { events, mark: events.length > 0 ? Math.max(...events.map((event) => event.id)) : mark };
}

/**
 * The newest event id of a target type that the token may see, for the baseline. It reads pages of
 * 100 newest first until one shows an event, up to PAGES pages. When none does, the mark is the
 * time given, so the first poll still gives only the events after the baseline.
 */
async function newestMark(settings: Settings, token: string, target: string, time: string): Promise<Mark> {
  for (let page = 1; page <= PAGES; page += 1) {
    const { items, more } = await pageOf<GitLabEvent>(settings, token, eventsPath(settings, target, page));
    if (items.length > 0) return Math.max(...items.map((event) => event.id));
    if (!more) break;
  }
  return time;
}

/**
 * One page of the issues updated on or after a time, oldest update first, LABEL_READS at most, and
 * where the next poll's list starts: the newest update read and page 1. When more issues than a
 * page share the time the list starts from, the next poll reads that time's next page. whole is
 * true when no page follows.
 */
async function issuesSince(
  settings: Settings,
  token: string,
  since: string,
  page: number,
): Promise<{ issues: GitLabIssue[]; next: string; page: number; whole: boolean }> {
  const query = new URLSearchParams({ updated_after: since, order_by: "updated_at", sort: "asc", per_page: String(LABEL_READS), page: String(page) });
  const { items: issues, more } = await pageOf<GitLabIssue>(settings, token, `${projectPath(settings)}/issues?${query}`);
  const next = issues.reduce((time, issue) => later(time, issue.updated_at), since);
  const stuck = more && Date.parse(next) === Date.parse(since);
  return { issues, next, page: stuck ? page + 1 : 1, whole: !more };
}

/** The label events of an issue, oldest first, as GitLab lists them, up to PAGES pages. */
async function labelEvents(settings: Settings, token: string, iid: number): Promise<GitLabLabelEvent[]> {
  const found: GitLabLabelEvent[] = [];
  for (let page = 1; page <= PAGES; page += 1) {
    const query = new URLSearchParams({ per_page: String(PER_PAGE), page: String(page) });
    const { items, more } = await pageOf<GitLabLabelEvent>(settings, token, `${projectPath(settings)}/issues/${iid}/resource_label_events?${query}`);
    found.push(...items);
    if (!more) break;
  }
  return found;
}

/** The issues of the given iids, by iid, read in lists of 100. */
async function issuesByIid(settings: Settings, token: string, iids: number[]): Promise<Map<number, GitLabIssue>> {
  const found = new Map<number, GitLabIssue>();
  const sorted = [...new Set(iids)].sort((a, b) => a - b);
  for (let start = 0; start < sorted.length; start += PER_PAGE) {
    const query = new URLSearchParams(sorted.slice(start, start + PER_PAGE).map((iid): [string, string] => ["iids[]", String(iid)]));
    query.set("per_page", String(PER_PAGE));
    const { items } = await pageOf<GitLabIssue>(settings, token, `${projectPath(settings)}/issues?${query}`);
    for (const issue of items) found.set(issue.iid, issue);
  }
  return found;
}

/** The iid of the issue an event is about, when it is about one. */
const iidOf = (event: GitLabEvent) => (event.note ? event.note.noteable_iid : event.target_type === "Issue" ? event.target_iid : undefined);

/**
 * The first poll: no deliveries, and a cursor at the newest issue event and comment the token may
 * see, and at the newest issue update. An event list that shows no event starts from that update.
 */
async function baseline(settings: Settings, token: string): Promise<PollAnswer> {
  const query = new URLSearchParams({ order_by: "updated_at", sort: "desc", per_page: "1" });
  const { items } = await pageOf<GitLabIssue>(settings, token, `${projectPath(settings)}/issues?${query}`);
  const time = items[0]?.updated_at ?? FIRST;
  const cursor: Cursor = {
    issue: await newestMark(settings, token, "issue", time),
    note: await newestMark(settings, token, "note", time),
    issues: time,
    page: 1,
    labels: time,
    seen: [],
  };
  return { deliveries: [], cursor: JSON.stringify(cursor) };
}

/**
 * A poll. With no cursor it is the baseline. From a cursor, it gives the issue events and the
 * comments after their marks, each list read on its own mark, and the label events after the
 * cursor's time, and not seen, on one page of the issues updated since, oldest first.
 */
async function poll({ settings: given, cursor: text, secrets }: PollCall): Promise<PollAnswer> {
  const settings = readSettings(given, true);
  const token = secrets.GITLAB_TOKEN ?? "";
  if (text === null) return baseline(settings, token);
  const cursor = readCursor(text);
  const context: Context = { project: settings.project, self: settings.user };
  const issueEvents = await eventsAfter(settings, token, "issue", cursor.issue);
  const notes = await eventsAfter(settings, token, "note", cursor.note);
  const events = [...issueEvents.events, ...notes.events];
  const updated = await issuesSince(settings, token, cursor.issues, cursor.page);
  const issues = new Map(updated.issues.map((issue) => [issue.iid, issue]));
  const seen = new Map(cursor.seen);
  const deliveries: Delivery[] = [];
  for (const issue of updated.issues) {
    for (const event of await labelEvents(settings, token, issue.iid)) {
      if (Date.parse(event.created_at) <= Date.parse(cursor.labels) || seen.has(event.id)) continue;
      seen.set(event.id, event.created_at);
      const delivery = labelDelivery(event, issue, context);
      if (delivery) deliveries.push(delivery);
    }
  }
  const missing = events.flatMap((event) => {
    const iid = iidOf(event);
    return typeof iid === "number" && !issues.has(iid) && eventDelivery(event, context) ? [iid] : [];
  });
  if (missing.length > 0) for (const [iid, issue] of await issuesByIid(settings, token, missing)) issues.set(iid, issue);
  for (const event of events) {
    const iid = iidOf(event);
    const delivery = eventDelivery(event, context, typeof iid === "number" ? issues.get(iid) : undefined);
    if (delivery) deliveries.push(delivery);
  }
  deliveries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const labels = updated.whole ? later(cursor.labels, updated.next) : cursor.labels;
  const next: Cursor = {
    issue: issueEvents.mark,
    note: notes.mark,
    issues: updated.next,
    page: updated.page,
    labels,
    seen: [...seen].filter(([, at]) => Date.parse(at) > Date.parse(labels)).sort(([a], [b]) => a - b),
  };
  return { deliveries, cursor: JSON.stringify(next) };
}

/** Whether two texts are equal, in a time that does not depend on where they differ. */
function sameSecret(given: string, secret: string): boolean {
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * A webhook. Its X-Gitlab-Token header must equal the secret GITLAB_WEBHOOK_SECRET, compared in
 * constant time, and its body must be JSON. A hook of another project than the project setting is
 * refused. Each Issue Hook and Note Hook it maps gives deliveries.
 */
async function receive({ settings: given, headers, body, secrets }: ReceiveCall): Promise<ReceiveAnswer> {
  const settings = readSettings(given, false);
  const token = headers["x-gitlab-token"];
  if (token === undefined) return { accept: false, why: "The webhook has no X-Gitlab-Token header." };
  if (!sameSecret(token, secrets.GITLAB_WEBHOOK_SECRET ?? "")) {
    return { accept: false, why: "The webhook's X-Gitlab-Token header is not the secret GITLAB_WEBHOOK_SECRET." };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return { accept: false, why: "The webhook's body is not JSON." };
  }
  const project = projectOf(payload, settings.project);
  if ("why" in project) return { accept: false, why: project.why };
  return { accept: true, deliveries: hookDeliveries(payload, { project: project.project, self: settings.user }) };
}

/** The project and iid of an item `gitlab:<project>#<iid>`, or a sentence that says it is not one. */
function readItem(item: string | undefined): { project: string; iid: string } {
  if (!item) throw new Error("The run has no item, so the gitlab connector has no issue to post the report on.");
  const hash = item.lastIndexOf("#");
  const project = item.startsWith("gitlab:") && hash > 7 ? item.slice(7, hash) : "";
  const iid = hash === -1 ? "" : item.slice(hash + 1);
  if (!project || !/^\d+$/.test(iid)) {
    throw new Error(`The item ${item} is not a GitLab item, such as gitlab:acme/app#12, so the gitlab connector cannot report on it.`);
  }
  return { project, iid };
}

/**
 * A report: the text, the link when there is one, and the mark on the last line, as a note on the
 * item's issue. The mark tells poll and receive that the note is sous's own.
 */
async function report({ settings: given, item, text, link, secrets }: ReportCall): Promise<void> {
  const target = readItem(item);
  const settings = readSettings({ ...given, project: target.project }, true);
  const note = `${link ? `${text}\n\n${link}` : text}\n\n${MARK}`;
  await request(settings, secrets.GITLAB_TOKEN ?? "", "POST", `${projectPath(settings)}/issues/${target.iid}/notes`, { body: note });
}

/** The definition main.ts hands to defineConnector. */
export const connector: ConnectorDefinition = {
  name: "gitlab",
  version: "0.2.0",
  secrets: { poll: ["GITLAB_TOKEN"], receive: ["GITLAB_WEBHOOK_SECRET"], report: ["GITLAB_TOKEN"] },
  poll,
  receive,
  report,
};
