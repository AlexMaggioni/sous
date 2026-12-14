// A small model of one GitLab project behind a local server, for tests where the project changes
// between polls or during one. It answers the lists poll reads as GitLab's docs describe them:
// events newest first, filtered by visibility after paging; issues by update; label events per
// issue; and the x-next-page header on every list.

import assert from "node:assert/strict";
import { checkAnswer, type ConnectorDefinition, type PollAnswer } from "@sous-run/connector";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface ModelEvent {
  id: number;
  action_name: string;
  target_iid?: number;
  target_type: string;
  created_at: string;
  author: { id: number; name: string; username: string };
  note?: Record<string, unknown>;
  /** A hidden event takes its place in the pages but GitLab leaves it out of the answer. */
  hidden?: boolean;
}

export interface ModelIssue {
  id: number;
  iid: number;
  title: string;
  state: string;
  labels: string[];
  updated_at: string;
  web_url: string;
}

export interface ModelLabelEvent {
  id: number;
  user: { id: number; name: string; username: string };
  created_at: string;
  resource_type: string;
  label: { id: number; name: string };
  action: string;
}

/** The project the server answers from. A test changes it between or during requests. */
export interface Model {
  events: ModelEvent[];
  issues: ModelIssue[];
  labels: Map<number, ModelLabelEvent[]>;
  /** Called after each answer, with the request's path, so a test can change the project mid-poll. */
  after?: (path: string) => void;
  /** The server's clock, sent in each answer's Date header. With none, the answers carry no Date. */
  now?: string;
}

const dana = { id: 7, name: "Dana Ruiz", username: "dana" };

/** The time `seconds` after 2026-12-12T00:00Z, as GitLab gives it. */
export const time = (seconds: number) => new Date(Date.UTC(2026, 11, 12) + seconds * 1000).toISOString();

/** An issue event on issue `iid`, made at second `id`. */
export const issueEvent = (id: number, action_name = "opened", iid = 3): ModelEvent => ({
  id,
  action_name,
  target_iid: iid,
  target_type: "Issue",
  created_at: time(id),
  author: dana,
});

/** A comment event on issue `iid`, made at second `id`, of the note 9000 + id. */
export const noteEvent = (id: number, iid = 3): ModelEvent => ({
  id,
  action_name: "commented on",
  target_iid: id,
  target_type: "Note",
  created_at: time(id),
  author: dana,
  note: { id: 9000 + id, body: "hi", author: dana, created_at: time(id), system: false, noteable_type: "Issue", noteable_iid: iid },
});

/** Issue `iid`, last updated at second `updated`. */
export const issueOf = (iid: number, updated: number): ModelIssue => ({
  id: 1000 + iid,
  iid,
  title: `Issue ${iid}`,
  state: "opened",
  labels: [],
  updated_at: time(updated),
  web_url: `https://gitlab.com/acme/app/-/issues/${iid}`,
});

/** A label event `add` of the label "sous", made at the given time. */
export const labelAdded = (id: number, at: string): ModelLabelEvent => ({
  id,
  user: dana,
  created_at: at,
  resource_type: "Issue",
  label: { id: 70, name: "sous" },
  action: "add",
});

/** One page of a list, and the x-next-page header GitLab gives with it. */
function paged<T>(all: T[], query: URLSearchParams, keep: (item: T) => boolean = () => true) {
  const size = Number(query.get("per_page") ?? 20);
  const page = Number(query.get("page") ?? 1);
  const slice = all.slice((page - 1) * size, page * size);
  const more = page * size < all.length;
  return { body: slice.filter(keep), headers: { "x-page": String(page), "x-next-page": more ? String(page + 1) : "" } };
}

/** The answer of the model to one request. */
function answer(model: Model, path: string): { status: number; body: unknown; headers: Record<string, string> } {
  const url = new URL(path, "http://gitlab.test");
  const query = url.searchParams;
  const base = "/projects/acme%2Fapp";
  if (url.pathname === `${base}/events`) {
    const target = query.get("target_type") === "note" ? "Note" : "Issue";
    const events = model.events.filter((event) => event.target_type === target).sort((a, b) => b.id - a.id);
    const { body, headers } = paged(events, query, (event) => !event.hidden);
    return { status: 200, body: body.map(({ hidden: _hidden, ...event }) => event), headers };
  }
  if (url.pathname === `${base}/issues` && query.has("iids[]")) {
    const iids = new Set(query.getAll("iids[]").map(Number));
    return { status: 200, body: model.issues.filter((issue) => iids.has(issue.iid)), headers: {} };
  }
  if (url.pathname === `${base}/issues`) {
    const after = query.get("updated_after");
    const order = query.get("sort") === "desc" ? -1 : 1;
    const issues = model.issues
      .filter((issue) => after === null || Date.parse(issue.updated_at) >= Date.parse(after))
      .sort((a, b) => order * (Date.parse(a.updated_at) - Date.parse(b.updated_at)) || order * (a.id - b.id));
    return { status: 200, ...paged(issues, query) };
  }
  const labels = /^\/projects\/acme%2Fapp\/issues\/(\d+)\/resource_label_events$/.exec(url.pathname);
  if (labels) return { status: 200, ...paged(model.labels.get(Number(labels[1])) ?? [], query) };
  return { status: 404, body: { message: `404 ${path} is not in the model` }, headers: {} };
}

/** Starts the model's server, and gives its address and the paths of the requests it got. */
export async function serve(model: Model): Promise<{ api: string; seen: string[]; close: () => Promise<void> }> {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "/";
    seen.push(path);
    const { status, body, headers } = answer(model, path);
    response.sendDate = false;
    const date = model.now ? { date: new Date(model.now).toUTCString() } : {};
    response.writeHead(status, { "content-type": "application/json", ...date, ...headers });
    response.end(JSON.stringify(body));
    model.after?.(path);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return { api: `http://127.0.0.1:${port}`, seen, close: () => new Promise<void>((done) => server.close(() => done())) };
}

/** Runs one poll of the connector against the server, checks its answer, and gives it with the requests it made. */
export async function pollAt(
  connector: ConnectorDefinition,
  stand: { api: string; seen: string[] },
  cursor: string | null,
): Promise<PollAnswer & { requests: string[] }> {
  const from = stand.seen.length;
  const answer = await connector.poll!({ settings: { project: "acme/app", api: stand.api }, cursor, secrets: { GITLAB_TOKEN: "test-token" } });
  assert.deepEqual(checkAnswer("poll", answer), []);
  return { ...answer, requests: stand.seen.slice(from) };
}
