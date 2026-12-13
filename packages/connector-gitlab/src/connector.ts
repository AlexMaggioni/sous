// The GitLab connector's definition for defineConnector: poll, receive and report
// (docs/features/triggers/DESIGN.md 6.5). It talks to GitLab's REST API with fetch, at
// settings.api, and reads its secrets from the helper's call.

import { timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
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
 * The most requests one poll makes, half of GitLab.com's limit of 100 a minute on the Free plan:
 * 20 pages of events at most, the issue list, 2 lists of the issues of new events, and pages of the
 * issue list and label reads with what is left. A poll that has more to read goes on from there the
 * next time.
 */
const POLL_REQUESTS = 50;

/** The issues one page of the issue list gives, the most GitLab allows. */
const ISSUE_PAGE = 100;

/** The requests a poll makes before its label reads when nothing waits: a page of each event list and the issue list. */
const QUIET = 3;

/** The most lists of 100 issues a poll reads for the issues of new events. */
const IID_READS = 2;

/**
 * How long GitLab can take to show a label event after its issue's update, in milliseconds. A poll
 * reads once more the label events of an issue updated less than this before the newest time GitLab
 * showed it.
 */
const LOOKBACK = 5000;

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
  /**
   * The issues updated on or after that time whose label events a poll read: the iid, the update
   * read, and whether a second read is due. The next poll skips an issue with that update and no
   * second read due.
   */
  read: [number, string, boolean][];
  /** The label events after this time are new, unless seen names them. */
  labels: string;
  /** The label events after the labels time that a poll gave, by id, with their time. */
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

/** GitLab's answer: its JSON, whether a list has a next page, and its Date header in ms, or 0. */
interface Answer {
  json: unknown;
  more: boolean;
  date: number;
}

/**
 * Calls GitLab's API with the token, and gives the JSON answer, whether a list has a next page, by
 * its x-next-page header or a Link header with rel="next", and the answer's Date. An answer that is
 * not 2xx throws.
 */
async function request(settings: Settings, token: string, method: string, path: string, body?: unknown): Promise<Answer> {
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
  const date = Date.parse(response.headers.get("date") ?? "");
  return { json: await response.json(), more, date: Number.isNaN(date) ? 0 : date };
}

/** A poll's way to GitLab: the settings, the token and the requests it made so far. */
interface Api {
  settings: Settings;
  token: string;
  used: number;
}

/** One page of a list, whether a next page follows, and the answer's Date; or a sentence that says GitLab gave something else. */
async function pageOf<T>(api: Api, path: string): Promise<{ items: T[]; more: boolean; date: number }> {
  api.used += 1;
  const { json, more, date } = await request(api.settings, api.token, "GET", path);
  if (!Array.isArray(json)) throw new Error(`GitLab answered GET ${path} with something other than a list.`);
  return { items: json as T[], more, date };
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
    !Array.isArray(cursor.read) ||
    !cursor.read.every((entry) => Array.isArray(entry) && typeof entry[0] === "number" && isTime(entry[1]) && typeof entry[2] === "boolean") ||
    !Array.isArray(cursor.seen) ||
    !cursor.seen.every((pair) => Array.isArray(pair) && typeof pair[0] === "number" && isTime(pair[1]))
  ) {
    throw new Error(`The cursor ${JSON.stringify(text)} is not one the gitlab connector wrote. Remove the trigger's state to start again.`);
  }
  return cursor as Cursor;
}

/** The later of two ISO times. */
const later = (a: string, b: string) => (Date.parse(b) > Date.parse(a) ? b : a);

/** An ISO time some milliseconds before another. */
const before = (time: string, ms: number) => new Date(Date.parse(time) - ms).toISOString();

/** Whether an event is after a mark: a higher id than the mark's, or a later time. */
const isAfter = (event: GitLabEvent, mark: Mark) => (typeof mark === "number" ? event.id > mark : Date.parse(event.created_at) > Date.parse(mark));

/** The path of a page of the events of a target type, newest first. */
const eventsPath = (settings: Settings, target: string, page: number) =>
  `${projectPath(settings)}/events?${new URLSearchParams({ target_type: target, per_page: String(PER_PAGE), page: String(page) })}`;

/**
 * The events of a target type after a mark, oldest first, each once. It reads pages of 100 newest
 * first. GitLab leaves out the events the token may not see after it pages them, so a page can be
 * short or empty while later pages hold events: it stops at a page that reaches an event not after
 * the mark, at the last page, or after PAGES pages. A new event moves the older ones down a place,
 * so a page can start with an event the page before gave: the map by id keeps it once.
 */
