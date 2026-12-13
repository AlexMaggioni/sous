// A small stand-in for the ClickUp API in the tests: it answers each request from a list of
// exchanges, as the conformance kit's server does, and keeps each request it gets.

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

export interface Exchange {
  request: { method: string; path: string; body?: unknown };
  response: { status: number; body: unknown };
}

/** One request the server got. */
export interface Seen {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: string;
}

export interface Replay {
  /** The address to give the connector as settings.api. */
  api: string;
  /** Each request the server got, in order. */
  seen: Seen[];
  /** The requests no exchange answered. */
  unmatched: Seen[];
  close(): Promise<void>;
}

/**
 * Starts a server on a free port of 127.0.0.1. Each request gets the first unused exchange of the
 * same method and path, query included. A request with no such exchange gets a 404 and goes into
 * `unmatched`.
 */
export async function replay(exchanges: Exchange[]): Promise<Replay> {
  const unused = [...exchanges];
  const seen: Seen[] = [];
  const unmatched: Seen[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const got: Seen = { method: request.method ?? "", path: request.url ?? "", headers: request.headers, body: Buffer.concat(chunks).toString("utf8") };
      seen.push(got);
      const at = unused.findIndex((exchange) => exchange.request.method === got.method && exchange.request.path === got.path);
      if (at < 0) {
        unmatched.push(got);
        response.writeHead(404, { "content-type": "application/json" });
        response.end(JSON.stringify({ err: "Route not found", ECODE: "APP_001" }));
        return;
      }
      const [exchange] = unused.splice(at, 1);
      response.writeHead(exchange!.response.status, { "content-type": "application/json" });
      response.end(JSON.stringify(exchange!.response.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    api: `http://127.0.0.1:${port}`,
    seen,
    unmatched,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

/** A case of the package's recordings folder, with the keys the tests read. */
export interface Recording {
  verb: "poll" | "receive" | "report";
  settings: Record<string, unknown>;
  secrets: Record<string, string>;
  cursor?: null | { from: string };
  exchanges?: Exchange[];
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  request?: Record<string, unknown>;
  expect?: { deliveries: { id: string; kind: string; item?: string }[]; cursor?: string; accept?: boolean };
}

/** A case of the package's recordings folder. */
export function recording(file: string): Recording {
  return JSON.parse(readFileSync(new URL(`../../recordings/${file}`, import.meta.url), "utf8")) as Recording;
}

/** The hex HMAC SHA-256 of a body, keyed by a secret, as ClickUp puts it in X-Signature. */
export function sign(body: Buffer | string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/** The ISO time of a time in milliseconds, as ClickUp gives it in text. */
export function iso(ms: string | number): string {
  return new Date(Number(ms)).toISOString();
}
