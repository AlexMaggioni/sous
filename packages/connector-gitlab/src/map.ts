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
  /** The username of the token's own user, when it is known. */
  self?: string;
}

/**
 * Whether a username is a bot's: the token's own user, or a bot user GitLab makes for a project or
 * group access token, named `project_<id>_bot_<random>` or `group_<id>_bot_<random>`.
 */
export function isBot(username: string, self?: string): boolean {
  void username;
  void self;
  throw new Error("Not built yet.");
}

/**
 * A GitLab time as an ISO time with its zone. GitLab's API gives ISO times, such as
 * 2026-12-11T10:00:00.000Z, and some webhooks give 2026-12-11 10:00:00 UTC or
 * 2026-12-11 10:00:00 +0100, which this turns into 2026-12-11T10:00:00Z and
 * 2026-12-11T10:00:00+01:00. Other text comes back as it is.
 */
export function isoTime(text: string): string {
  void text;
  throw new Error("Not built yet.");
}

/**
 * The delivery of one event of the events API, or null for an event it does not map. An issue
 * event whose action_name is opened (or created), closed or reopened gives that kind, with the id
 * `event-<id>`. A "commented on" event of a note that is not a system note, on an issue, gives
 * `commented` with the id `note-<note id>`, which a Note Hook of the same note gives too. The issue,
 * when given, adds the title, the link, the labels and the state; the state of opened, closed and
 * reopened comes from the kind. raw is the event.
 */
export function eventDelivery(event: GitLabEvent, context: Context, issue?: GitLabIssue): Delivery | null {
  void event;
  void context;
  void issue;
  throw new Error("Not built yet.");
}

/**
 * The delivery of one label event on an issue: `labeled` for add and `unlabeled` for remove, with
 * the id `label-<id>`, the label's name in fields.label, and the issue's title, link, labels and
 * state. A label event of another action or resource gives null. raw is the label event.
 */
export function labelDelivery(event: GitLabLabelEvent, issue: GitLabIssue, context: Context): Delivery | null {
  void event;
  void issue;
  void context;
  throw new Error("Not built yet.");
}

/**
 * The deliveries of one webhook body. An Issue Hook (object_kind issue) gives opened, closed or
 * reopened for the actions open, close and reopen. An update gives labeled and unlabeled for each
 * label its changes add or remove, assigned for each assignee they add, and updated when they change
 * anything else than labels, assignees and GitLab's bookkeeping (updated_at, updated_by_id,
 * last_edited_at, last_edited_by_id). Their ids are `issue-<id>-<at>-<kind>`, with the label's id
 * or the assignee's username after a dash. A Note Hook (object_kind note) of a new comment on an
 * issue, not a system note, gives commented with the id `note-<id>`. Every other body gives none.
 */
export function hookDeliveries(payload: unknown, context: Context): Delivery[] {
  void payload;
  void context;
  throw new Error("Not built yet.");
}
