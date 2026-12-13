// The replay server of a case (design 6.4): it answers the program's requests from the case's
// exchanges, on 127.0.0.1, and keeps each request with its body.

import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Exchange } from "./cases.js";
import { bodyProblem } from "./checks.js";

/** The status the server answers to a request the case lacks. */
const UNKNOWN_STATUS = 599;

/** A request the program made. */
export interface SentRequest {
  method: string;
  path: string;
  body: string;
}

/** A running replay server. */
export interface Replay {
  /** Its address, such as http://127.0.0.1:50123, which the case's settings.api becomes. */
  url: string;
  /** Starts a run of a case: each exchange is unused again, and no request is kept. */
  load(exchanges: Exchange[]): void;
  /** The requests of the run so far, in the order they came. */
  requests(): SentRequest[];
  /**
   * The problems of the run so far, one sentence each: a request the case lacks, a request body
   * other than its exchange's, and each exchange no request used.
   */
  problems(): string[];
  close(): Promise<void>;
}

const describeExchange = (exchange: Exchange) => `${exchange.request.method} ${exchange.request.path}`;

/**
 * Starts a replay server on 127.0.0.1 and a port the system picks. Each request gets the first
 * unused exchange with the same method and path, its query included, and the exchange's status,
 * headers and body: JSON for body, text for bodyText. A request the case lacks gets 599.
 */
export async function startReplay(): Promise<Replay> {
  let exchanges: Exchange[] = [];
  let used: boolean[] = [];
  let sent: SentRequest[] = [];
  let found: string[] = [];

  function answer(request: IncomingMessage, response: ServerResponse, body: string): void {
    const method = (request.method ?? "").toUpperCase();
    const path = request.url ?? "";
    sent.push({ method, path, body });
    const at = exchanges.findIndex((exchange, index) => !used[index] && exchange.request.method === method && exchange.request.path === path);
    if (at === -1) {
      found.push(`The connector sent ${method} ${path}, which the recording lacks. The kit answered ${UNKNOWN_STATUS}.`);
      response.writeHead(UNKNOWN_STATUS, { "content-type": "text/plain" });
      response.end(`The recording has no exchange for ${method} ${path}.`);
      return;
    }
    used[at] = true;
    const exchange = exchanges[at];
    const problem = bodyProblem(exchange, body);
    if (problem) found.push(`The connector sent ${method} ${path} with the body ${problem}.`);
    const { status, headers } = exchange.response;
    if (exchange.response.bodyText !== undefined) {
      response.writeHead(status, { "content-type": "text/plain", ...headers });
      response.end(exchange.response.bodyText);
    } else if (exchange.response.body !== undefined) {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(exchange.response.body));
    } else {
      response.writeHead(status, headers);
      response.end();
    }
  }

  const server = createServer((request, response) => {
    // An answer carries no Date of the clock, so a run of the kit does not depend on it. A Date
    // the recording gives still goes in the exchange's headers.
    response.sendDate = false;
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => answer(request, response, Buffer.concat(chunks).toString("utf8")));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    load(list) {
      exchanges = list;
      used = list.map(() => false);
      sent = [];
      found = [];
    },
    requests: () => [...sent],
    problems: () => [
      ...found,
      ...exchanges.filter((_, index) => !used[index]).map((exchange) => `The exchange ${describeExchange(exchange)} of the recording was never requested.`),
    ],
    close() {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
