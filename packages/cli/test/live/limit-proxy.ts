// A local proxy for story 9, which places a usage limit on the real claude. A real account cannot
// reach its limit on demand, so the member's claude talks to the API through this proxy, named by
// ANTHROPIC_BASE_URL. The proxy forwards each request to the API unchanged and streams each answer
// back. The first POST /v1/messages whose body holds the story's code word starts the limit. From
// that request until the reset, a few seconds ahead, the proxy answers each POST /v1/messages with
// the 429 the API sends at a usage limit, as the API does. Claude Code turns that answer's
// anthropic-ratelimit-unified-* headers into its rate_limit_event, rejected, with the reset as
// resetsAt, as it does at a real limit. Under the Agent SDK it sends a rejected request once more
// at once, so a proxy that rejected one request alone would let the second through.
//
// The requests carry the caller's login. The proxy keeps no header and no body after it forwards
// them, and its lines name only the method, the path, the status and the ratelimit headers of the
// answers it placed. It listens on 127.0.0.1 only, and closes after the story.

import { createServer, request as httpRequest, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

/** The API the proxy forwards to: the caller's ANTHROPIC_BASE_URL, as claude would use it, or the API itself. */
const UPSTREAM = new URL(process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com");

/** Headers about one connection, which the proxy does not pass on. */
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "host", "content-length"]);

export interface LimitProxy {
  /** The address to give claude as ANTHROPIC_BASE_URL. */
  url: string;
  /** How many requests it answered with the usage limit, all before the reset. */
  rejected(): number;
  /** How many requests it forwarded to the API. */
  forwarded(): number;
  /** How many POST /v1/messages it forwarded after the reset. */
  forwardedAfterReset(): number;
  /** The reset it sent, in seconds since the epoch, once the limit started. */
  resetAt(): number | undefined;
  /** One line per request: the method, the path, the status, and the ratelimit headers of each placed answer. */
  lines(): string[];
}

/**
 * Starts the proxy. The first POST /v1/messages whose body holds word starts a limit with a reset
 * resetInSeconds ahead, and the proxy rejects each POST /v1/messages until that reset. It forwards
 * every other request. The test's end closes it.
 */
export async function limitProxy(t: TestContext, word: string, resetInSeconds: number): Promise<LimitProxy> {
  let rejected = 0;
  let forwarded = 0;
  let forwardedAfterReset = 0;
  let resetAt: number | undefined;
  const lines: string[] = [];

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const path = (req.url ?? "/").split("?")[0]!;
      const messages = req.method === "POST" && path.endsWith("/v1/messages");
      if (messages && resetAt === undefined && body.includes(word)) resetAt = Math.floor(Date.now() / 1000) + resetInSeconds;
      if (messages && resetAt !== undefined && Date.now() < resetAt * 1000) {
        rejected++;
        const limit = {
          "anthropic-ratelimit-unified-status": "rejected",
          "anthropic-ratelimit-unified-reset": String(resetAt),
          "anthropic-ratelimit-unified-representative-claim": "five_hour",
          "anthropic-ratelimit-unified-5h-status": "rejected",
          "anthropic-ratelimit-unified-5h-reset": String(resetAt),
          "anthropic-ratelimit-unified-5h-utilization": "1",
          "anthropic-ratelimit-unified-overage-status": "rejected",
        };
        lines.push(`${req.method} ${path} 429 placed ${JSON.stringify(limit)}`);
        const retryAfter = Math.max(1, Math.ceil(resetAt - Date.now() / 1000));
        res.writeHead(429, { "content-type": "application/json", "retry-after": String(retryAfter), ...limit });
        res.end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "This request would exceed your account's rate limit. Please try again later." } }));
        return;
      }
      forwarded++;
      if (messages && resetAt !== undefined) forwardedAfterReset++;
      const headers: OutgoingHttpHeaders = passed(req.headers);
      headers.host = UPSTREAM.host;
      headers["content-length"] = String(body.length);
      const send = UPSTREAM.protocol === "http:" ? httpRequest : httpsRequest;
      const out = send(
        { protocol: UPSTREAM.protocol, hostname: UPSTREAM.hostname, port: UPSTREAM.port || undefined, path: `${UPSTREAM.pathname.replace(/\/$/, "")}${req.url ?? "/"}`, method: req.method, headers },
        (answer) => {
          lines.push(`${req.method} ${path} ${answer.statusCode}`);
          res.writeHead(answer.statusCode ?? 502, passed(answer.headers));
          answer.pipe(res);
        },
      );
      out.on("error", (error: NodeJS.ErrnoException) => {
        lines.push(`${req.method} ${path} upstream ${error.code ?? "error"}`);
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      res.on("close", () => out.destroy());
      out.end(body);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(
    () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    rejected: () => rejected,
    forwarded: () => forwarded,
    forwardedAfterReset: () => forwardedAfterReset,
    resetAt: () => resetAt,
    lines: () => [...lines],
  };
}

/** The headers of a request or an answer without those about one connection. */
function passed(headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  return Object.fromEntries(Object.entries(headers).filter(([name, value]) => value !== undefined && !HOP.has(name)));
}
