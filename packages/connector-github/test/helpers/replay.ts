// A local server that answers from a recording's exchanges, as the conformance kit's does (design
// 6.4). It answers each request with the first unused exchange of the same method and path, and
// keeps every request it gets. A request the recording lacks gets a 404 and is kept as unmatched.
// Like the kit's, its answers carry no Date header, so no test depends on the clock.

import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface Exchange {
  request: { method: string; path: string; body?: unknown };
  response: { status: number; body?: unknown; headers?: Record<string, string> };
}

/** One request the server got. */
export interface Seen {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  matched: boolean;
}

export interface Replay {
  /** The server's address, to give the connector as settings.api. */
  api: string;
  seen: Seen[];
  close(): Promise<void>;
}

/** Starts a server on a free port of 127.0.0.1 that answers from the exchanges. */
export async function replay(exchanges: Exchange[]): Promise<Replay> {
  const unused = [...exchanges];
  const seen: Seen[] = [];
  const server = createServer((request, response) => {
    response.sendDate = false;
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const method = request.method ?? "";
      const path = request.url ?? "";
      const at = unused.findIndex((one) => one.request.method === method && one.request.path === path);
      seen.push({ method, path, headers: request.headers, body: Buffer.concat(chunks).toString("utf8"), matched: at >= 0 });
      if (at < 0) {
        response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ message: `${method} ${path} is not in the recording.` }));
        return;
      }
      const [{ response: answer }] = unused.splice(at, 1);
      response.writeHead(answer.status, { "content-type": "application/json", ...answer.headers });
      response.end(answer.body === undefined ? "" : JSON.stringify(answer.body));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    api: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise((done) => server.close(() => done())),
  };
}
