// ClickUp's tasks and webhook bodies as sous deliveries. Pure functions: no request, no clock.
// The README lists the ClickUp doc pages whose shapes these read.

import type { Delivery } from "@sous-run/connector";

/** The status types ClickUp gives a task that is finished. */
const CLOSED_TYPES = new Set(["closed", "done"]);

/** The name and the id ClickUp's automations act under. */
const CLICKBOT = { name: "ClickBot", id: "-1" };

/**
 * The last line of each comment sous's report writes. ClickUp shows a comment's text as it is, and
 * a comment has no hidden field, so the mark is a short line the reader sees.
 */
export const REPORT_MARK = "Reported by sous.";

/**
 * How far apart, in milliseconds, a report's comment and a task's update may be for poll to take
 * the update as the report's. Posting a comment moves the task's date_updated to about its time.
 */
const REPORT_WINDOW = 2000;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined);
const iso = (ms: string): string => new Date(Number(ms)).toISOString();
const isTime = (value: unknown): value is string => typeof value === "string" && /^\d+$/.test(value);
const msOf = (value: unknown): number | undefined => (typeof value === "number" ? value : isTime(value) ? Number(value) : undefined);

/** The address of a task on ClickUp's site. */
function taskLink(id: string): string {
  return `https://app.clickup.com/t/${id}`;
}

/**
 * Whether a ClickUp user is a bot: ClickBot, by its name or its id -1, or the account settings.user
 * names as sous's own. The token's own user is a person unless that setting names it (design
 * choice 38).
 */
function isBot(user: Json, self: string | undefined): boolean {
  const id = text(user.id);
  return (self !== undefined && id === self) || id === CLICKBOT.id || user.username === CLICKBOT.name;
}

/** The actor of a ClickUp user, or none when it has no name. `sous` marks a comment sous's report wrote. */
function actorOf(user: unknown, self: string | undefined, sous = false): Delivery["actor"] {
  if (!isObject(user) || typeof user.username !== "string") return undefined;
  return { name: user.username, bot: sous || isBot(user, self) };
}

/** Whether a comment's text is one sous's report wrote: its last line is the mark. */
function isReport(comment: string): boolean {
  return comment.trimEnd().split("\n").at(-1)?.trim() === REPORT_MARK;
}

/**
 * The actor of a task's update when sous's report made it, from the answer of the task's
 * comments: the newest comment ends with REPORT_MARK and came within REPORT_WINDOW of `updated`.
 * The actor is a bot, named after the comment's user. Undefined otherwise.
 */
export function reportActorOf(answer: unknown, updated: string): Delivery["actor"] {
  const comments = isObject(answer) && Array.isArray(answer.comments) ? answer.comments.filter(isObject) : [];
  let newest: Json | undefined;
  for (const comment of comments) {
    const at = msOf(comment.date);
    if (at !== undefined && (newest === undefined || at > msOf(newest.date)!)) newest = comment;
  }
  if (newest === undefined || typeof newest.comment_text !== "string" || !isReport(newest.comment_text)) return undefined;
  if (Math.abs(msOf(newest.date)! - Number(updated)) > REPORT_WINDOW) return undefined;
  return actorOf(newest.user, undefined, true) ?? { name: "sous", bot: true };
}

/** A task's time of update, in milliseconds as text, or undefined when it has none. */
export function updatedOf(task: Json): string | undefined {
  return isTime(task.date_updated) ? task.date_updated : undefined;
}

/**
 * A task of ClickUp's task list as one delivery, for a poll from `cursor`, a time in milliseconds.
 * ClickUp's API gives no task history, so the kind comes from the task's own times:
 * - `opened` when the task was made after the cursor, at its creation, with its creator as actor;
 * - `closed` when its status type is closed or done and it closed after the cursor, at its close;
 * - `updated` otherwise, at its update, with no actor, since ClickUp names no one who updated it.
 * The id is the task's id and its time of update, so a later change gives a new delivery, and the
 * same change read twice gives the same id. Its fields give the status as `state`, its labels the
 * task's tags, its body the task's text when it has some, and its raw the task. `self` is the id
 * settings.user gives, whose tasks are from a bot, like ClickBot's. Undefined for a task with no
 * id or time of update.
 */
export function deliveryOfTask(task: Json, cursor: string, self: string | undefined): Delivery | undefined {
  const id = text(task.id);
  const updated = updatedOf(task);
  if (!id || !updated) return undefined;
  const status = isObject(task.status) ? task.status : {};
  const closedAt = [task.date_closed, task.date_done].find(isTime);
  let kind: string;
  let at = updated;
  let actor: Delivery["actor"];
  if (isTime(task.date_created) && Number(task.date_created) > Number(cursor)) {
    kind = "opened";
    at = task.date_created;
    actor = actorOf(task.creator, self);
  } else if (CLOSED_TYPES.has(String(status.type)) && closedAt && Number(closedAt) > Number(cursor)) {
    kind = "closed";
    at = closedAt;
  } else {
    kind = "updated";
  }
  const body = typeof task.text_content === "string" ? task.text_content.trim() : "";
  const tags = Array.isArray(task.tags) ? task.tags : [];
  return {
    id: `${id}@${updated}`,
    source: "clickup",
    kind,
    item: `clickup:${id}`,
    ...(actor ? { actor } : {}),
    ...(typeof task.name === "string" ? { title: task.name } : {}),
    ...(body ? { body } : {}),
    link: typeof task.url === "string" ? task.url : taskLink(id),
    at: iso(at),
    labels: tags.flatMap((tag) => (isObject(tag) && typeof tag.name === "string" ? [tag.name] : [])),
    fields: { state: text(status.status) ?? null },
    raw: task,
  };
}

