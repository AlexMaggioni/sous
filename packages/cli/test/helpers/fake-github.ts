// A fake of the few GitHub REST endpoints the github-pr source reads: /user, the list of a
// repository's pull requests and one pull request. It answers as a fetch for the unit tests and
// as a local HTTP server for the tests that run the source through sous.

import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";

export interface FakePull {
  id: number;
  number: number;
  state: "open" | "closed";
  draft: boolean;
  title: string;
  body: string | null;
  html_url: string;
  user: { login: string; type: string };
  author_association: string;
  labels: Array<{ name: string }>;
  assignees: Array<{ login: string }>;
  requested_reviewers: Array<{ login: string }>;
  requested_teams: Array<{ slug: string }>;
  head: { sha: string; ref: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string } };
  created_at: string;
  updated_at: string;
  merged_at: string | null;
}

export interface FakeGithub {
  pulls: FakePull[];
  /** The time the fake answers in its Date header, and stamps on a change. */
  clock: Date;
  /** Every path asked for, in order, with the If-None-Match it sent. */
  calls: Array<{ path: string; etag?: string }>;
  /** Calls left in the rate limit, which the headers report. */
  remaining: number;
  /** The token the fake takes. Any other gets 401. */
  token: string;
  /** Make a pull request at the fake's time, and give it. */
  add(id: number, over?: Partial<FakePull>): FakePull;
  /** Change a pull request now, which moves its update time. */
  change(id: number, change: Partial<FakePull>): FakePull;
  /** Move the clock on. */
  tick(ms: number): void;
  fetch: typeof fetch;
  /** Serve the fake on 127.0.0.1. Gives its base URL and a close. */
  listen(): Promise<{ url: string; close(): Promise<void> }>;
}

const REPO = "acme/api";

export function fakeGithub(start = new Date("2026-11-20T10:00:00Z")): FakeGithub {
  const fake: FakeGithub = {
    pulls: [],
    clock: new Date(start),
    calls: [],
    remaining: 4000,
    token: "ghp_test",
    add(id, over = {}) {
      const at = fake.clock.toISOString();
      const number = id - 1000;
      const pull: FakePull = {
        id,
        number,
        state: "open",
        draft: false,
        title: `Pull ${number}`,
        body: `The body of ${number}`,
        html_url: `https://github.com/${REPO}/pull/${number}`,
        user: { login: "bob", type: "User" },
        author_association: "MEMBER",
        labels: [],
        assignees: [],
        requested_reviewers: [],
        requested_teams: [],
        head: { sha: createHash("sha1").update(`${id}-0`).digest("hex"), ref: `branch-${number}`, repo: { full_name: REPO } },
        base: { ref: "main", repo: { full_name: REPO } },
        created_at: at,
        updated_at: at,
        merged_at: null,
        ...over,
      };
      fake.pulls.push(pull);
      return pull;
    },
    change(id, change) {
      const pull = fake.pulls.find((each) => each.id === id);
      if (!pull) throw new Error(`the fake has no pull request ${id}`);
      Object.assign(pull, change, { updated_at: fake.clock.toISOString() });
      return pull;
    },
    tick(ms) {
      fake.clock = new Date(fake.clock.getTime() + ms);
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const headers = new Headers(init?.headers);
      const answer = handle(fake, url.pathname + url.search, headers.get("authorization") ?? "", headers.get("if-none-match") ?? undefined);
      return new Response(answer.status === 304 ? null : JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
    }) as typeof fetch,
    async listen() {
      const server: Server = createServer((request, response) => {
        const answer = handle(fake, request.url ?? "/", String(request.headers.authorization ?? ""), request.headers["if-none-match"] as string | undefined);
        response.writeHead(answer.status, answer.headers);
        response.end(answer.status === 304 ? undefined : JSON.stringify(answer.body));
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("the fake has no port");
      return { url: `http://127.0.0.1:${address.port}`, close: () => new Promise((done) => server.close(() => done())) };
    },
  };
  return fake;
}

function handle(fake: FakeGithub, path: string, authorization: string, etag: string | undefined): { status: number; headers: Record<string, string>; body?: unknown } {
  fake.calls.push({ path, ...(etag ? { etag } : {}) });
  const reset = Math.floor(fake.clock.getTime() / 1000) + 1800;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    date: fake.clock.toUTCString(),
    "x-ratelimit-remaining": String(fake.remaining),
    "x-ratelimit-reset": String(reset),
  };
  if (authorization !== `Bearer ${fake.token}`) return { status: 401, headers, body: { message: "Bad credentials" } };
  const url = new URL(path, "https://api.github.test");
  if (url.pathname === "/user") return { status: 200, headers, body: { login: "me-login", type: "User" } };
  if (url.pathname === `/repos/${REPO}`) return { status: 200, headers, body: { full_name: REPO } };
  const one = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(url.pathname);
  if (one) {
    const pull = one[1] === REPO ? fake.pulls.find((each) => each.number === Number(one[2])) : undefined;
    return pull ? { status: 200, headers, body: pull } : { status: 404, headers, body: { message: "Not Found" } };
  }
  const many = /^\/repos\/([^/]+\/[^/]+)\/pulls$/.exec(url.pathname);
  if (!many || many[1] !== REPO) return { status: 404, headers, body: { message: "Not Found" } };
  const state = url.searchParams.get("state") ?? "open";
  const base = url.searchParams.get("base");
  let pulls = fake.pulls.filter((pull) => (state === "all" || pull.state === state) && (!base || pull.base.ref === base));
  pulls = url.searchParams.get("sort") === "updated" ? [...pulls].sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id) : [...pulls].sort((a, b) => b.id - a.id);
  const perPage = Number(url.searchParams.get("per_page") ?? 30);
  const page = Number(url.searchParams.get("page") ?? 1);
  const slice = pulls.slice((page - 1) * perPage, page * perPage);
  const tag = `W/"${createHash("sha1").update(JSON.stringify(slice)).digest("hex").slice(0, 12)}"`;
  headers.etag = tag;
  if (etag === tag) return { status: 304, headers };
  if (page * perPage < pulls.length) {
    const next = new URL(url.href);
    next.searchParams.set("page", String(page + 1));
    headers.link = `<${next.href}>; rel="next"`;
  }
  return { status: 200, headers, body: slice };
}
