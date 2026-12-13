// The mapping of GitLab's payloads to deliveries (docs/features/triggers/DESIGN.md 4.1 and 6.5).
// It is pure: it reads no file, network or environment. connector.ts fetches the payloads.

import type { Delivery } from "@sous-run/connector";

/** A user as GitLab's events, label events, notes and webhooks give it. */
export interface GitLabUser {
  id?: number;
  name?: string;
  username: string;
}

/** A note, as the events API nests it in a "commented on" event. */
export interface GitLabNote {
  id: number;
  body: string;
  author?: GitLabUser;
  created_at: string;
  system: boolean;
  noteable_type: string;
  noteable_iid?: number;
}

/** One event of GET /projects/:id/events. */
export interface GitLabEvent {
  id: number;
  action_name: string;
  target_iid?: number | null;
  target_type?: string | null;
  target_title?: string | null;
  created_at: string;
  author: GitLabUser;
  author_username?: string;
  note?: GitLabNote;
}

/** One issue of GET /projects/:id/issues. */
export interface GitLabIssue {
  id: number;
  iid: number;
  title: string;
  description?: string | null;
  state: string;
  labels: string[];
  updated_at: string;
  web_url: string;
}

/** One event of GET /projects/:id/issues/:iid/resource_label_events. */
export interface GitLabLabelEvent {
  id: number;
  user: GitLabUser;
  created_at: string;
  resource_type: string;
  label: { id: number; name: string } | null;
  action: string;
}

/** What a mapping needs besides the payload. */
export interface Context {
  /** The project as the item names it, such as "acme/app" or "42". */
  project: string;
  /** The username the user setting names as sous's own account, when it names one. */
  self?: string;
}

/**
 * The names GitLab gives the bot user of a project or group access token: `project_<id>_bot_<random>`
 * and `group_<id>_bot_<random>`, and on older GitLab `project_<id>_bot` and `project_<id>_bot<n>`.
 */
const BOT_NAME = /^(project|group)_\d+_bot(\d*|_\w+)$/;

/**
 * Whether a username is a bot's: the account the user setting names as sous's own, or a bot user
 * GitLab makes for a project or group access token (BOT_NAME). The token's own user is no bot, as it is often the person's own.
 */
export function isBot(username: string, self?: string): boolean {
  return (self !== undefined && self !== "" && username === self) || BOT_NAME.test(username);
}

/**
 * The mark that sous's report puts on the last line of its note. GitLab's Markdown hides an HTML
 * comment, so the person reading the issue does not see it.
 */
export const MARK = "<!-- sous -->";

/** Whether a note's text is sous's own report: its last line, spaces aside, is the mark. */
function marked(body: string | undefined): boolean {
  return body !== undefined && body.trimEnd().endsWith(MARK);
}

/**
 * A GitLab time as an ISO time with its zone. GitLab's API gives ISO times, such as
 * 2026-12-11T10:00:00.000Z, and some webhooks give 2026-12-11 10:00:00 UTC or
 * 2026-12-11 10:00:00 +0100, which this turns into 2026-12-11T10:00:00Z and
 * 2026-12-11T10:00:00+01:00. Other text comes back as it is.
 */
export function isoTime(text: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?) ?(UTC|Z|[+-]\d{2}:?\d{2})$/.exec(text);
  if (!match) return text;
  const [, day, clock, zone] = match;
  if (zone === "UTC" || zone === "Z") return `${day}T${clock}Z`;
  const offset = zone!.includes(":") ? zone : `${zone!.slice(0, 3)}:${zone!.slice(3)}`;
  return `${day}T${clock}${offset}`;
}

/**
 * The fields of a delivery that every kind shares: source, item and actor. The actor is a bot's
 * when isBot says so, or when the note's text, if it is a note, carries the mark.
 */
