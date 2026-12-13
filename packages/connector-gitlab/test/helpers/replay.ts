// A local stand-in for GitLab that answers from a recording's exchanges, as the kit's server of
// design 6.4 does, with no Date header, and keeps each request it gets.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface Exchange {
  request: { method: string; path: string; body?: unknown };
  response: { status: number; body: unknown; headers?: Record<string, string> };
}

/** One case file of recordings/, as design 6.4 writes it. */
export interface Case {
  verb: string;
  settings: Record<string, unknown>;
  secrets: Record<string, string>;
  cursor?: string | null | { from: string };
  exchanges?: Exchange[];
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  prove?: { secret: string; header: string };
  request?: Record<string, unknown>;
  expect?: { deliveries?: { id: string; kind: string; item?: string }[]; cursor?: string; accept?: boolean };
}

/** A request the stand-in got. */
export interface Seen {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** The case of a file of recordings/. */
export function recording(file: string): Case {
  return JSON.parse(readFileSync(new URL(`../../recordings/${file}`, import.meta.url), "utf8")) as Case;
}

/**
 * Starts the stand-in on a free port of 127.0.0.1. It answers each request with the first unused
 * exchange of the same method and path, query included, with its headers, and a request the
 * exchanges lack with 404.
 */
export async function replay(exchanges: Exchange[]): Promise<{ api: string; seen: Seen[]; close: () => Promise<void> }> {
  const unused = [...exchanges];
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const method = request.method ?? "GET";
      const path = request.url ?? "/";
      seen.push({ method, path, headers: request.headers, body: Buffer.concat(chunks).toString("utf8") });
      const at = unused.findIndex((exchange) => exchange.request.method === method && exchange.request.path === path);
      const exchange = at === -1 ? undefined : unused.splice(at, 1)[0];
      const status = exchange?.response.status ?? 404;
      const body = exchange ? exchange.response.body : { message: `404 ${method} ${path} is not in the recording` };
      response.sendDate = false;
      response.writeHead(status, { "content-type": "application/json", ...exchange?.response.headers });
      response.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    api: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
