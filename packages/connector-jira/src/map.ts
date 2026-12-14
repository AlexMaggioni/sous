// Jira's payloads as deliveries of design 4.1. The poll and the webhooks share these functions, so
// one event gives one id whichever way it comes: `opened:<issue id>`, `comment:<comment id>`, and
// `history:<changelog id>:<field name>` for a change, and the label after it for a label's change.
// An id that one change gave already gets `:2`, `:3` after it.
// This file is pure.
//
// A delivery is a bot's, by choice 38, when Jira flags its account as an app, when it is a comment
// sous's report wrote, or when its account is the one the account setting names. The token's own
// user is often the person, whose own label must start a run, so it is no bot by itself.

import type { Delivery } from "@sous-run/connector";

/** What mapping needs besides the payload. */
export interface Context {
  /** The site's address, for links, such as https://acme.atlassian.net. */
  site: string;
  /** The account the account setting names as sous's own, or null. */
  self: string | null;
  /** The category key of each status, by the status's id, such as "done". */
  categories: Map<string, string>;
}

/** A user as Jira gives one, in a changelog, a comment or a webhook. */
interface User {
  accountId?: string;
  accountType?: string;
  displayName?: string;
}

/** One changed field of a changelog. The search's items have fieldId too, which is not read. */
interface Item {
  field?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: string | null;
}

/** One change of an issue: the search's changelog history, or a webhook's changelog. */
interface History {
  id: string | number;
  author?: User;
  created?: string;
  items?: Item[];
}

interface Comment {
  id: string;
  author?: User;
  body?: unknown;
  created?: string;
}

interface Issue {
  id: string;
  key: string;
  fields?: {
    summary?: string;
    status?: { id?: string; name?: string; statusCategory?: { key?: string } };
    labels?: string[];
    creator?: User;
    reporter?: User;
    created?: string;
    updated?: string;
    description?: unknown;
    comment?: { comments?: Comment[] };
  };
  changelog?: { histories?: History[] };
}

interface Webhook {
  timestamp?: number;
  webhookEvent?: string;
  user?: User;
  issue?: Issue;
  changelog?: { id: string | number; items?: Item[] };
  comment?: Comment;
}

/** Jira's time, such as 2026-12-11T10:00:00.000+0000, with a colon in its zone. */
export function jiraTime(text: string): string {
  return text.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
}

/**
 * The plain text of an Atlassian document, as a poll gives a description or a comment. Blocks go
 * on lines of their own. A webhook gives wiki markup text instead, which is kept as it is.
 */
export function textOf(doc: unknown): string {
  if (typeof doc === "string") return doc;
  const lines: string[] = [];
  let line = "";
  const end = () => {
    if (line) lines.push(line);
    line = "";
  };
  const walk = (node: unknown) => {
    if (typeof node !== "object" || node === null) return;
    const { type, text, attrs, content } = node as { type?: string; text?: string; attrs?: { text?: string }; content?: unknown[] };
    if (type === "text" && typeof text === "string") line += text;
    else if (type === "hardBreak") end();
    else if ((type === "mention" || type === "emoji") && typeof attrs?.text === "string") line += attrs.text;
    for (const child of Array.isArray(content) ? content : []) walk(child);
    if (["paragraph", "heading", "codeBlock", "blockquote"].includes(type ?? "")) end();
  };
  walk(doc);
  end();
  return lines.join("\n");
}

/**
 * The last line of every comment sous's report writes. Jira's document format has no hidden
 * comment, and neither the search nor a webhook carries a comment's properties, so the mark is a
 * short line the reader sees.
 */
export const REPORT_MARK = "Reported by sous.";

/** Whether a comment's text ends with the report's mark, on a line of its own, after any line ends. */
function reportedBySous(text: string): boolean {
  return text.trim().split("\n").at(-1)?.trim() === REPORT_MARK;
}

/** Who made a change, and whether it is a bot: an app account, or the account the setting names. */
function actorOf(user: User | undefined, context: Context, reported = false): Delivery["actor"] | undefined {
  if (!user) return undefined;
  const bot = reported || user.accountType === "app" || (context.self !== null && user.accountId === context.self);
  return { name: user.displayName ?? user.accountId ?? "", bot };
}

