// A stand-in for Linear's API in the tests: a local server that answers each request with the first
// unused exchange of the same method and path, and keeps every request it gets.

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

export interface Exchange {
  request: { method: string; path: string; body?: unknown };
  response: { status: number; body: unknown };
}

export interface Seen {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface Replay {
  /** The address to give as settings.api. */
  api: string;
  /** Each request the server got, in order. */
  requests: Seen[];
  close(): Promise<void>;
}

/** Starts the server on a free port of 127.0.0.1. A request no exchange answers gets a 404. */
export async function startReplay(exchanges: Exchange[]): Promise<Replay> {
  const used = new Set<number>();
  const requests: Seen[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const seen: Seen = { method: req.method ?? "", path: req.url ?? "", headers: req.headers, body: text === "" ? undefined : JSON.parse(text) };
      requests.push(seen);
      const index = exchanges.findIndex((exchange, i) => !used.has(i) && exchange.request.method === seen.method && exchange.request.path === seen.path);
      if (index === -1) {
        res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ message: "No exchange answers this request." }));
        return;
      }
      used.add(index);
      const { status, body } = exchanges[index]!.response;
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    api: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** One case of the package's recordings folder, as JSON. */
// The cases differ by verb, and each test reads the parts it needs.
export function loadCase(file: string): any {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../../recordings/${file}`, import.meta.url)), "utf8"));
}

/** The hex HMAC-SHA256 of the body, keyed by the secret, as Linear signs a webhook. */
export function sign(body: Buffer | string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/** The parts of each delivery that the recordings' expect lists give. */
export function idsOf(deliveries: { id: string; kind: string; item?: string }[]): { id: string; kind: string; item?: string }[] {
  return deliveries.map(({ id, kind, item }) => ({ id, kind, item }));
}