function common(iid: number, user: GitLabUser | undefined, context: Context, note?: string) {
  const name = user?.username ?? "";
  return {
    source: "gitlab",
    item: `gitlab:${context.project}#${iid}`,
    ...(name ? { actor: { name, bot: isBot(name, context.self) || marked(note) } } : {}),
  };
}

/** The issue's title, link and labels, as a delivery gives them, in that order. */
function described(issue: GitLabIssue | undefined, title: string | null | undefined) {
  const name = issue?.title ?? title ?? undefined;
  return {
    ...(name ? { title: name } : {}),
    ...(issue?.web_url ? { link: issue.web_url } : {}),
  };
}

const ISSUE_KINDS: Record<string, "opened" | "closed" | "reopened"> = {
  opened: "opened",
  created: "opened",
  closed: "closed",
  reopened: "reopened",
};

/** The state a kind leaves the issue in, in GitLab's words. */
const STATE_OF = { opened: "opened", closed: "closed", reopened: "opened" } as const;

/**
 * The delivery of one event of the events API, or null for an event it does not map. An issue
 * event whose action_name is opened (or created), closed or reopened gives that kind, with the id
 * `event-<id>`. An issue event of another action_name keeps that word as its kind, with the issue's
 * state when the issue is given. A "commented on" event of a note that is not a system note, on an issue, gives
 * `commented` with the id `note-<note id>`, which a Note Hook of the same note gives too. The issue,
 * when given, adds the title, the link, the labels and the state; the state of opened, closed and
 * reopened comes from the kind. raw is the event.
 */
export function eventDelivery(event: GitLabEvent, context: Context, issue?: GitLabIssue): Delivery | null {
  const note = event.note;
  if (event.target_type === "Note" || note) {
    if (!note || note.system || note.noteable_type !== "Issue" || typeof note.noteable_iid !== "number") return null;
    const { link, ...rest } = described(issue, undefined);
    return {
      id: `note-${note.id}`,
      kind: "commented",
      ...common(note.noteable_iid, note.author ?? event.author, context, note.body),
      ...rest,
      body: note.body,
      ...(link ? { link: `${link}#note_${note.id}` } : {}),
      at: isoTime(note.created_at ?? event.created_at),
      ...(issue ? { labels: issue.labels } : {}),
      fields: { ...(issue ? { state: issue.state } : {}), comment: note.body },
      raw: event,
    };
  }
  if (event.target_type !== "Issue" || !event.action_name || typeof event.target_iid !== "number") return null;
  const known = ISSUE_KINDS[event.action_name];
  const kind = known ?? event.action_name;
  const { title, link } = described(issue, event.target_title);
  return {
    id: `event-${event.id}`,
    kind,
    ...common(event.target_iid, event.author, context),
    ...(title ? { title } : {}),
    ...(known === "opened" && issue?.description ? { body: issue.description } : {}),
    ...(link ? { link } : {}),
    at: isoTime(event.created_at),
    ...(issue ? { labels: issue.labels } : {}),
    fields: { state: known ? STATE_OF[known] : (issue?.state ?? null) },
    raw: event,
  };
}

/**
 * The delivery of one label event on an issue: `labeled` for add and `unlabeled` for remove, with
 * the id `label-<id>`, the label's name in fields.label, and the issue's title, link, labels and
 * state. A label event of another action or resource gives null. raw is the label event.
 */
export function labelDelivery(event: GitLabLabelEvent, issue: GitLabIssue, context: Context): Delivery | null {
  const kind = event.action === "add" ? "labeled" : event.action === "remove" ? "unlabeled" : null;
  if (!kind || event.resource_type !== "Issue") return null;
  return {
    id: `label-${event.id}`,
    kind,
    ...common(issue.iid, event.user, context),
    ...described(issue, undefined),
    at: isoTime(event.created_at),
    labels: issue.labels,
    fields: { state: issue.state, label: event.label?.name ?? null },
    raw: event,
  };
}