/** What every delivery of an issue shares. */
function base(issue: Issue, context: Context): Pick<Delivery, "source" | "item" | "title" | "link" | "labels"> {
  const fields = issue.fields ?? {};
  return {
    source: "jira",
    item: `jira:${issue.key}`,
    ...(fields.summary === undefined ? {} : { title: fields.summary }),
    link: `${context.site}/browse/${issue.key}`,
    ...(Array.isArray(fields.labels) ? { labels: fields.labels } : {}),
  };
}

/** The issue's state now, as a field, when the payload gives it. */
function state(issue: Issue): Record<string, string> {
  const name = issue.fields?.status?.name;
  return name === undefined ? {} : { state: name };
}

/** The opened delivery of an issue. */
function opened(issue: Issue, actor: User | undefined, raw: unknown, context: Context, sent = ""): Delivery {
  const description = issue.fields?.description;
  const body = description ? textOf(description) : "";
  return {
    id: `opened:${issue.id}`,
    kind: "opened",
    ...base(issue, context),
    ...withActor(actor, context),
    ...(body ? { body } : {}),
    at: jiraTime(issue.fields?.created ?? sent),
    fields: state(issue),
    raw,
  };
}

/** The commented delivery of a comment on an issue. */
function commented(issue: Issue, comment: Comment, raw: unknown, context: Context, sent = ""): Delivery {
  const text = textOf(comment.body);
  return {
    id: `comment:${comment.id}`,
    kind: "commented",
    ...base(issue, context),
    ...withActor(comment.author, context, reportedBySous(text)),
    body: text,
    at: jiraTime(comment.created ?? sent),
    fields: { comment: text, ...state(issue) },
    raw,
  };
}

function withActor(user: User | undefined, context: Context, reported = false): Pick<Delivery, "actor"> {
  const actor = actorOf(user, context, reported);
  return actor ? { actor } : {};
}

/** The words of a labels value, which Jira writes with spaces between them. */
const words = (text: string | null | undefined) => (text ?? "").split(" ").filter(Boolean);

/**
 * The kind of a status change, from the categories of its two statuses: closed into a done status,
 * reopened out of one. A webhook knows at most the new status's category. When the old status's
 * category is unknown, a change that clears the resolution is reopened, and when the new one's is
 * unknown too, a change that sets the resolution is closed. Any other change is updated.
 */
function statusKind(item: Item, items: Item[], context: Context): string {
  const to = context.categories.get(item.to ?? "");
  const from = context.categories.get(item.from ?? "");
  if (to === "done" && from !== "done") return "closed";
  if (to !== "done" && from === "done") return "reopened";
  const resolution = items.find((other) => other.field === "resolution");
  if (to !== "done" && from === undefined && resolution?.from && !resolution.to) return "reopened";
  if (to === undefined && from === undefined && !resolution?.from && resolution?.to) return "closed";
  return "updated";
}

/**
 * The deliveries of one change: one per changed field, one per label added or removed, and two for
 * an assignee changed from one person to another.
 */
