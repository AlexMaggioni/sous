// Reads the recordings and answers fetch from a case's exchanges, as the kit's replay server does:
// each request takes the first unused exchange of the same method and path, and a request the case
// lacks fails.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The address the tests give the connector in settings.api. */
export const API = "http://jira.test";

export interface Exchange {
  request: { method: string; path: string; body?: unknown };
  response: { status: number; body?: unknown };
}

/** One case of recordings/, as design 6.4 writes it. */
export interface Case {
  verb: string;
  settings: Record<string, unknown>;
  secrets: Record<string, string>;
  cursor?: string | null | { from: string };
  exchanges?: Exchange[];
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  request?: Record<string, unknown>;
  expect?: { deliveries?: { id: string; kind: string; item?: string }[]; cursor?: string; accept?: boolean };
}

/** A case of the package's recordings folder, by its file name. */
export function recording(file: string): Case {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../../recordings/${file}`, import.meta.url)), "utf8")) as Case;
}

/** A request the connector made. */
export interface Sent {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Answers fetch from the exchanges until the returned function is called, which puts fetch back
 * and gives the requests made, in order. A request with no exchange left rejects.
 */
export function replay(exchanges: Exchange[]): { sent: Sent[]; unused: () => Exchange[]; restore: () => void } {
  const original = globalThis.fetch;
  const left = [...exchanges];
  const sent: Sent[] = [];
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = `${url.pathname}${url.search}`;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    sent.push({ method, path, headers, body });
    const at = left.findIndex((exchange) => exchange.request.method === method && exchange.request.path === path);
    if (at < 0) throw new Error(`The recording has no exchange for ${method} ${path}.`);
    const [exchange] = left.splice(at, 1);
    return new Response(exchange.response.body === undefined ? null : JSON.stringify(exchange.response.body), {
      status: exchange.response.status,
      headers: { "content-type": "application/json" },
    });
  };
  return { sent, unused: () => left, restore: () => void (globalThis.fetch = original) };
}

/** A case's settings, with the replay's address. */
export function settingsOf(file: string): Record<string, unknown> {
  return { ...recording(file).settings, api: API };
}