async function eventsAfter(api: Api, target: string, mark: Mark): Promise<GitLabEvent[]> {
  const found = new Map<number, GitLabEvent>();
  for (let page = 1; page <= PAGES; page += 1) {
    const { items, more } = await pageOf<GitLabEvent>(api, eventsPath(api.settings, target, page));
    for (const event of items) if (isAfter(event, mark)) found.set(event.id, event);
    if (!more || items.some((event) => !isAfter(event, mark))) break;
  }
  return [...found.values()].sort((a, b) => a.id - b.id);
}

/**
 * The newest event id of a target type that the token may see, for the baseline. It reads pages of
 * 100 newest first until one shows an event, up to PAGES pages. When none does, the mark is the
 * time given, so the first poll still gives only the events after the baseline.
 */
async function newestMark(api: Api, target: string, time: string): Promise<Mark> {
  for (let page = 1; page <= PAGES; page += 1) {
    const { items, more } = await pageOf<GitLabEvent>(api, eventsPath(api.settings, target, page));
    if (items.length > 0) return Math.max(...items.map((event) => event.id));
    if (!more) break;
  }
  return time;
}

/** A page of the issue list, and the answer's Date. */
interface IssuePage {
  issues: GitLabIssue[];
  more: boolean;
  date: number;
}

/** A page of the issues updated on or after a time, oldest update first. */
async function issuesSince(api: Api, since: string, page: number): Promise<IssuePage> {
  const query = new URLSearchParams({ updated_after: since, order_by: "updated_at", sort: "asc", per_page: String(ISSUE_PAGE), page: String(page) });
  const { items, more, date } = await pageOf<GitLabIssue>(api, `${projectPath(api.settings)}/issues?${query}`);
  return { issues: items, more, date };
}

/**
 * The label events of an issue, oldest first, as GitLab lists them, up to PAGES pages; or null when
 * a page would take the poll past POLL_REQUESTS.
 */
async function labelEvents(api: Api, iid: number): Promise<GitLabLabelEvent[] | null> {
  const found: GitLabLabelEvent[] = [];
  for (let page = 1; page <= PAGES; page += 1) {
    if (api.used >= POLL_REQUESTS) return null;
    const query = new URLSearchParams({ per_page: String(PER_PAGE), page: String(page) });
    const { items, more } = await pageOf<GitLabLabelEvent>(api, `${projectPath(api.settings)}/issues/${iid}/resource_label_events?${query}`);
    found.push(...items);
    if (!more) break;
  }
  return found;
}