/** The names of a history item's tags, from a list of tags ClickUp gives. */
function tagNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((tag) => (isObject(tag) && typeof tag.name === "string" ? [tag.name] : []));
}

/** The kind and fields of one history item, and for tags the name each delivery gets. */
type Change = { kind: string; fields?: Delivery["fields"]; body?: string; tag?: string };

/**
 * The changes one history item of a task webhook makes, by its `field`:
 * - `task_creation`: opened. The first status of a new task (before of type "removed"): none.
 * - `status`: closed when it moves into a closed or done type, reopened when it moves out of one,
 *   updated otherwise, each with the new status as `state`.
 * - `tag`: labeled for each tag in after, or unlabeled for each tag in before when after has none.
 * - `tag_removed`: unlabeled for each tag in before, or in after when before has none.
 *   Each tag's change has the tag as `label`.
 * - `assignee_add`: assigned, with the assignee's name as `assignee`.
 * - `assignee_rem`: unassigned, with the removed assignee's name as `assignee`, from before, or from
 *   after when before has none. ClickUp's docs show only `assignee_add`, and handlers written
 *   against its webhooks disagree on where the removed user is. A change from one person to
 *   another comes as one `assignee_add` and one `assignee_rem`, so it gives assigned and
 *   unassigned.
 * - `comment`: commented, with the comment's text as `comment` and as the body.
 * - any other field: updated, with the field's name as `field`.
 */
function changesOf(entry: Json): Change[] {
  const field = String(entry.field);
  const before = isObject(entry.before) ? entry.before : {};
  const after = isObject(entry.after) ? entry.after : {};
  if (field === "task_creation") return [{ kind: "opened" }];
  if (field === "status") {
    if (before.type === "removed") return [];
    const state = text(after.status) ?? null;
    const wasClosed = CLOSED_TYPES.has(String(before.type));
    const isClosed = CLOSED_TYPES.has(String(after.type));
    const kind = isClosed && !wasClosed ? "closed" : wasClosed && !isClosed ? "reopened" : "updated";
    return [{ kind, fields: { state } }];
  }
  if (field === "tag" || field === "tag_removed") {
    const added = field === "tag" ? tagNames(entry.after) : [];
    if (added.length) return added.map((tag) => ({ kind: "labeled", fields: { label: tag }, tag }));
    const before = tagNames(entry.before);
    const removed = before.length || field === "tag" ? before : tagNames(entry.after);
    return removed.map((tag) => ({ kind: "unlabeled", fields: { label: tag }, tag }));
  }
  if (field === "assignee_add") return [{ kind: "assigned", fields: { assignee: text(after.username) ?? text(after.id) ?? null } }];
  if (field === "assignee_rem") {
    const removed = isObject(entry.before) ? before : after;
    return [{ kind: "unassigned", fields: { assignee: text(removed.username) ?? text(removed.id) ?? null } }];
  }
  if (field === "comment") {
    const comment = isObject(entry.comment) && typeof entry.comment.text_content === "string" ? entry.comment.text_content.trim() : "";
    return [{ kind: "commented", fields: { comment }, ...(comment ? { body: comment } : {}) }];
  }
  return [{ kind: "updated", fields: { field } }];
}

/**
 * A ClickUp webhook body as deliveries: one or more for each history item of a task event. The
 * id is the history item's id, which ClickUp gives the same in taskUpdated and in the event of
 * the change itself, so the two give the same delivery. A tag's delivery adds `:<tag>` to it.
 * Each has the task as item and link, the item's time as `at`, its user as actor, and the whole
 * body as raw. A body with no task or no history items, such as taskDeleted or a list's event,
 * gives none. `self` is the id settings.user gives, whose changes are from a bot, like ClickBot's.
 * A comment whose last line is REPORT_MARK is sous's own report, so it is from a bot too.
 */
export function deliveriesOfWebhook(body: unknown, self: string | undefined): Delivery[] {
  if (!isObject(body) || !Array.isArray(body.history_items)) return [];
  const task = text(body.task_id);
  if (!task) return [];
  const deliveries: Delivery[] = [];
  for (const entry of body.history_items) {
    if (!isObject(entry)) continue;
    const id = text(entry.id);
    if (!id || !isTime(entry.date)) continue;
    for (const change of changesOf(entry)) {
      const actor = actorOf(entry.user, self, change.kind === "commented" && isReport(change.body ?? ""));
      deliveries.push({
        id: change.tag === undefined ? id : `${id}:${change.tag}`,
        source: "clickup",
        kind: change.kind,
        item: `clickup:${task}`,
        ...(actor ? { actor } : {}),
        ...(change.body ? { body: change.body } : {}),
        link: taskLink(task),
        at: iso(entry.date),
        ...(change.fields ? { fields: change.fields } : {}),
        raw: body,
      });
    }
  }
  return deliveries;
}
