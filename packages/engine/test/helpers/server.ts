// A real server on port 0 for the tests of the API, on a world's home: the SDK's client with the
// token of server.json, and a raw call that sends any header, as a page of another site could. The
// server stops when the test ends. SOUS_NOTIFY_LOG and SOUS_JOIN_LOG point into the world's folder,
// so no test shows a notification or opens a terminal.

import { request, type IncomingHttpHeaders } from "node:http";
import { join } from "node:path";
import { createClient, type Client } from "@sous-run/sdk";
import { serve, type Served, type ServeOptions } from "../../src/server.js";
import type { World } from "./world.js";

/** What a raw call got. */
export interface Raw {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
}

/** What a raw call sends. Left out, a GET with no header. */
export interface RawOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** A server of a test. */
export interface TestServer extends Served {
  /** The SDK's client, with the server's token. */
  client: Client;
  /** Sends one request to `path` with exactly these headers, and a Host header of the server's own unless they give one. */
  raw(path: string, options?: RawOptions): Promise<Raw>;
  /** The file SOUS_NOTIFY_LOG names. */
  notifyLog: string;
  /** The file SOUS_JOIN_LOG names. */
  joinLog: string;
}

/** Sends one request to `url` with these headers, and the length of its body, and gives what came back. */
export function rawCall(url: string, options: RawOptions = {}): Promise<Raw> {
  return new Promise((resolve, reject) => {
    // Node sends a DELETE's body with no length unless it is given, and the server could not read it.
    const length = options.body === undefined ? {} : { "content-length": String(Buffer.byteLength(options.body)) };
    const sent = request(url, { method: options.method ?? "GET", headers: { ...length, ...options.headers } }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") }));
      response.on("error", reject);
    });
    sent.on("error", reject);
    sent.end(options.body);
  });
}

/** Starts a server on the world's home, on a free port, that looks every `every` ms (a minute unless the test says). */
export async function server(t: { after(fn: () => unknown): void }, w: World, options: Omit<ServeOptions, "home"> = {}): Promise<TestServer> {
  const notifyLog = join(w.dir, "notify.log");
  const joinLog = join(w.dir, "join.log");
  process.env.SOUS_NOTIFY_LOG = notifyLog;
  process.env.SOUS_JOIN_LOG = joinLog;
  const served = await serve({ home: w.home, port: 0, every: 60_000, ...options });
  t.after(() => served.stop());
  return {
    ...served,
    client: createClient({ url: served.url, token: served.token }),
    raw: (path, raw) => rawCall(`${served.url}${path}`, raw),
    notifyLog,
    joinLog,
  };
}