/** The issues of the given iids, by iid, read in lists of 100. */
async function issuesByIid(api: Api, iids: number[]): Promise<Map<number, GitLabIssue>> {
  const found = new Map<number, GitLabIssue>();
  const sorted = [...new Set(iids)].sort((a, b) => a - b);
  for (let start = 0; start < sorted.length; start += PER_PAGE) {
    const query = new URLSearchParams(sorted.slice(start, start + PER_PAGE).map((iid): [string, string] => ["iids[]", String(iid)]));
    query.set("per_page", String(PER_PAGE));
    const { items } = await pageOf<GitLabIssue>(api, `${projectPath(api.settings)}/issues?${query}`);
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
async function baseline(api: Api): Promise<PollAnswer> {
  const query = new URLSearchParams({ order_by: "updated_at", sort: "desc", per_page: "1" });
  const { items } = await pageOf<GitLabIssue>(api, `${projectPath(api.settings)}/issues?${query}`);
  const time = items[0]?.updated_at ?? FIRST;
  const cursor: Cursor = {
    issue: await newestMark(api, "issue", time),
    note: await newestMark(api, "note", time),
    issues: time,
    read: [],
    labels: time,
    seen: [],
  };
  return { deliveries: [], cursor: JSON.stringify(cursor) };
}

/**
 * The events of both lists that this poll gives, and each list's next mark. The issues of up to
 * IID_READS lists of 100 iids are read, for the oldest events first. A list stops before its first
 * event whose issue is still unread, and the next poll gives it.
 */
async function eventsToGive(
  api: Api,
  lists: { events: GitLabEvent[]; mark: Mark }[],
  issues: Map<number, GitLabIssue>,
  context: Context,
): Promise<{ events: GitLabEvent[]; marks: Mark[] }> {
  const needs = (event: GitLabEvent) => {
    const iid = iidOf(event);
    return typeof iid === "number" && eventDelivery(event, context) ? iid : undefined;
  };
  const missing = new Set<number>();
  const oldest = lists.flatMap((list) => list.events).sort((a, b) => a.id - b.id);
  for (const event of oldest) {
    const iid = needs(event);
    if (iid !== undefined && !issues.has(iid) && missing.size < IID_READS * PER_PAGE) missing.add(iid);
  }
  if (missing.size > 0) for (const [iid, issue] of await issuesByIid(api, [...missing])) issues.set(iid, issue);
  const events: GitLabEvent[] = [];
  const marks = lists.map((list) => {
    let mark = list.mark;
    for (const event of list.events) {
      const iid = needs(event);
      if (iid !== undefined && !issues.has(iid) && !missing.has(iid)) break;
      events.push(event);
      mark = event.id;
    }
    return mark;
  });
  return { events, marks };
}

/** What a pass over the issue list did. */
interface Pass {
  deliveries: Delivery[];
  /** The issues whose label events it read, by iid, with the update read, and whether it was a second read. */
  read: Map<number, { updated: string; again: boolean }>;
  /** The label events given, by id, with their time. */
  seen: Map<number, string>;
  /** Where it stopped for lack of requests, or null when it reached the end of the list. */
  resume: string | null;
  /** The newest time GitLab showed: the newest update listed, or an answer's Date when later. */
  now: number;
}

/**
 * Reads the label events of the issues updated since the cursor, oldest update first, while the
 * poll has requests left. It skips an issue the cursor read with the same update and no second read
 * due, and an issue it read itself. Each next page starts at the last update of the page before. An
 * issue updated again moves to the end of the list, and the next page starts by time, so it moves
 * no issue past the reads. A tie is a whole page with one update time. The next page of a tie is
 * the next page of that time by place, and a comment on an issue of the tie between two pages moves
 * that page one issue on, past an issue. So a pass that read any issue of a tie ends at the tie's
 * time, at the tie's end or when its requests run out, and the next poll lists the tie again from
 * its first page. A pass that reads no issue of the tie goes past it. A quiet poll, one whose event
 * lists took a page each, that runs out of requests in a tie and read no issue of it throws: the
 * tie holds more issues than one poll can list. A busier poll stops at the tie, so its events come,
 * and the next quiet poll throws.
 */
async function labelPass(api: Api, cursor: Cursor, first: IssuePage, context: Context, quiet: boolean): Promise<Pass> {
  const known = new Map(cursor.read.map(([iid, updated, due]) => [iid, { updated, due }]));
  const pass: Pass = { deliveries: [], read: new Map(), seen: new Map(cursor.seen), resume: null, now: 0 };
  let listed = first;
  let at = cursor.issues;
  let page = 1;
  // The update time the pass pages by position, with the issues of it read before and read now.
  let tie: { time: string; before: number; now: number } | null = null;
  const stop = (resume: string): Pass => {
    if (quiet && tie && tie.now === 0 && Date.parse(resume) === Date.parse(tie.time)) {
      throw new Error(
        `GitLab project ${api.settings.project} has more issues updated at ${tie.time} than one poll can list in ` +
          `${POLL_REQUESTS} requests, so its label events stop at the ${tie.before} issues of that time the polls read. ` +
          "Editing some of the others lets the polls go on.",
      );
    }
    return { ...pass, resume: tie && tie.now > 0 ? tie.time : resume };
  };
  for (;;) {
    pass.now = Math.max(pass.now, listed.date, ...listed.issues.map((issue) => Date.parse(issue.updated_at)));
    for (const issue of listed.issues) {
      const was = known.get(issue.iid);
      const same = was !== undefined && Date.parse(was.updated) === Date.parse(issue.updated_at);
      const inTie = tie !== null && Date.parse(issue.updated_at) === Date.parse(tie.time);
      if (pass.read.has(issue.iid)) continue;
      if (same && !was.due) {
        if (inTie && tie) tie.before += 1;
        continue;
      }
      const events = await labelEvents(api, issue.iid);
      if (!events) return stop(issue.updated_at);
      for (const event of events) {
        if (Date.parse(event.created_at) <= Date.parse(cursor.labels) || pass.seen.has(event.id)) continue;
        pass.seen.set(event.id, event.created_at);
        const delivery = labelDelivery(event, issue, context);
        if (delivery) pass.deliveries.push(delivery);
      }
      pass.read.set(issue.iid, { updated: issue.updated_at, again: same });
      if (inTie && tie) tie.now += 1;
    }
    const last = listed.issues.at(-1)?.updated_at;
    const tieEnds = !listed.more || (last !== undefined && Date.parse(last) > Date.parse(at));
    if (tie && tieEnds) {
      if (tie.now > 0) return { ...pass, resume: tie.time };
      tie = null;
    }
    if (!listed.more) return pass;
    if (tieEnds && last !== undefined) {
      at = last;
      page = 1;
    } else {
      page += 1;
      if (!tie) tie = { time: at, ...countTie(listed.issues, at, pass) };
    }
    if (api.used >= POLL_REQUESTS) return stop(at);
    listed = await issuesSince(api, at, page);
  }
}

/**
 * The issues of a page at the tie's time that the polls before read, and that this pass read. Each
 * issue of the page is one or the other, since the pass read every issue it did not skip.
 */
function countTie(issues: GitLabIssue[], time: string, pass: Pass): { before: number; now: number } {
  const at = issues.filter((issue) => Date.parse(issue.updated_at) === Date.parse(time));
  const now = at.filter((issue) => pass.read.has(issue.iid)).length;
  const before = at.length - now;
  return { before, now };
}

/**
 * Where the next issue list starts, the issues it may skip, the next labels time and the label
 * events to keep, after a pass. An issue read once, updated less than LOOKBACK before the newest
 * time GitLab showed, is due a second read. The list starts at where the pass stopped or LOOKBACK
 * before that newest time, whichever is first, so at or before each issue due a second read, and
 * never before the cursor's. After a pass that reached the end of the list, the label events up to
 * LOOKBACK before that start are old. Seen keeps the label events given after the labels time.
 */
function issuesAfter(cursor: Cursor, pass: Pass): Pick<Cursor, "issues" | "read" | "labels" | "seen"> {
  const read = new Map(cursor.read.map(([iid, updated, due]) => [iid, { updated, due }]));
  for (const [iid, { updated, again }] of pass.read) read.set(iid, { updated, due: !again && Date.parse(updated) > pass.now - LOOKBACK });
  const start = Math.min(pass.resume === null ? Infinity : Date.parse(pass.resume), pass.now - LOOKBACK);
  const issues = later(cursor.issues, new Date(start).toISOString());
  const labels = pass.resume === null ? later(cursor.labels, before(issues, LOOKBACK)) : cursor.labels;
  const seen = [...pass.seen].filter(([, at]) => Date.parse(at) > Date.parse(labels)).sort(([a], [b]) => a - b);
  return {
    issues,
    read: [...read]
      .filter(([, entry]) => Date.parse(entry.updated) >= Date.parse(issues))
      .map(([iid, entry]): [number, string, boolean] => [iid, entry.updated, entry.due])
      .sort(([a], [b]) => a - b),
    labels,
    seen,
  };
}

/**
 * A poll. With no cursor it is the baseline. From a cursor, it gives the issue events and the
 * comments after their marks, each list read on its own mark, and the label events after the
 * cursor's time, and not seen, on the issues updated since, oldest first, POLL_REQUESTS at most.
 */
async function poll({ settings, cursor: text, secrets }: PollCall): Promise<PollAnswer> {
  const api: Api = { settings: readSettings(settings, true), token: secrets.GITLAB_TOKEN ?? "", used: 0 };
  if (text === null) return baseline(api);
  const cursor = readCursor(text);
  const context: Context = { project: api.settings.project, self: api.settings.user };
  const lists = [
    { events: await eventsAfter(api, "issue", cursor.issue), mark: cursor.issue },
    { events: await eventsAfter(api, "note", cursor.note), mark: cursor.note },
  ];
  const first = await issuesSince(api, cursor.issues, 1);
  const issues = new Map(first.issues.map((issue) => [issue.iid, issue]));
  const given = await eventsToGive(api, lists, issues, context);
  const pass = await labelPass(api, cursor, first, context, api.used <= QUIET);
  const deliveries = [...pass.deliveries];
  for (const event of given.events) {
    const iid = iidOf(event);
    const delivery = eventDelivery(event, context, typeof iid === "number" ? issues.get(iid) : undefined);
    if (delivery) deliveries.push(delivery);
  }
  deliveries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const [issue, note] = given.marks as [Mark, Mark];
  return { deliveries, cursor: JSON.stringify({ issue, note, ...issuesAfter(cursor, pass) } satisfies Cursor) };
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
  // The version of the package.json one folder up. src/ and dist/ both sit one folder below it.
  version: (createRequire(import.meta.url)("../package.json") as { version: string }).version,
  secrets: { poll: ["GITLAB_TOKEN"], receive: ["GITLAB_WEBHOOK_SECRET"], report: ["GITLAB_TOKEN"] },
  poll,
  receive,
  report,
};