function changeDeliveries(issue: Issue, history: History, at: string, raw: unknown, context: Context): Delivery[] {
  const items = history.items ?? [];
  const status = items.find((item) => item.field === "status");
  // A webhook's issue may lack its status. The change's own new status then stands in for it.
  const now = issue.fields?.status?.name === undefined && typeof status?.toString === "string" ? { state: status.toString } : state(issue);
  const shared = { ...base(issue, context), ...withActor(history.author, context), at: jiraTime(at), raw };
  const id = `history:${history.id}`;
  const deliveries: Delivery[] = [];
  // The ids this change gave so far. Jira gives one item per value of a field such as Fix Version,
  // and two custom fields can share a name, so an id given already gets `:2` after it, or `:3` when
  // that one is given too. This assumes Jira lists the items in one order on both paths.
  const given = new Set<string>();
  const unique = (wanted: string): string => {
    let count = 1;
    let next = wanted;
    while (given.has(next)) next = `${wanted}:${++count}`;
    given.add(next);
    return next;
  };
  for (const item of items) {
    // A webhook's item has no fieldId, so the id and fields.field use the field's name on both paths.
    const field = item.field ?? "";
    if (item.field === "labels") {
      const before = words(item.fromString);
      const after = words(item.toString);
      for (const label of before.filter((one) => !after.includes(one))) {
        deliveries.push({ ...shared, id: unique(`${id}:unlabeled:${label}`), kind: "unlabeled", fields: { label, ...now } });
      }
      for (const label of after.filter((one) => !before.includes(one))) {
        deliveries.push({ ...shared, id: unique(`${id}:labeled:${label}`), kind: "labeled", fields: { label, ...now } });
      }
    } else if (item.field === "assignee") {
      // A change from one person to another gives assigned for the new one, then unassigned for the
      // old one, as the other connectors do. Its unassigned has an id of its own. A cleared
      // assignee keeps the field's id. Each names the person by display name, or account id.
      const added = item.to ? (item.toString ?? item.to) : null;
      const removed = item.from ? (item.fromString ?? item.from) : null;
      if (added) deliveries.push({ ...shared, id: unique(`${id}:${field}`), kind: "assigned", fields: { assignee: added, ...now } });
      if (removed || !added) {
        const suffix = added ? ":unassigned" : "";
        deliveries.push({ ...shared, id: unique(`${id}:${field}${suffix}`), kind: "unassigned", fields: { assignee: removed, ...now } });
      }
    } else if (item.field === "status") {
      deliveries.push({ ...shared, id: unique(`${id}:${field}`), kind: statusKind(item, items, context), fields: { state: item.toString ?? "" } });
    } else if (!(item.field === "resolution" && status)) {
      deliveries.push({ ...shared, id: unique(`${id}:${field}`), kind: "updated", fields: { field, ...now } });
    }
  }
  return deliveries;
}

/**
 * Every delivery of an issue that the search gives: its creation, each change of its changelog and
 * each comment. raw is the history or the comment, or for opened the issue without its changelog
 * and comments.
 */
export function issueDeliveries(value: unknown, context: Context): Delivery[] {
  const issue = value as Issue;
  const deliveries: Delivery[] = [];
  if (issue.fields?.created) {
    const { comment: _comment, ...fields } = issue.fields;
    const { changelog: _changelog, ...rest } = issue;
    deliveries.push(opened(issue, issue.fields.creator ?? issue.fields.reporter, { ...rest, fields }, context));
  }
  for (const history of issue.changelog?.histories ?? []) {
    if (history.created) deliveries.push(...changeDeliveries(issue, history, history.created, history, context));
  }
  for (const comment of issue.fields?.comment?.comments ?? []) deliveries.push(commented(issue, comment, comment, context));
  return deliveries;
}

/**
 * The deliveries of one webhook payload, each with the whole payload as raw. jira:issue_created
 * gives opened, jira:issue_updated its changes and the comment it may carry, comment_created the
 * comment. Any other event gives none.
 */
export function webhookDeliveries(value: unknown, context: Context): Delivery[] {
  const payload = value as Webhook;
  const issue = payload.issue;
  if (!issue || typeof issue.key !== "string") return [];
  // A time a payload lacks is the time Jira sent the webhook.
  const sent = typeof payload.timestamp === "number" ? new Date(payload.timestamp).toISOString() : "";
  // A webhook carries one status: the issue's status now.
  const status = issue.fields?.status;
  const categories = new Map(context.categories);
  if (status?.id && status.statusCategory?.key) categories.set(status.id, status.statusCategory.key);
  const local = { ...context, categories };
  switch (payload.webhookEvent) {
    case "jira:issue_created":
      return [opened(issue, payload.user, payload, local, sent)];
    case "jira:issue_updated": {
      const deliveries: Delivery[] = [];
      if (payload.changelog) {
        const history = { id: payload.changelog.id, author: payload.user, items: payload.changelog.items };
        deliveries.push(...changeDeliveries(issue, history, issue.fields?.updated ?? sent, payload, local));
      }
      if (payload.comment) deliveries.push(commented(issue, payload.comment, payload, local, sent));
      return deliveries;
    }
    case "comment_created":
      return payload.comment ? [commented(issue, payload.comment, payload, local, sent)] : [];
    default:
      return [];
  }
}
