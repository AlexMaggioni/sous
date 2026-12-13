// The ClickUp connector's definition: poll reads the workspace's task list, receive checks and
// maps a webhook, and report comments on a task. It calls ClickUp's API v2 with fetch.

import { createHmac, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import type { ConnectorDefinition, Delivery, PollCall, ReceiveCall, ReportCall, Settings } from "@sous-run/connector";
import { REPORT_MARK, deliveriesOfWebhook, deliveryOfTask, reportActorOf, updatedOf } from "./map.js";

/** The tasks ClickUp gives on one page of the task list. */
export const PAGE_SIZE = 100;

/** The most pages one poll reads, so one poll makes at most this many task list requests. */
export const MAX_PAGES = 5;

/**
 * The most tasks whose comments one poll reads, to tell an update sous's report made. ClickUp
 * allows 100 requests a minute on most plans, so a poll stays under that with its pages.
 */
export const MAX_COMMENT_READS = 50;

/** ClickUp's API address, before its `/v2` paths. */
export const DEFAULT_API = "https://api.clickup.com/api";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a value is an id ClickUp gives as digits: a whole number, or text of digits. */
const isId = (value: unknown): value is string | number =>
  (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) || (typeof value === "string" && /^\d+$/.test(value));

/** The API address of the settings, with no slash at its end. */
function apiOf(settings: Settings): string {
  if (settings.api === undefined) return DEFAULT_API;
  if (typeof settings.api !== "string" || !settings.api) throw new Error("Set the trigger's settings.api to an address, or leave it out for ClickUp's own.");
  return settings.api.replace(/\/+$/, "");
}

/** The workspace id of the settings. */
function teamOf(settings: Settings): string {
  if (!isId(settings.team)) {
    throw new Error("Set the trigger's settings.team to the ClickUp workspace id, the number after app.clickup.com/ in the workspace's address.");
  }
  return String(settings.team);
}

/** The ids of an optional list or space setting, as texts. */
function idsOf(settings: Settings, key: "list" | "space"): string[] {
  const value = settings[key];
  if (value === undefined) return [];
  const ids = Array.isArray(value) ? value : [value];
  if (!ids.length || !ids.every(isId)) {
    throw new Error(`Set the trigger's settings.${key} to a ClickUp ${key} id, or a list of them, or leave it out.`);
  }
  return ids.map(String);
}

/** The id of the account the settings name as sous's own, whose tasks and changes are a bot's. */
function userOf(settings: Settings): string | undefined {
  if (settings.user === undefined) return undefined;
  if (!isId(settings.user)) throw new Error("Set the trigger's settings.user to the ClickUp user id of sous's own account, or leave it out.");
  return String(settings.user);
}

/** The sentence of an answer ClickUp gave with a status other than 200. */
async function failure(response: Response, what: string): Promise<Error> {
  const body = await response.text();
  let why = body.trim();
  try {
    const parsed: unknown = JSON.parse(body);
    if (isObject(parsed) && typeof parsed.err === "string") why = parsed.err;
  } catch {
    // ClickUp gave text that is not JSON: the sentence gives the text.
  }
  return new Error(`ClickUp answered ${response.status} to ${what}${why ? `: ${why}` : "."}`);
}

/**
 * The sentence of a request that got no answer. It gives the error's code, such as ECONNREFUSED,
 * and never fetch's own message, which can hold a header's value, the token among them.
 */
function unreached(error: unknown, what: string): Error {
  const cause = error instanceof Error && isObject(error.cause) ? error.cause : {};
  const code = typeof cause.code === "string" && /^[A-Z_]+$/.test(cause.code) ? ` (${cause.code})` : "";
  return new Error(`Could not reach ClickUp for ${what}${code}. Check settings.api, the network, and that the token is the one ClickUp gave.`);
}

/**
 * A request to ClickUp's API with the token, and its JSON answer. Throws a sentence on a status
 * other than 200, and on a request that gets no answer.
 */
async function call(url: string, token: string, what: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const headers: Record<string, string> = { authorization: token };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? "GET",
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch (error) {
    throw unreached(error, what);
  }
  if (!response.ok) throw await failure(response, what);
  return response.json();
}

/**
 * The address of one page of the workspace's tasks, every list, subtask and closed task included,
 * by time of update, in ClickUp's default order or in reverse, and updated after the cursor when
 * there is one. The README says which way each order goes.
 */
function pageUrl(api: string, team: string, settings: Settings, cursor: string | null, page: number, reverse: boolean): string {
  const query = ["order_by=updated", ...(reverse ? ["reverse=true"] : []), "subtasks=true", "include_closed=true"];
  if (cursor !== null) query.push(`date_updated_gt=${cursor}`);
  query.push(`page=${page}`);
  for (const id of idsOf(settings, "list")) query.push(`list_ids%5B%5D=${id}`);
  for (const id of idsOf(settings, "space")) query.push(`space_ids%5B%5D=${id}`);
  return `${api}/v2/team/${team}/task?${query.join("&")}`;
}

/** The tasks of one page, and whether ClickUp has more after it. */
async function readPage(url: string, token: string): Promise<{ tasks: Json[]; more: boolean }> {
  const answer = await call(url, token, "the task list");
  const tasks = isObject(answer) && Array.isArray(answer.tasks) ? answer.tasks.filter(isObject) : [];
  const last = isObject(answer) && answer.last_page === true;
  return { tasks, more: !last && tasks.length >= PAGE_SIZE };
}

/**
 * The latest time of update of the tasks before `open`, a time whose tasks a poll may not all have
 * read, or `open` itself when no task is before it.
 */
function below(tasks: Json[], open: string): string {
  let newest: string | undefined;
  for (const task of tasks) {
    const updated = updatedOf(task);
    if (updated && Number(updated) < Number(open) && (newest === undefined || Number(updated) > Number(newest))) newest = updated;
  }
  return newest ?? open;
}

/** The latest time of update of the tasks, or the cursor when none is later. */
function latest(tasks: Json[], cursor: string): string {
  let newest = cursor;
  for (const task of tasks) {
    const updated = updatedOf(task);
    if (updated && Number(updated) > Number(newest)) newest = updated;
  }
  return newest;
}

/**
 * The poll. With no cursor it is the baseline: it reads the first page, newest first, and
 * answers no deliveries and the latest time of update, or "0" for a workspace with no task. When
 * that page is full it reads the first page in reverse too and keeps the latest of both, so the
 * baseline holds whichever way ClickUp turns its order. With
 * a cursor, a time in milliseconds, it reads the tasks updated after it, oldest first, a page at
 * a time while a page is full, at most MAX_PAGES pages. It skips a task updated at or before the
 * cursor, and answers a delivery for each other task, oldest first, with the latest time of
 * update it read as the next cursor. A task ClickBot or the account settings.user names made is
 * a bot's.
 *
 * For each updated task it reads the task's comments, at most MAX_COMMENT_READS, and the update
 * is a bot's when its newest comment is sous's report, made at the update. When the reads run out
 * inside a millisecond, it gives the rest of that millisecond's tasks without the check, and
 * stops at the next later task. When the page cap or the reads stop the poll, the next cursor is
 * the latest update before the time it stopped at, so the tasks of that time come again: the
 * ones it gave keep their ids, and sous drops them as duplicates. When the page cap stops a poll
 * whose tasks all share one time, the cursor is that time, and the tasks of that time past the
 * cap are lost.
 */
async function poll(request: PollCall) {
  const { settings, cursor, secrets } = request;
  const api = apiOf(settings);
  const team = teamOf(settings);
  const token = secrets.CLICKUP_TOKEN!;
  const self = userOf(settings);
  if (cursor !== null && !/^\d+$/.test(cursor)) {
    throw new Error(`The cursor "${cursor}" is not a ClickUp time in milliseconds, as this connector gives its cursors.`);
  }
  if (cursor === null) {
    const first = await readPage(pageUrl(api, team, settings, null, 0, false), token);
    const other = first.tasks.length >= PAGE_SIZE ? (await readPage(pageUrl(api, team, settings, null, 0, true), token)).tasks : [];
    return { deliveries: [], cursor: latest([...first.tasks, ...other], "0") };
  }
  const tasks: Json[] = [];
  let open: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = await readPage(pageUrl(api, team, settings, cursor, page, true), token);
    tasks.push(...read.tasks);
    if (!read.more) break;
    if (page === MAX_PAGES - 1) open = latest(tasks, cursor);
  }
  const fresh = tasks.filter((task) => Number(updatedOf(task) ?? 0) > Number(cursor));
  fresh.sort((a, b) => Number(updatedOf(a)) - Number(updatedOf(b)));
  const byId = new Map<string, Delivery>();
  let reads = 0;
  let lastRead: string | undefined;
  for (const task of fresh) {
    let delivery = deliveryOfTask(task, cursor, self);
    if (!delivery || byId.has(delivery.id)) continue;
    if (delivery.kind === "updated" && !delivery.actor?.bot) {
      if (reads === MAX_COMMENT_READS) {
        if (updatedOf(task) === lastRead) {
          byId.set(delivery.id, delivery);
          continue;
        }
        open = updatedOf(task);
        break;
      }
      reads++;
      lastRead = updatedOf(task);
      const id = String(task.id);
      const answer = await call(`${api}/v2/task/${encodeURIComponent(id)}/comment`, token, `the comments of task ${id}`);
      const actor = reportActorOf(answer, updatedOf(task)!);
      if (actor) delivery = { ...delivery, actor };
    }
    byId.set(delivery.id, delivery);
  }
  const deliveries = [...byId.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { deliveries, cursor: open === undefined ? latest(tasks, cursor) : below(fresh, open) };
}

/** Whether the X-Signature a webhook gave is the hex HMAC SHA-256 of its body, compared in constant time. */
function signed(body: Buffer, given: string, secret: string): boolean {
  const expected = Buffer.from(createHmac("sha256", secret).update(body).digest("hex"), "utf8");
  const sent = Buffer.from(given, "utf8");
  return sent.length === expected.length && timingSafeEqual(sent, expected);
}

/**
 * The receive. It refuses a webhook whose X-Signature is missing or is not the hex HMAC SHA-256
 * of the body with the webhook's secret, and a body that is not JSON. It accepts any other, with
 * the deliveries of its history items, or none for an event it does not map.
 */
async function receive(request: ReceiveCall) {
  const self = userOf(request.settings);
  const given = request.headers["x-signature"];
  if (!given) return { accept: false as const, why: "The webhook has no X-Signature header." };
  if (!signed(request.body, given, request.secrets.CLICKUP_WEBHOOK_SECRET!)) {
    return { accept: false as const, why: "The webhook's X-Signature does not match its body and the secret CLICKUP_WEBHOOK_SECRET." };
  }
  let body: unknown;
  try {
    body = JSON.parse(request.body.toString("utf8"));
  } catch {
    return { accept: false as const, why: "The webhook's body is not JSON." };
  }
  return { accept: true as const, deliveries: deliveriesOfWebhook(body, self) };
}

/**
 * The report: a comment on the task the item names, with the report's text, its link on a line
 * of its own when it has one, and REPORT_MARK as its last line, so receive knows the comment as
 * sous's own. It notifies no one. An item that is not a ClickUp task fails
 * with a sentence and calls nothing.
 */
async function report(request: ReportCall): Promise<void> {
  const { item } = request;
  if (item === undefined) throw new Error("The report has no item, so the ClickUp connector has no task to comment on.");
  const id = item.startsWith("clickup:") ? item.slice("clickup:".length) : "";
  if (!id) throw new Error(`The item "${item}" is not a ClickUp task. A ClickUp item is clickup:<task id>.`);
  const api = apiOf(request.settings);
  const comment_text = [request.text, ...(request.link ? [request.link] : []), REPORT_MARK].join("\n");
  await call(`${api}/v2/task/${encodeURIComponent(id)}/comment`, request.secrets.CLICKUP_TOKEN!, `the comment on task ${id}`, {
    method: "POST",
    body: { comment_text, notify_all: false },
  });
}

/** The ClickUp connector, for defineConnector. */
export const clickup: ConnectorDefinition = {
  name: "clickup",
  // The version of the package.json one folder up. src/ and dist/ both sit one folder below it.
  version: (createRequire(import.meta.url)("../package.json") as { version: string }).version,
  secrets: { poll: ["CLICKUP_TOKEN"], receive: ["CLICKUP_WEBHOOK_SECRET"], report: ["CLICKUP_TOKEN"] },
  poll,
  receive,
  report,
};