/** An object's value at a key, when the object is one. */
function at(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The keys of an Issue Hook's changes that are GitLab's bookkeeping, or have their own kinds. */
const NOT_UPDATES = new Set(["updated_at", "updated_by_id", "last_edited_at", "last_edited_by_id", "labels", "assignees"]);

/** The webhook's issue fields, from object_attributes and the hook's user. */
interface HookIssue {
  id: number;
  iid: number;
  title?: string;
  description?: string;
  state?: string;
  url?: string;
  labels: string[];
}

/** The path of a hook's project, such as acme/app, and its numeric id, as far as the hook gives them. */
function hookProject(payload: unknown): { path?: string; id?: number } {
  const project = at(payload, "project");
  const id = at(project, "id") ?? at(payload, "project_id");
  return { path: text(at(project, "path_with_namespace")), ...(typeof id === "number" ? { id } : {}) };
}

/**
 * The project a hook's items name. With no project setting it is the hook's own path, or its id.
 * With one, it is the setting, when the hook's path matches it (letter case aside) or its id
 * equals it. A hook of another project gives a sentence that names both, so a report never goes
 * to an issue of a project the trigger does not watch.
 */
export function projectOf(payload: unknown, setting: string): { project: string } | { why: string } {
  const own = hookProject(payload);
  const name = own.path ?? (own.id === undefined ? "" : String(own.id));
  if (!setting) return { project: name };
  if (/^\d+$/.test(setting) ? own.id === Number(setting) : own.path?.toLowerCase() === setting.toLowerCase()) return { project: setting };
  return { why: `The webhook is of the project ${name || "it does not name"}, and the trigger watches ${setting}.` };
}

/**
 * The common part of a hook's delivery: the item, actor and title. The item names the context's
 * project, or with none the hook's own. The actor is a bot's when isBot says so, or when the
 * note's text, if it is a note, carries the mark.
 */
function hookCommon(payload: unknown, issue: HookIssue, context: Context, note?: string) {
  const own = hookProject(payload);
  const project = context.project || own.path || String(own.id ?? "");
  const user = at(payload, "user");
  const name = text(at(user, "username")) ?? "";
  return {
    source: "gitlab",
    item: `gitlab:${project}#${issue.iid}`,
    ...(name ? { actor: { name, bot: isBot(name, context.self) || marked(note) } } : {}),
    ...(issue.title ? { title: issue.title } : {}),
  };
}

/** The label titles of a webhook's list of labels. */
const titles = (labels: unknown): string[] => list(labels).flatMap((label) => text(at(label, "title")) ?? []);

/** The deliveries of an Issue Hook. */
function issueHook(payload: unknown, context: Context): Delivery[] {
  const attributes = at(payload, "object_attributes");
  const id = at(attributes, "id");
  const iid = at(attributes, "iid");
  if (typeof id !== "number" || typeof iid !== "number") return [];
  const issue: HookIssue = {
    id,
    iid,
    title: text(at(attributes, "title")),
    description: text(at(attributes, "description")) || undefined,
    state: text(at(attributes, "state")),
    url: text(at(attributes, "url")),
    labels: titles(at(attributes, "labels") ?? at(payload, "labels")),
  };
  const when = isoTime(text(at(attributes, "updated_at")) ?? text(at(attributes, "created_at")) ?? "");
  const make = (kind: string, suffix: string, fields: Record<string, string | null>, body?: string): Delivery => ({
    id: `issue-${id}-${when}-${kind}${suffix}`,
    kind,
    ...hookCommon(payload, issue, context),
    ...(body ? { body } : {}),
    ...(issue.url ? { link: issue.url } : {}),
    at: when,
    labels: issue.labels,
    fields: { ...(issue.state ? { state: issue.state } : {}), ...fields },
    raw: payload,
  });
  const action = text(at(attributes, "action"));
  if (action === "open") return [make("opened", "", {}, issue.description)];
  if (action === "close") return [make("closed", "", {})];
  if (action === "reopen") return [make("reopened", "", {})];
  if (action && action !== "update") return [make(action, "", {})];
  if (action !== "update") return [];
  const changes = at(payload, "changes");
  const deliveries: Delivery[] = [];
  const labels = at(changes, "labels");
  if (labels) {
    const before = list(at(labels, "previous"));
    const after = list(at(labels, "current"));
    const ids = (from: unknown[]) => new Set(from.map((label) => at(label, "id")));
    const had = ids(before);
    const has = ids(after);
    for (const label of after) if (!had.has(at(label, "id"))) deliveries.push(make("labeled", `-${String(at(label, "id"))}`, { label: text(at(label, "title")) ?? null }));
    for (const label of before) if (!has.has(at(label, "id"))) deliveries.push(make("unlabeled", `-${String(at(label, "id"))}`, { label: text(at(label, "title")) ?? null }));
  }
  const assignees = at(changes, "assignees");
  if (assignees) {
    const had = new Set(list(at(assignees, "previous")).map((user) => at(user, "username")));
    const has = new Set(list(at(assignees, "current")).map((user) => at(user, "username")));
    for (const user of list(at(assignees, "current"))) {
      const name = text(at(user, "username"));
      if (name && !had.has(name)) deliveries.push(make("assigned", `-${name}`, { assignee: name }));
    }
    for (const user of list(at(assignees, "previous"))) {
      const name = text(at(user, "username"));
      if (name && !has.has(name)) deliveries.push(make("unassigned", `-${name}`, { assignee: name }));
    }
  }
  const keys = changes !== null && typeof changes === "object" ? Object.keys(changes) : [];
  if (keys.some((key) => !NOT_UPDATES.has(key))) deliveries.push(make("updated", "", {}));
  return deliveries;
}

/** The deliveries of a Note Hook: commented, for a new comment on an issue that is no system note. */
function noteHook(payload: unknown, context: Context): Delivery[] {
  const attributes = at(payload, "object_attributes");
  const id = at(attributes, "id");
  const body = text(at(attributes, "note"));
  const action = text(at(attributes, "action"));
  const hooked = at(payload, "issue");
  const iid = at(hooked, "iid");
  if (typeof id !== "number" || body === undefined || typeof iid !== "number") return [];
  if (at(attributes, "noteable_type") !== "Issue" || at(attributes, "system") === true) return [];
  if (action !== undefined && action !== "create") return [];
  const issue: HookIssue = {
    id: Number(at(hooked, "id")),
    iid,
    title: text(at(hooked, "title")),
    state: text(at(hooked, "state")),
    labels: titles(at(hooked, "labels")),
  };
  const url = text(at(attributes, "url"));
  return [
    {
      id: `note-${id}`,
      kind: "commented",
      ...hookCommon(payload, issue, context, body),
      body,
      ...(url ? { link: url } : {}),
      at: isoTime(text(at(attributes, "created_at")) ?? ""),
      labels: issue.labels,
      fields: { ...(issue.state ? { state: issue.state } : {}), comment: body },
      raw: payload,
    },
  ];
}

/**
 * The deliveries of one webhook body. An Issue Hook (object_kind issue) gives opened, closed or
 * reopened for the actions open, close and reopen. An update gives labeled and unlabeled for each
 * label its changes add or remove, assigned and unassigned for each assignee they add or remove,
 * and updated when they change
 * anything else than labels, assignees and GitLab's bookkeeping (updated_at, updated_by_id,
 * last_edited_at, last_edited_by_id). Their ids are `issue-<id>-<at>-<kind>`, with the label's id
 * or the assignee's username after a dash. Another action keeps GitLab's word as its kind. A Note Hook (object_kind note) of a new comment on an
 * issue, not a system note, gives commented with the id `note-<id>`. Every other body gives none.
 */
export function hookDeliveries(payload: unknown, context: Context): Delivery[] {
  const kind = at(payload, "object_kind");
  if (kind === "issue") return issueHook(payload, context);
  if (kind === "note") return noteHook(payload, context);
  return [];
}
