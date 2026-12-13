// GitHub's payloads as deliveries of design 4.1: an event of the issue events list, and the
// issues and issue_comment webhooks. The kinds and fields are those of design 6.5.

import type { Delivery } from "@sous-run/connector";

/** The connector's name, as its deliveries give it in `source`. */
export const name = "github";

/** The mark a report's comment ends with. A comment that holds it is a bot's, so sous never reacts to its own reports. */
export const MARK = "<!-- sous -->";

/** A user as GitHub gives one: a Simple User, whose type is "Bot" for an app or a bot account. */
interface User {
  login: string;
  type?: string;
}

/** The fields of an issue the deliveries read. A label is an object, or a name in older payloads. */
interface Issue {
  number: number;
  title?: string;
  body?: string | null;
  html_url?: string;
  repository_url?: string;
  state?: string;
  labels?: (string | { name?: string })[];
  created_at?: string;
  updated_at?: string;
}

/** An event of GET /repos/{owner}/{repo}/issues/events. */
export interface IssueEvent {
  id: number;
  event: string;
  actor?: User | null;
  created_at: string;
  label?: { name: string } | null;
  assignee?: User | null;
  issue?: Issue | null;
}

/** A webhook's payload, with the keys of the issues and issue_comment events the deliveries read. */
interface HookPayload {
  action?: string;
  issue?: Issue | null;
  label?: { name: string } | null;
  assignee?: User | null;
  comment?: { body?: string | null; html_url?: string; created_at?: string } | null;
  repository?: { full_name?: string } | null;
  sender?: User | null;
}

/** A delivery with no id yet, as a webhook's mapping gives it before the delivery header. */
export type Unnamed = Omit<Delivery, "id">;

/** The kinds GitHub names otherwise than 6.5. Every other event or action keeps GitHub's name. */
const KIND: Record<string, string> = { renamed: "updated", edited: "updated" };

/** The actor of a user, a bot when GitHub flags it or the self setting names it (design choice 38). */
function actorOf(user: User | null | undefined, self: string[]): Delivery["actor"] | undefined {
  if (!user?.login) return undefined;
  return { name: user.login, bot: user.type === "Bot" || self.includes(user.login) };
}

/** owner/name from an issue's repository_url, such as https://api.github.com/repos/acme/app. */
function repoOfUrl(url: string | undefined): string | undefined {
  return url ? /\/repos\/([^/]+\/[^/]+)$/.exec(url)?.[1] : undefined;
}

/** What a delivery about an issue says, from the issue and the event's own parts. */
function issueDelivery(issue: Issue, repo: string, parts: { kind: string; actor?: Delivery["actor"]; at: string; body?: string | null; link?: string; fields: Delivery["fields"]; raw: unknown }): Unnamed {
  const body = parts.body === undefined ? issue.body : parts.body;
  const link = parts.link ?? issue.html_url;
  const labels = (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label.name)).filter((label): label is string => typeof label === "string");
  return {
    source: name,
    kind: parts.kind,
    item: `${name}:${repo}#${issue.number}`,
    ...(parts.actor ? { actor: parts.actor } : {}),
    ...(typeof issue.title === "string" ? { title: issue.title } : {}),
    ...(typeof body === "string" ? { body } : {}),
    ...(typeof link === "string" ? { link } : {}),
    at: parts.at,
    labels,
    fields: { ...parts.fields, ...(typeof issue.state === "string" ? { state: issue.state } : {}) },
    raw: parts.raw,
  };
}

/** The fields an event's kind carries: the label's name, or the assignee's login. */
function fieldsOf(kind: string, label: { name: string } | null | undefined, assignee: User | null | undefined): Delivery["fields"] {
  if ((kind === "labeled" || kind === "unlabeled") && label?.name) return { label: label.name };
  if ((kind === "assigned" || kind === "unassigned") && assignee?.login) return { assignee: assignee.login };
  return {};
}

/**
 * An event of the issue events list as a delivery, its id the event's id. The item's repository
 * comes from the issue, as GitHub spells it, or else `repo`. An event with no issue gives none.
 */
export function eventDelivery(event: IssueEvent, repo: string, self: string[]): Delivery | undefined {
  if (!event.issue) return undefined;
  const kind = KIND[event.event] ?? event.event;
  return {
    id: String(event.id),
    ...issueDelivery(event.issue, repoOfUrl(event.issue.repository_url) ?? repo, {
      kind,
      actor: actorOf(event.actor, self),
      at: event.created_at,
      fields: fieldsOf(kind, event.label, event.assignee),
      raw: event,
    }),
  };
}

/**
 * A webhook as deliveries, without their id. `issues` gives its action as the kind, edited as
 * updated. `issue_comment` gives commented for a new comment, with the comment as its body, its
 * link and its time, and a comment that holds the mark of a report is a bot's. Every other event
 * and action gives none. An issue with no updated_at, or a comment with no created_at, is an error
 * that says so, since a delivery needs its time.
 */
export function hookDeliveries(event: string, payload: HookPayload, self: string[]): Unnamed[] {
  const issue = payload.issue;
  if (!issue || !payload.action) return [];
  const repo = payload.repository?.full_name ?? repoOfUrl(issue.repository_url) ?? "";
  const actor = actorOf(payload.sender, self);
  if (event === "issues") {
    const kind = KIND[payload.action] ?? payload.action;
    const at = issue.updated_at ?? issue.created_at;
    if (!at) throw new Error("The issues webhook gives an issue with no updated_at, so its delivery would have no time.");
    return [issueDelivery(issue, repo, { kind, actor, at, fields: fieldsOf(kind, payload.label, payload.assignee), raw: payload })];
  }
  if (event === "issue_comment" && payload.action === "created" && payload.comment) {
    const comment = payload.comment;
    const text = comment.body ?? "";
    const marked = actor && text.includes(MARK) ? { ...actor, bot: true } : actor;
    if (!comment.created_at) throw new Error("The issue_comment webhook gives a comment with no created_at, so its delivery would have no time.");
    return [issueDelivery(issue, repo, { kind: "commented", actor: marked, at: comment.created_at, body: text, link: comment.html_url, fields: { comment: text }, raw: payload })];
  }
  return [];
}
