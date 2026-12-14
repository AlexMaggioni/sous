// Linear's records as the connector reads them, and how each turns into deliveries. This file does
// no I/O: connector.ts asks Linear and checks the webhook's proof, and hands the records here.

import type { Delivery } from "@sous-run/connector";

/** A Linear user: a person, or an application account when `app` is true. */
export interface LinearUser {
  id: string;
  name: string;
  app?: boolean;
}

/** The bot Linear credits with a change: an integration, an OAuth app, a workflow or an AI. */
export interface LinearBot {
  name: string | null;
  type: string;
}

export interface LinearState {
  name: string;
  type: string;
}

export interface LinearLabel {
  id: string;
  name: string;
}

/** One entry of an issue's history, as `Issue.history` gives it. */
export interface HistoryEntry {
  id: string;
  createdAt: string;
  actor: LinearUser | null;
  botActor: LinearBot | null;
  addedLabelIds: string[] | null;
  removedLabelIds: string[] | null;
  fromState: LinearState | null;
  toState: LinearState | null;
  /** The assignee before the change. Null when there was none, or when Linear no longer shows that user. */
  fromAssignee?: { id: string; name: string } | null;
  /** The id of the assignee before the change, which Linear gives when fromAssignee is no longer shown. */
  fromAssigneeId?: string | null;
  toAssignee: { id: string; name: string } | null;
  fromTitle: string | null;
  toTitle: string | null;
  updatedDescription: boolean | null;
}

/** An issue with its labels and the newest entries of its history, as the poll query reads it. */
export interface LinearIssue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
  state: LinearState | null;
  labels: { nodes: LinearLabel[] };
  creator: LinearUser | null;
  botActor: LinearBot | null;
  history: { nodes: HistoryEntry[]; pageInfo?: { hasNextPage?: boolean; endCursor: string | null } };
}

/** A comment with the issue it is on, as the poll query reads it. */
export interface LinearComment {
  id: string;
  body: string;
  url: string;
  createdAt: string;
  user: LinearUser | null;
  botActor: LinearBot | null;
  issue: Pick<LinearIssue, "id" | "identifier" | "title" | "url" | "state" | "labels"> | null;
}

/** The webhook settings the mapping reads: the team to keep, and the id of sous's own Linear user. */
export interface WebhookSettings {
  team?: string;
  user?: string;
}

/**
 * The last line of every comment the report writes. Linear keeps a comment as its own rich text,
 * and raw HTML is not in the Markdown it documents, so an HTML comment such as `<!-- sous -->`
 * is not sure to stay hidden or to stay at all. A comment has no hidden field either.
 */
export const MARK = "Reported by sous.";

/** A comment body whose last line is the report's mark, after a blank line or alone. */
const MARKED = /(?:^|\n\n)Reported by sous\.\s*$/;

/** The state types Linear gives a finished issue. */
const CLOSED_TYPES = new Set(["completed", "canceled", "duplicate"]);

/** A history entry this close to the issue's creation is part of it, such as its first state. */
const CREATION_MS = 1000;

/** The issue fields whose change a webhook reports as `updated`. Sort orders and the like give nothing. */
const UPDATED_FIELDS = ["title", "description", "priority", "estimate", "dueDate", "projectId", "projectMilestoneId", "cycleId", "parentId", "teamId"];

