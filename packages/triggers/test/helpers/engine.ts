// A small stand-in for the engine's server, on loopback: it takes POST /api/v1/runs, answers
// GET /api/v1/runs/<id> and GET /api/v1/runs/<id>/events?after=<n>, and takes
// POST /api/v1/notifications, as the triggers part calls them through the sdk client. Each test
// sets how it answers a start, a run's status, results and events, and reads back each start it
// took, each notification and each call it got.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { EventView, NotificationRequest, ResultView, Started, WorkflowStart } from "@sous-run/sdk";

/** How the stand-in answers one start: a status and a JSON body, now or after a promise. */
export type StartAnswer = { status: number; json: unknown } | Promise<{ status: number; json: unknown }>;

/**
 * The answer of POST /runs for a run that waits for a slot, in the shape the engine sends: the sdk's
 * Started, with `queued` set. The engine sends no `status` field.
 */
export function queuedAnswer(id: string, ahead = 0): { status: number; json: Started } {
  return { status: 201, json: { id, queued: { ahead } } };
}

export interface FakeEngine {
  url: string;
  token: string;
  /** Each start the stand-in took, in the order the requests came. */
  starts: WorkflowStart[];
  /** Answers each start. Left as it is, a new run `run-<n>`, with n from 1. */
  answer: (start: WorkflowStart, index: number) => StartAnswer;
  /** The status GET /runs/<id> gives for a run. A run not here is gone, a 404. */
  statuses: Map<string, string>;
  /** Each notification the stand-in took, in order. */
  notifications: NotificationRequest[];
  /** The named results GET /runs/<id> gives for a run (design 8.5), as a list. A run not here gives none. */
  results: Map<string, ResultView[]>;
  /**
   * The events of a run, each with its seq. GET /runs/<id>/events?after=<n> gives those whose seq
   * is above n. A run with no status here is gone, a 404, as for GET /runs/<id>.
   */
  events: Map<string, Array<EventView | { seq: number; at: string; frame: string; kind: "status"; status: string; reason?: string }>>;
  /** Each call the stand-in took, as "<method> <path and query>", in order. */
  calls: string[];
  /** Left out, GET /runs/<id> answers at once. Set, it answers once this promise settles. */
  beforeStatus?: () => Promise<void>;
  /** The runs whose status GET /runs/<id> cannot give: it answers 500 for them. */
  unreadable: Set<string>;
  close(): Promise<void>;
}

/** Reads a request's body as JSON. */
async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function send(response: ServerResponse, status: number, json: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(json));
}

/** Starts the stand-in on a free port of 127.0.0.1. */
export async function fakeEngine(): Promise<FakeEngine> {
  const engine: FakeEngine = {
    url: "",
    token: "test-token",
    starts: [],
    answer: (_start, index) => ({ status: 201, json: { id: `run-${index + 1}` } }),
    statuses: new Map(),
    notifications: [],
    unreadable: new Set(),
    results: new Map(),
    events: new Map(),
    calls: [],
    close: async () => {},
  };
  const server = createServer((request, response) => {
    void (async () => {
      if (request.headers.authorization !== `Bearer ${engine.token}`) return send(response, 401, { error: "The token is wrong." });
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      engine.calls.push(`${request.method} ${url.pathname}${url.search}`);
      if (request.method === "POST" && url.pathname === "/api/v1/runs") {
        const start = (await bodyOf(request)) as WorkflowStart;
        const index = engine.starts.push(start) - 1;
        const { status, json } = await engine.answer(start, index);
        return send(response, status, json);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/notifications") {
        engine.notifications.push((await bodyOf(request)) as NotificationRequest);
        return send(response, 200, { sent: true });
      }
      const run = /^\/api\/v1\/runs\/([^/]+)(\/events)?$/.exec(url.pathname);
      if (request.method === "GET" && run) {
        const id = decodeURIComponent(run[1]!);
        await engine.beforeStatus?.();
        if (engine.unreadable.has(id)) return send(response, 500, { error: `The status of ${id} does not read.` });
        const status = engine.statuses.get(id);
        if (status === undefined) return send(response, 404, { error: `There is no run ${id}.` });
        if (run[2]) {
          const after = Number(url.searchParams.get("after") ?? 0);
          return send(response, 200, (engine.events.get(id) ?? []).filter((event) => event.seq > after));
        }
        const results = engine.results.get(id);
        return send(response, 200, { id, status, ...(results ? { results } : {}) });
      }
      send(response, 404, { error: "No such call." });
    })();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  engine.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  engine.close = () =>
    new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
  return engine;
}
