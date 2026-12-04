// A local proxy for story 9, which fakes a usage limit for the real claude. A real account cannot
// reach its limit on demand, so the member's claude talks to the API through this proxy, named by
// ANTHROPIC_BASE_URL. The proxy forwards each request to the API unchanged and streams each answer
// back.
//
// The first POST /v1/messages whose body holds the story's code word starts the limit, and story 9
// sets its reset 15 seconds later. Until the reset, the proxy answers each POST /v1/messages itself
// with the 429 that the API sends at a usage limit. Claude Code turns that answer's
// anthropic-ratelimit-unified-* headers into a rejected rate_limit_event, with the reset as
// resetsAt, and ends the turn. Under the Agent SDK, claude sends a second request with a session's
// first prompt, for the session's title, next to the turn's own request. Both hold the code word,
// so a proxy that rejected one request alone could reject the title and let the turn through.
//
// claude treats a base URL that is not Anthropic's as a third-party endpoint, so its requests
// through the proxy carry fewer tools than a direct session's, and no advisor tool. The proxy keeps
// two values of each POST /v1/messages body, its model and its output_config.effort, so the story
// can check what the requests asked the API for.
//
// The requests carry the caller's login. The proxy keeps no header and no other part of a body, and
// its lines name only the method, the path, the status and the ratelimit headers of the answers it
// made. It listens on 127.0.0.1 only, and closes after the story.

import { createServer, request as httpRequest, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { pipeline } from "node:stream";
import type { TestContext } from "node:test";

/** Headers about one connection, which the proxy does not pass on. */
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "host", "content-length"]);

/** One POST /v1/messages the proxy saw. */
export interface Message {
  /** When the proxy had the whole request, in milliseconds since the epoch. */
  at: number;
  /** Whether the proxy answered it with the usage limit instead of forwarding it. */
  rejected: boolean;
  /** The body's model, if it names one. */
  model?: string;
  /** The body's output_config.effort, if it has one. */
  effort?: string;
}

export interface LimitProxy {
  /** The address to give claude as ANTHROPIC_BASE_URL. */
  url: string;
  /** How many requests it answered with the usage limit, all before the reset. */
  rejected(): number;
  /** How many requests it forwarded to the API. */
  forwarded(): number;
  /** The reset it sent, in seconds since the epoch, once the limit started. */
  resetAt(): number | undefined;
  /** Each POST /v1/messages in the order the proxy had it. */
  messages(): Message[];
  /** One line per request: the method, the path, the status, and the ratelimit headers of each answer it made. */
  lines(): string[];
}

/**
 * Starts the proxy in front of upstream, by default the caller's ANTHROPIC_BASE_URL, as claude
 * would use it, or the API itself. The first POST /v1/messages whose body holds word starts a limit
 * with a reset resetInSeconds later, and the proxy rejects each POST /v1/messages until that reset.
 * It forwards every other request. The test's end closes it.
 */
export async function limitProxy(t: TestContext, word: string, resetInSeconds: number, upstream = process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"): Promise<LimitProxy> {
  const api = new URL(upstream);
  let rejected = 0;
  let forwarded = 0;
  let resetAt: number | undefined;
  const messages: Message[] = [];
  const lines: string[] = [];

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const path = (req.url ?? "/").split("?")[0]!;
      const isMessage = req.method === "POST" && path.endsWith("/v1/messages");
      if (isMessage && resetAt === undefined && body.includes(word)) resetAt = Math.floor(Date.now() / 1000) + resetInSeconds;
      const limited = isMessage && resetAt !== undefined && Date.now() < resetAt * 1000;
      if (isMessage) messages.push({ at: Date.now(), rejected: limited, ...modelAndEffort(body) });
      if (limited) {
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
        lines.push(`${req.method} ${path} 429 made by the proxy ${JSON.stringify(limit)}`);
        const retryAfter = Math.max(1, Math.ceil(resetAt! - Date.now() / 1000));
        res.writeHead(429, { "content-type": "application/json", "retry-after": String(retryAfter), ...limit });
        res.end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "This request would exceed your account's rate limit. Please try again later." } }));
        return;
      }
      forwarded++;
      const headers: OutgoingHttpHeaders = passed(req.headers);
      headers.host = api.host;
      headers["content-length"] = String(body.length);
      const send = api.protocol === "http:" ? httpRequest : httpsRequest;
      const out = send(
        { protocol: api.protocol, hostname: api.hostname, port: api.port || undefined, path: `${api.pathname.replace(/\/$/, "")}${req.url ?? "/"}`, method: req.method, headers },
        (answer) => {
          lines.push(`${req.method} ${path} ${answer.statusCode}`);
          res.writeHead(answer.statusCode ?? 502, passed(answer.headers));
          // An answer the API cuts short cuts claude's answer too, so claude sees an error, not a
          // hang or an answer that looks whole.
          pipeline(answer, res, (error) => {
            if (error) res.destroy();
          });
        },
      );
      out.on("error", (error: NodeJS.ErrnoException) => {
        lines.push(`${req.method} ${path} upstream ${error.code ?? "error"}`);
        if (res.headersSent || res.destroyed) res.destroy();
        else res.writeHead(502).end();
      });
      // When claude goes before its answer ends, the proxy stops its request to the API too.
      res.on("close", () => {
        if (!res.writableFinished) out.destroy();
      });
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
    resetAt: () => resetAt,
    messages: () => messages.map((m) => ({ ...m })),
    lines: () => [...lines],
  };
}

/** The model and the output_config.effort of a message's body, the only two values of a body the proxy keeps. */
function modelAndEffort(body: Buffer): { model?: string; effort?: string } {
  try {
    const parsed: unknown = JSON.parse(body.toString("utf8"));
    if (!parsed || typeof parsed !== "object") return {};
    const { model, output_config: config } = parsed as { model?: unknown; output_config?: { effort?: unknown } };
    return {
      ...(typeof model === "string" ? { model } : {}),
      ...(typeof config?.effort === "string" ? { effort: config.effort } : {}),
    };
  } catch {
    return {};
  }
}

/** The headers of a request or an answer without those about one connection. */
function passed(headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  return Object.fromEntries(Object.entries(headers).filter(([name, value]) => value !== undefined && !HOP.has(name)));
}