/** The address of an issue or of a comment on it: https://linear.app/<org>/issue/ENG-12/<slug>#comment-... */
const ISSUE_IN_URL = /\/issue\/([A-Za-z0-9]+-\d+)(?:[/#?]|$)/;

/**
 * The deliveries of an issue read by a poll. The rules:
 *
 * - Only events after `after` and at or before `upper` (times in milliseconds) count.
 * - `entries` is the issue's history, newest first. An entry made within CREATION_MS of the issue's
 *   creation is part of the creation, which gives `opened` alone, as a webhook does.
 * - The issue's creation is `opened`, with the id `<issue id>:opened`, the creator as its actor and
 *   the issue without its history as raw.
 * - Each history entry gives `labeled` or `unlabeled` per label id, with the label's name from
 *   `names` (its id when Linear no longer has it) in fields.label and the id
 *   `<entry id>:<kind>:<label id>`; `assigned` when it names a new
 *   assignee, with the assignee's name; `unassigned` when it names the assignee before
 *   (`fromAssignee`, or `fromAssigneeId` when Linear no longer shows that user), with that
 *   assignee's name, or its id when Linear gives no name, so a change from one person to another
 *   gives both, as GitHub and GitLab do; `closed` when the issue moves to a completed or canceled
 *   state; `reopened` when it moves out of one; `updated` for any other move of state, and for an
 *   entry that gives no other kind. The id is `<entry id>:<kind>`, and raw is the entry.
 * - Each delivery has the issue's title, description, address, labels and current state.
 * - `self` is the id of sous's own Linear user, settings.user: that user's events are a bot's.
 *   The API key's own user is a person unless settings.user names it.
 */
export function issueDeliveries(issue: LinearIssue, entries: HistoryEntry[], after: number, upper: number, self: string | undefined, names: Map<string, string>): Delivery[] {
  const { history, ...rest } = issue;
  const base = issueBase(issue);
  const created = Date.parse(issue.createdAt);
  const inWindow = (time: number) => time > after && time <= upper;
  const deliveries: Delivery[] = [];
  if (inWindow(created)) {
    deliveries.push(delivery({ ...base, id: `${issue.id}:opened`, kind: "opened", at: issue.createdAt, actor: actorOf(issue.botActor, issue.creator, self), raw: rest }));
  }
  for (const entry of entries) {
    const time = Date.parse(entry.createdAt);
    if (!inWindow(time) || time - created < CREATION_MS) continue;
    const common = { ...base, at: entry.createdAt, actor: actorOf(entry.botActor, entry.actor, self), raw: entry };
    for (const [kind, id, fields] of entryKinds(entry, names)) {
      deliveries.push(delivery({ ...common, id: `${entry.id}:${id}`, kind, fields: { ...fields, ...common.fields } }));
    }
  }
  return deliveries;
}

/** The kinds one history entry gives, each with its id's end and its own fields. */
function entryKinds(entry: HistoryEntry, names: Map<string, string>): [Delivery["kind"], string, Record<string, string>][] {
  const kinds: [Delivery["kind"], string, Record<string, string>][] = [];
  for (const id of entry.addedLabelIds ?? []) kinds.push(["labeled", `labeled:${id}`, { label: names.get(id) ?? id }]);
  for (const id of entry.removedLabelIds ?? []) kinds.push(["unlabeled", `unlabeled:${id}`, { label: names.get(id) ?? id }]);
  if (entry.toAssignee) kinds.push(["assigned", "assigned", { assignee: entry.toAssignee.name }]);
  const former = entry.fromAssignee?.name ?? entry.fromAssigneeId;
  if (former) kinds.push(["unassigned", "unassigned", { assignee: former }]);
  if (entry.toState) {
    const kind = stateKind(entry.fromState?.type ?? null, entry.toState.type);
    kinds.push([kind, kind, {}]);
  }
  if (kinds.length === 0) kinds.push(["updated", "updated", {}]);
  return kinds;
}

/** A move from one state type to another: closed into a finished state, reopened out of one. */
function stateKind(from: string | null, to: string): "closed" | "reopened" | "updated" {
  if (CLOSED_TYPES.has(to)) return "closed";
  if (from !== null && CLOSED_TYPES.has(from)) return "reopened";
  return "updated";
}

/**
 * The delivery of a comment read by a poll: `commented`, with the id `<comment id>:commented`, the
 * comment's text as its body and fields.comment, its address as the link, and its issue's title,
 * labels and state. A comment with no issue gives none. A comment that ends with the report's mark
 * is a bot's.
 */
export function commentDelivery(comment: LinearComment, self: string | undefined): Delivery | null {
  const issue = comment.issue;
  if (!issue) return null;
  const base = issueBase({ ...issue, description: null });
  return delivery({
    ...base,
    id: `${comment.id}:commented`,
    kind: "commented",
    body: comment.body,
    link: comment.url,
    at: comment.createdAt,
    actor: markedActor(actorOf(comment.botActor, comment.user, self), comment.body),
    fields: { comment: comment.body, ...base.fields },
    raw: comment,
  });
}

/** The parts every delivery of an issue shares. */
function issueBase(issue: Pick<LinearIssue, "identifier" | "title" | "description" | "url" | "state" | "labels">): Omit<Delivery, "id" | "kind" | "at" | "raw"> & { fields: Record<string, string> } {
  return {
    source: "linear",
    item: `linear:${issue.identifier}`,
    title: issue.title,
    ...(typeof issue.description === "string" ? { body: issue.description } : {}),
    link: issue.url,
    labels: issue.labels.nodes.map((label) => label.name),
    fields: issue.state ? { state: issue.state.name } : {},
  };
}

/** Who made a change: the bot Linear credits, or else the user. A bot, an app user or sous's own user is a bot. */
function actorOf(bot: LinearBot | null, user: LinearUser | null, self: string | undefined): Delivery["actor"] {
  if (bot) return { name: bot.name ?? bot.type, bot: true };
  if (user) return { name: user.name, bot: user.app === true || (self !== undefined && user.id === self) };
  return undefined;
}

/** The actor of a comment: a bot's when the comment ends with the report's mark. */
function markedActor(actor: Delivery["actor"], body: string): Delivery["actor"] {
  if (!MARKED.test(body)) return actor;
  return { name: actor?.name ?? "sous", bot: true };
}

/**
 * The deliveries of a webhook payload, Linear's EntityWebhookPayload. The rules:
 *
 * - An Issue `create` is `opened`, with the id `<issue id>:opened`, as a poll gives it.
 * - An Issue `update` reads `updatedFrom`, the old values of what changed: a change of `labelIds`
 *   gives `labeled` or `unlabeled` per label (a removed label's name is not in the payload, so its
 *   fields.label is its id); a change of `stateId` gives `closed` (into a state of a type in
 *   CLOSED_TYPES), `reopened` (out of an issue that had `completedAt` or `canceledAt`, which a
 *   duplicate has too) or `updated`; a change of `assigneeId` to someone gives `assigned`, and a
 *   change from someone gives `unassigned`, with the former assignee's id as fields.assignee, since
 *   updatedFrom names that user by id alone (a change from one person to another gives both); a
 *   change of a field in UPDATED_FIELDS gives `updated`, once. The id is
 *   `<issue id>:<kind>[:<label, state or assignee id>]:<updatedAt>`.
 * - A Comment `create` is `commented`, with the id `<comment id>:commented`, as a poll gives it.
 *   Its item comes from the comment's issue, or else from the payload's address.
 * - The time is the payload's `createdAt`, and raw is the whole payload.
 * - The actor is the payload's: a bot unless its type is `user`, and a bot when it is
 *   settings.user, when the created record names a bot, or when a comment ends with the report's
 *   mark. The API key's own user is a person unless settings.user names it.
 * - With settings.team, an event on another team's issue gives none. Any other event gives none.
 */
export function webhookDeliveries(payload: Record<string, unknown>, settings: WebhookSettings): Delivery[] {
  const data = isObject(payload.data) ? payload.data : null;
  if (!data) return [];
  const created = payload.action === "create";
  const deliveries =
    payload.type === "Issue" && created ? [webhookOpened(payload, data)]
    : payload.type === "Issue" && payload.action === "update" ? webhookUpdates(payload, data)
    : payload.type === "Comment" && created ? webhookComment(payload, data)
    : [];
  const team = settings.team?.toUpperCase();
  const actor = webhookActor(payload.actor, created && typeof data.botActor === "string" && data.botActor !== "", settings.user);
  return deliveries
    .filter((one) => team === undefined || one.item?.slice("linear:".length).split("-")[0]!.toUpperCase() === team)
    .map((one) => delivery({ ...one, actor: one.kind === "commented" ? markedActor(actor, one.body ?? "") : actor }));
}

function webhookOpened(payload: Record<string, unknown>, data: Record<string, unknown>): Delivery {
  return delivery({ ...webhookIssueBase(payload, data), id: `${text(data.id)}:opened`, kind: "opened" });
}

function webhookUpdates(payload: Record<string, unknown>, data: Record<string, unknown>): Delivery[] {
  const from = isObject(payload.updatedFrom) ? payload.updatedFrom : null;
  if (!from) return [];
  const base = webhookIssueBase(payload, data);
  const stamp = text(data.updatedAt);
  const one = (kind: Delivery["kind"], key: string | null, fields: Record<string, string>): Delivery =>
    delivery({ ...base, id: `${text(data.id)}:${kind}${key === null ? "" : `:${key}`}:${stamp}`, kind, fields: { ...fields, ...base.fields } });
  const deliveries: Delivery[] = [];
  if (Array.isArray(from.labelIds)) {
    const before = new Set(from.labelIds.map(String));
    const now = Array.isArray(data.labelIds) ? data.labelIds.map(String) : [];
    const names = new Map((Array.isArray(data.labels) ? data.labels : []).filter(isObject).map((label) => [text(label.id), text(label.name)]));
    for (const id of now) if (!before.has(id)) deliveries.push(one("labeled", id, { label: names.get(id) ?? id }));
    for (const id of before) if (!now.includes(id)) deliveries.push(one("unlabeled", id, { label: id }));
  }
  let updated = false;
  if ("stateId" in from) {
    const to = isObject(data.state) ? text(data.state.type) : "";
    const wasClosed = (from.completedAt ?? null) !== null || (from.canceledAt ?? null) !== null;
    const kind = stateKind(wasClosed ? "completed" : null, to);
    if (kind === "updated") updated = true;
    else deliveries.push(one(kind, text(data.stateId), {}));
  }
  if ("assigneeId" in from) {
    const assignee = isObject(data.assignee) ? data.assignee : null;
    const former = text(from.assigneeId);
    if (assignee) deliveries.push(one("assigned", text(data.assigneeId ?? assignee.id), { assignee: text(assignee.name) }));
    if (former) deliveries.push(one("unassigned", former, { assignee: former }));
    if (!assignee && !former) updated = true;
  }
  if (updated || UPDATED_FIELDS.some((field) => field in from)) deliveries.push(one("updated", null, {}));
  return deliveries;
}

function webhookComment(payload: Record<string, unknown>, data: Record<string, unknown>): Delivery[] {
  const issue = isObject(data.issue) ? data.issue : null;
  const link = typeof payload.url === "string" ? payload.url : undefined;
  const identifier = typeof issue?.identifier === "string" ? issue.identifier : link?.match(ISSUE_IN_URL)?.[1];
  if (!identifier) return [];
  const body = text(data.body);
  return [delivery({
    id: `${text(data.id)}:commented`,
    source: "linear",
    kind: "commented",
    item: `linear:${identifier}`,
    ...(typeof issue?.title === "string" ? { title: issue.title } : {}),
    body,
    ...(link ? { link } : {}),
    at: text(payload.createdAt),
    fields: { comment: body },
    raw: payload,
  })];
}

/** The parts every delivery of an issue webhook shares. */
function webhookIssueBase(payload: Record<string, unknown>, data: Record<string, unknown>): Omit<Delivery, "id" | "kind"> & { fields: Record<string, string> } {
  const link = typeof data.url === "string" ? data.url : typeof payload.url === "string" ? payload.url : undefined;
  return {
    source: "linear",
    item: `linear:${text(data.identifier)}`,
    title: text(data.title),
    ...(typeof data.description === "string" ? { body: data.description } : {}),
    ...(link ? { link } : {}),
    at: text(payload.createdAt),
    labels: (Array.isArray(data.labels) ? data.labels : []).filter(isObject).map((label) => text(label.name)),
    fields: isObject(data.state) && typeof data.state.name === "string" ? { state: data.state.name } : {},
    raw: payload,
  };
}

/** The payload's actor: a user, an OAuth app, an integration, or none. */
function webhookActor(actor: unknown, createdByBot: boolean, self: string | undefined): Delivery["actor"] {
  if (!isObject(actor)) return undefined;
  const name = [actor.name, actor.service, actor.type].find((value) => typeof value === "string" && value !== "") as string | undefined;
  return { name: name ?? "unknown", bot: actor.type !== "user" || createdByBot || (self !== undefined && actor.id === self) };
}

/** The delivery without its absent parts, so its JSON and its object agree. */
function delivery(value: Delivery): Delivery {
  const out: Record<string, unknown> = {};
  for (const [key, part] of Object.entries(value)) if (part !== undefined) out[key] = part;
  return out as unknown as Delivery;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
}
