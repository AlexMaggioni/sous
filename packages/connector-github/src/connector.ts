// The GitHub connector's definition: poll reads the repository's issue events, receive checks and
// maps the issues and issue_comment webhooks, report comments on the item's issue. main.ts runs it
// with defineConnector. README.md describes each verb.

import { createHmac, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import type { ConnectorDefinition, Delivery, PollAnswer, PollCall, ReceiveAnswer, ReceiveCall, ReportCall } from "@sous-run/connector";
import { MARK, eventDelivery, hookDeliveries, name, type IssueEvent, type Unnamed } from "./map.js";
import { apiOf, repoOf, selfOf } from "./settings.js";

/** The events GitHub gives on one page, its most. */
const PER_PAGE = 100;

/** The pages one poll reads at most, so 1000 events. */
const MAX_PAGES = 10;

/** An item of this connector: github:owner/repo#12. */
const ITEM = /^github:([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)#(\d+)$/;

/** What GitHub answered: its status and its body, as JSON when it is. */
interface Answer {
  status: number;
  body: unknown;
}

/** The sentence of a thrown value. */
const sentenceOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Sends one request to GitHub's REST API with the token as a bearer. A GitHub that cannot be
 * reached is an error that names its address.
 */
async function send(api: string, token: string, method: string, path: string, json?: unknown): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(`${api}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "sous-connector-github",
        "x-github-api-version": "2022-11-28",
        ...(json === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
  } catch (error) {
    throw new Error(`GitHub could not be reached at ${api}: ${sentenceOf(error)}`);
  }
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // A body that is not JSON stays text, for the error to quote.
  }
  return { status: response.status, body };
}

/** The body of an answer in the 200s, or an error that says what GitHub answered. */
function okBody(answer: Answer, method: string, path: string): unknown {
  if (answer.status >= 200 && answer.status < 300) return answer.body;
  const message = typeof answer.body === "object" && answer.body !== null && "message" in answer.body ? String(answer.body.message) : String(answer.body ?? "");
  throw new Error(`GitHub answered ${answer.status} to ${method} ${path}${message ? `: ${message}` : "."}`);
}

/** One page of the repository's issue events, as GitHub lists them. */
async function eventPage(api: string, token: string, repo: string, page: number): Promise<IssueEvent[]> {
  const path = `/repos/${repo}/issues/events?per_page=${PER_PAGE}${page > 1 ? `&page=${page}` : ""}`;
  const events = okBody(await send(api, token, "GET", path), "GET", path);
  if (!Array.isArray(events) || !events.every((event) => typeof event?.id === "number" && typeof event?.event === "string")) {
    throw new Error(`GitHub's answer to GET ${path} is not a list of issue events.`);
  }
  return events as IssueEvent[];
}

/** The cursor as an event id, or null for the baseline. */
function cursorOf(cursor: string | null): bigint | null {
  if (cursor === null) return null;
  if (!/^\d+$/.test(cursor)) throw new Error(`The cursor ${JSON.stringify(cursor)} is not the id of a GitHub issue event.`);
  return BigInt(cursor);
}

/** Whether the signature header is sha256= and the hex HMAC of the body keyed by the secret, compared in constant time. */
function signed(body: Buffer, sent: string, secret: string): boolean {
  const good = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`, "utf8");
  const given = Buffer.from(sent, "utf8");
  return given.length === good.length && timingSafeEqual(given, good);
}

/** The webhook's payload: the JSON body, or the payload field of a form body. */
function payloadOf(body: Buffer, contentType: string | undefined): unknown {
  const text = body.toString("utf8");
  if (contentType?.startsWith("application/x-www-form-urlencoded")) return JSON.parse(new URLSearchParams(text).get("payload") ?? "");
  return JSON.parse(text);
}

export const connector = {
  name,
  // The version of the package.json one folder up. src/ and dist/ both sit one folder below it.
  version: (createRequire(import.meta.url)("../package.json") as { version: string }).version,
  secrets: { poll: ["GITHUB_TOKEN"], receive: ["GITHUB_WEBHOOK_SECRET"], report: ["GITHUB_TOKEN"] },

  /**
   * The repository's issue events after the cursor, oldest first. GitHub's documentation names no
   * order, and the list comes newest first. So poll reads pages until a page in newest first
   * order reaches the cursor, a page out of that order holds no event after the cursor, a page is
   * not full, or MAX_PAGES pages. Its cursor is the newest id it read. With no cursor, it reads one
   * page and answers no deliveries and the newest id, or "0" for a repository with no events.
   * An actor is a bot when GitHub flags it or the self setting names it, never for being the
   * token's own user (design choice 38).
   */
  async poll({ settings, cursor, secrets }: PollCall): Promise<PollAnswer> {
    const api = apiOf(settings);
    const repo = repoOf(settings);
    const after = cursorOf(cursor);
    const token = secrets.GITHUB_TOKEN;
    if (after === null) {
      const events = await eventPage(api, token, repo, 1);
      const newest = events.reduce((most, event) => (BigInt(event.id) > most ? BigInt(event.id) : most), 0n);
      return { deliveries: [], cursor: String(newest) };
    }
    const self = selfOf(settings);
    const fresh = new Map<bigint, IssueEvent>();
    for (let page = 1; page <= MAX_PAGES; page++) {
      const events = await eventPage(api, token, repo, page);
      const ids = events.map((event) => BigInt(event.id));
      const newestFirst = ids.every((id, at) => at === 0 || id < ids[at - 1]);
      const later = events.filter((_, at) => ids[at] > after);
      for (const event of later) fresh.set(BigInt(event.id), event);
      const reached = newestFirst ? ids.some((id) => id <= after) : later.length === 0;
      if (reached || events.length < PER_PAGE) break;
    }
    const ids = [...fresh.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const deliveries = ids.map((id) => eventDelivery(fresh.get(id)!, repo, self)).filter((one): one is Delivery => one !== undefined);
    return { deliveries, cursor: String(ids.at(-1) ?? after) };
  },

  /**
   * Checks X-Hub-Signature-256 against the raw body and maps the issues and issue_comment events.
   * Each delivery's id is the X-GitHub-Delivery header, which a redelivery keeps.
   */
  async receive({ settings, headers, body, secrets }: ReceiveCall): Promise<ReceiveAnswer> {
    const self = selfOf(settings);
    const sent = headers["x-hub-signature-256"];
    if (!sent) return { accept: false, why: "The request has no X-Hub-Signature-256 header. Give the GitHub webhook a secret." };
    if (!signed(body, sent, secrets.GITHUB_WEBHOOK_SECRET)) {
      return { accept: false, why: "The X-Hub-Signature-256 header does not match the body signed with GITHUB_WEBHOOK_SECRET." };
    }
    let payload: unknown;
    try {
      payload = payloadOf(body, headers["content-type"]);
    } catch (error) {
      return { accept: false, why: `The webhook's body is not JSON: ${sentenceOf(error)}` };
    }
    if (typeof payload !== "object" || payload === null) return { accept: true, deliveries: [] };
    let unnamed: Unnamed[];
    try {
      unnamed = hookDeliveries(headers["x-github-event"] ?? "", payload, self);
    } catch (error) {
      return { accept: false, why: sentenceOf(error) };
    }
    const id = headers["x-github-delivery"];
    if (unnamed.length && !id) return { accept: false, why: "The request has no X-GitHub-Delivery header, so its delivery would have no id." };
    return { accept: true, deliveries: unnamed.map((one) => ({ id: id as string, ...one })) };
  },

  /** Posts the report's text, with its link, as a comment on the item's issue, ending with the mark. */
  async report({ settings, item, text, link, secrets }: ReportCall): Promise<void> {
    const example = "A GitHub report needs an item such as github:owner/repo#12.";
    if (item === undefined) throw new Error(`The report has no item, so the GitHub connector has no issue to comment on. ${example}`);
    const match = ITEM.exec(item);
    if (!match) throw new Error(`The item ${item} is not a GitHub issue. ${example}`);
    const path = `/repos/${match[1]}/issues/${match[2]}/comments`;
    const comment = [text, link, MARK].filter(Boolean).join("\n\n");
    okBody(await send(apiOf(settings), secrets.GITHUB_TOKEN, "POST", path, { body: comment }), "POST", path);
  },
} satisfies ConnectorDefinition;
