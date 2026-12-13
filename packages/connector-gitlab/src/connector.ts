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

/** The most pages of 100 a poll reads from one list. */
export const PAGES = 10;

const PER_PAGE = 100;

/** The time a poll of a project with no issue starts from. */
const FIRST = "1970-01-01T00:00:00.000Z";

/** Where the poll before stopped: the newest event id it read, and the times its lists reach. */
interface Cursor {
  /** The newest event id read. A poll gives the events after it. */
  event: number;
  /** The updated_after of the next issue list. */
  issues: string;
  /** The label events after this time are new. */
  labels: string;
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

/** Calls GitLab's API with the token, and gives the JSON answer. An answer that is not 2xx throws. */
async function call(settings: Settings, token: string, method: string, path: string, body?: unknown): Promise<unknown> {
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
  return response.json();
}

/** A list answer, or a sentence that says GitLab gave something else. */
async function listOf<T>(settings: Settings, token: string, path: string): Promise<T[]> {
  const answer = await call(settings, token, "GET", path);
  if (!Array.isArray(answer)) throw new Error(`GitLab answered GET ${path} with something other than a list.`);
  return answer as T[];
}

/** The project as it goes in a path: a path such as acme/app becomes acme%2Fapp. */
const projectPath = (settings: Settings) => `/projects/${encodeURIComponent(settings.project)}`;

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
    typeof cursor.event !== "number" ||
    typeof cursor.issues !== "string" ||
    typeof cursor.labels !== "string" ||
    Number.isNaN(Date.parse(cursor.issues)) ||
    Number.isNaN(Date.parse(cursor.labels))
  ) {
    throw new Error(`The cursor ${JSON.stringify(text)} is not one the gitlab connector wrote. Remove the trigger's state to start again.`);
  }
  return cursor as Cursor;
}

/** The later of two ISO times. */
const later = (a: string, b: string) => (Date.parse(b) > Date.parse(a) ? b : a);

/**
 * The events of a target type after an id, newest first. It reads pages of 100 newest first, and
 * stops at the page that reaches the id, at a page shorter than a full one, or after PAGES pages.
 */
async function eventsAfter(settings: Settings, token: string, target: string, after: number): Promise<GitLabEvent[]> {
  const found: GitLabEvent[] = [];
  for (let page = 1; page <= PAGES; page += 1) {
    const query = new URLSearchParams({ target_type: target, per_page: String(PER_PAGE), page: String(page) });
    const events = await listOf<GitLabEvent>(settings, token, `${projectPath(settings)}/events?${query}`);
    found.push(...events.filter((event) => event.id > after));
    if (events.length < PER_PAGE || events.some((event) => event.id <= after)) break;
  }
  return found;
}

/**
 * The issues updated on or after a time, oldest update first, and the time the next poll's list
 * starts from: the newest update read, or, when the list stopped at its page cap, the update of
 * its last issue.
 */
async function issuesSince(settings: Settings, token: string, since: string): Promise<{ issues: GitLabIssue[]; next: string; whole: boolean }> {
  const issues: GitLabIssue[] = [];
  for (let page = 1; page <= PAGES; page += 1) {
    const query = new URLSearchParams({ updated_after: since, order_by: "updated_at", sort: "asc", per_page: String(PER_PAGE), page: String(page) });
    const found = await listOf<GitLabIssue>(settings, token, `${projectPath(settings)}/issues?${query}`);
    issues.push(...found);
    if (found.length < PER_PAGE) return { issues, next: issues.reduce((time, issue) => later(time, issue.updated_at), since), whole: true };
  }
  return { issues, next: issues.at(-1)?.updated_at ?? since, whole: false };
}

/** The label events of an issue, oldest first, as GitLab lists them, up to PAGES pages. */
async function labelEvents(settings: Settings, token: string, iid: number): Promise<GitLabLabelEvent[]> {
  const found: GitLabLabelEvent[] = [];
  for (let page = 1; page <= PAGES; page += 1) {
    const query = new URLSearchParams({ per_page: String(PER_PAGE), page: String(page) });
    const events = await listOf<GitLabLabelEvent>(settings, token, `${projectPath(settings)}/issues/${iid}/resource_label_events?${query}`);
    found.push(...events);
    if (events.length < PER_PAGE) break;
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
    for (const issue of await listOf<GitLabIssue>(settings, token, `${projectPath(settings)}/issues?${query}`)) found.set(issue.iid, issue);
  }
  return found;
}

/** The iid of the issue an event is about, when it is about one. */
const iidOf = (event: GitLabEvent) => (event.note ? event.note.noteable_iid : event.target_type === "Issue" ? event.target_iid : undefined);

/** The first poll: no deliveries, and a cursor at the newest event and the newest issue update. */
async function baseline(settings: Settings, token: string): Promise<PollAnswer> {
  const newest = async (target: string) => {
    const query = new URLSearchParams({ target_type: target, per_page: "1" });
    const [event] = await listOf<GitLabEvent>(settings, token, `${projectPath(settings)}/events?${query}`);
    return event?.id ?? 0;
  };
  const event = Math.max(await newest("issue"), await newest("note"));
  const query = new URLSearchParams({ order_by: "updated_at", sort: "desc", per_page: "1" });
  const [issue] = await listOf<GitLabIssue>(settings, token, `${projectPath(settings)}/issues?${query}`);
  const time = issue?.updated_at ?? FIRST;
  return { deliveries: [], cursor: JSON.stringify({ event, issues: time, labels: time } satisfies Cursor) };
}

/**
 * A poll. With no cursor it is the baseline. From a cursor, it gives the issue events and the
 * comments after the cursor's event, and the label events after its time on the issues updated
 * since, oldest first.
 */
async function poll({ settings: given, cursor: text, secrets }: PollCall): Promise<PollAnswer> {
  const settings = readSettings(given, true);
  const token = secrets.GITLAB_TOKEN ?? "";
  if (text === null) return baseline(settings, token);
  const cursor = readCursor(text);
  const context: Context = { project: settings.project, self: settings.user };
  const events = [
    ...(await eventsAfter(settings, token, "issue", cursor.event)),
    ...(await eventsAfter(settings, token, "note", cursor.event)),
  ];
  const updated = await issuesSince(settings, token, cursor.issues);
  const issues = new Map(updated.issues.map((issue) => [issue.iid, issue]));
  const deliveries: Delivery[] = [];
  for (const issue of updated.issues) {
    for (const event of await labelEvents(settings, token, issue.iid)) {
      if (Date.parse(event.created_at) <= Date.parse(cursor.labels)) continue;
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
  const next: Cursor = {
    event: events.reduce((top, event) => Math.max(top, event.id), cursor.event),
    issues: updated.next,
    labels: updated.whole ? updated.next : cursor.labels,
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
  await call(settings, secrets.GITLAB_TOKEN ?? "", "POST", `${projectPath(settings)}/issues/${target.iid}/notes`, { body: note });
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
