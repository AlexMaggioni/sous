// sous serve: the built page from a view folder, its assets with their types and cache, and the
// JSON under /api. Most tests run serve() in this process on a temporary home and view folder, and
// stop it with its signal. The tests of a plain sous serve start the command in a world, with the
// page pnpm build makes.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { ensureHome, homePaths, VERSION, type HomePaths } from "../src/home.js";
import { serve } from "../src/serve.js";
import { createRun, runPaths } from "../src/store.js";
import { teamOfNames } from "../src/workflow.js";
import { world } from "./helpers/world.js";

const CSP = "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const IMMUTABLE = "public, max-age=31536000, immutable";
const INDEX = '<!doctype html><html><head><script type="module" src="/assets/index-abc.js"></script></head><body><div id="root"></div></body></html>';

interface Served {
  port: number;
  dir: string;
  home: HomePaths;
}

/** What the server answered. */
interface Got {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/**
 * Starts serve() on port 0 with a temporary home and, when `index` is true, a view folder with an
 * index.html, assets of each kind and a favicon.svg. The server stops, and its promise must give 0,
 * when the test ends.
 */
async function served(t: { after(fn: () => Promise<void> | void): void }, options: { index?: boolean } = {}): Promise<Served> {
  const dir = mkdtempSync(join(tmpdir(), "sous-serve-page-"));
  const home = ensureHome(homePaths(join(dir, "home")));
  const view = join(dir, "view");
  mkdirSync(join(view, "assets"), { recursive: true });
  if (options.index ?? true) writeFileSync(join(view, "index.html"), INDEX);
  writeFileSync(join(view, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  writeFileSync(join(view, "assets", "a.js"), "export const a = 1;");
  writeFileSync(join(view, "assets", "a.css"), "body { margin: 0 }");
  writeFileSync(join(view, "assets", "a.woff2"), Buffer.from([0x77, 0x4f, 0x46, 0x32]));
  writeFileSync(join(view, "assets", "a.woff"), Buffer.from([0x77, 0x4f, 0x46, 0x46]));
  writeFileSync(join(view, "assets", "x.exe"), "MZ");
  const controller = new AbortController();
  let address: (port: number) => void = () => {};
  const listening = new Promise<number>((resolve) => (address = resolve));
  const lines: string[] = [];
  const io = {
    out(text: string) {
      lines.push(text);
      const port = /127\.0\.0\.1:(\d+)/.exec(text);
      if (port) address(Number(port[1]));
    },
    err(text: string) {
      lines.push(text);
    },
  };
  const done = serve(home, { port: 0, open: false, cwd: dir, view, signal: controller.signal }, async () => ({ code: 0, out: "", err: "" }), io);
  t.after(async () => {
    controller.abort();
    const ended = await Promise.race([done, wait(5000, "still serving", { ref: false })]);
    rmSync(dir, { recursive: true, force: true });
    assert.equal(ended, 0, `serve() did not end when its signal aborted.\n${lines.join("\n")}`);
  });
  return { port: await listening, dir, home };
}

/** Sends a request with the target `path` exactly as written, which fetch would resolve first. */
function ask(port: number, path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Got> {
  return new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port, path, method: options.method ?? "GET", headers: { host: `127.0.0.1:${port}`, ...options.headers } }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    sent.on("error", reject);
    sent.end(options.body);
  });
}

/** The headers every answer keeps. */
function safe(got: Got, path: string): void {
  assert.equal(got.headers["content-security-policy"], CSP, `${path} has the CSP`);
  assert.equal(got.headers["x-content-type-options"], "nosniff", `${path} has nosniff`);
  assert.equal(got.headers["x-frame-options"], "DENY", `${path} has DENY`);
  assert.equal(got.headers["referrer-policy"], "no-referrer", `${path} has no-referrer`);
}

/** A running run in the home, so the JSON has one to show. */
function makeRun(home: HomePaths, id: string, projectDir: string): void {
  const { team } = teamOfNames(["builder"]);
  assert.ok(team);
  createRun(runPaths(home, id), {
    id,
    status: "running",
    createdAt: "2026-12-05T10:00:00.000Z",
    pid: process.pid,
    projectDir,
    folder: projectDir,
    place: "folder",
    inputs: {},
    brief: "Add a CSV export to the invoices page.",
    team,
    agents: { builder: { program: "claude" } },
  });
}

test("the assets answer with their types and the immutable cache", async (t) => {
  const { port } = await served(t);
  const types: Record<string, string> = {
    "a.js": "text/javascript; charset=utf-8",
    "a.css": "text/css; charset=utf-8",
    "a.woff2": "font/woff2",
    "a.woff": "font/woff",
  };
  for (const [name, type] of Object.entries(types)) {
    const got = await ask(port, `/assets/${name}`);
    assert.equal(got.status, 200, name);
    assert.equal(got.headers["content-type"], type, name);
    assert.equal(got.headers["cache-control"], IMMUTABLE, name);
    safe(got, name);
  }
  assert.equal((await ask(port, "/assets/a.js")).body, "export const a = 1;");
});

test("an asset of another type, a name with .., or a name outside the safe letters answers 404", async (t) => {
  const { port } = await served(t);
  for (const path of ["/assets/x.exe", "/assets/a..js", "/assets/..%2Fa.js", "/assets/a%20b.js", "/assets/a%24.js", "/assets/nope.js"]) {
    const got = await ask(port, path);
    assert.equal(got.status, 404, path);
    safe(got, path);
  }
});

test("a file at the top of the view folder answers by its name, and /favicon.ico answers 204", async (t) => {
  const { port } = await served(t);
  const icon = await ask(port, "/favicon.svg");
  assert.equal(icon.status, 200);
  assert.equal(icon.headers["content-type"], "image/svg+xml");
  assert.equal(icon.headers["cache-control"], "no-store");
  assert.equal(icon.body, "<svg xmlns='http://www.w3.org/2000/svg'/>");
  const ico = await ask(port, "/favicon.ico");
  assert.equal(ico.status, 204);
  safe(ico, "/favicon.ico");
});

test("any other path answers index.html with no-store", async (t) => {
  const { port } = await served(t);
  for (const path of ["/", "/runs/x/y", "/runs/r-7k2m", "/workflows", "/nowhere/at/all"]) {
    const got = await ask(port, path);
    assert.equal(got.status, 200, path);
    assert.equal(got.headers["content-type"], "text/html; charset=utf-8", path);
    assert.equal(got.headers["cache-control"], "no-store", path);
    assert.equal(got.body, INDEX, path);
    safe(got, path);
  }
});

test("with no index.html the page answers 503 and says to build it", async (t) => {
  const { port } = await served(t, { index: false });
  for (const path of ["/", "/runs/x/y"]) {
    const got = await ask(port, path);
    assert.equal(got.status, 503, path);
    assert.match(got.body, /The page is not built\. Run pnpm build\./, path);
    safe(got, path);
  }
});

test("/api/home answers the Home JSON", async (t) => {
  const { port, dir, home } = await served(t);
  makeRun(home, "r-home1", dir);
  const got = await ask(port, "/api/home");
  assert.equal(got.status, 200);
  assert.match(String(got.headers["content-type"]), /^application\/json/);
  safe(got, "/api/home");
  const body = JSON.parse(got.body) as { version: string; here: { name: string; dir: string }; projects: Array<{ name: string; dir: string }>; runs: Array<{ id: string }> };
  assert.equal(body.version, VERSION);
  assert.equal(body.here.dir, dir);
  assert.equal(typeof body.here.name, "string");
  assert.ok(Array.isArray(body.projects));
  // The temporary folder is no git repository, so a run there works in the folder.
  assert.deepEqual(body.projects[0], { ...body.here, folderOnly: true });
  assert.deepEqual(
    body.runs.map((run) => run.id),
    ["r-home1"],
  );
});

test("/api/runs/<id> answers the run, and an unknown run or /api path answers 404 Missing", async (t) => {
  const { port, dir, home } = await served(t);
  makeRun(home, "r-run1", dir);
  const run = await ask(port, "/api/runs/r-run1");
  assert.equal(run.status, 200);
  assert.equal((JSON.parse(run.body) as { id: string }).id, "r-run1");
  for (const path of ["/api/runs/r-nope", "/api/nope", "/api", "/api/home/more"]) {
    const got = await ask(port, path);
    assert.equal(got.status, 404, path);
    assert.match(String(got.headers["content-type"]), /^application\/json/, path);
    const body = JSON.parse(got.body) as { error: unknown };
    assert.deepEqual(Object.keys(body), ["error"], path);
    assert.equal(typeof body.error, "string", path);
    safe(got, path);
  }
});

test("a post keeps its checks in order: Host, then Origin, then the content type", async (t) => {
  const { port } = await served(t);
  const host = await ask(port, "/runs/r-x/stop", { method: "POST", headers: { host: "evil.example", origin: "http://evil.example", "content-type": "text/plain" }, body: "{}" });
  assert.equal(host.status, 403, "Host first");
  safe(host, "Host");
  const origin = await ask(port, "/runs/r-x/stop", { method: "POST", headers: { origin: "http://evil.example", "content-type": "text/plain" }, body: "{}" });
  assert.equal(origin.status, 403, "Origin second");
  assert.match(origin.body, /Only the page itself may post here\./);
  const type = await ask(port, "/runs/r-x/stop", { method: "POST", headers: { origin: `http://127.0.0.1:${port}`, "content-type": "text/plain" }, body: "{}" });
  assert.equal(type.status, 415, "content type third");
  assert.match(type.body, /A post sends JSON\./);
});

/** The index.html that pnpm build makes in packages/view/dist, the page a plain sous serve answers. */
function builtIndex(): string {
  const dist = join(dirname(createRequire(import.meta.url).resolve("@sous-run/view/package.json")), "dist");
  return readFileSync(join(dist, "index.html"), "utf8");
}

test("a plain sous serve serves the built page and its API", async (t) => {
  const w = world(t);
  w.agent("writer", "You write the notes.\n");
  const url = await w.serve();
  const top = await fetch(url);
  assert.equal(top.status, 200);
  assert.equal(top.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(await top.text(), builtIndex());
  const home = await fetch(new URL("api/home", url));
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type") ?? "", /^application\/json/);
  const body = (await home.json()) as { version: string; here: { dir: string }; runs: unknown[] };
  assert.equal(body.version, VERSION);
  assert.equal(body.here.dir, w.projectDir);
  assert.deepEqual(body.runs, []);
  const agents = await fetch(new URL("api/agents", url));
  assert.equal(agents.status, 200);
  assert.match(agents.headers.get("content-type") ?? "", /^application\/json/);
  const rows = (await agents.json()) as Array<{ name: string }>;
  assert.ok(
    rows.some((row) => row.name === "writer"),
    `the agents are ${JSON.stringify(rows.map((row) => row.name))}`,
  );
});

test("the old page's addresses answer the new page", async (t) => {
  const w = world(t);
  makeRun(homePaths(w.home), "r-old1", w.projectDir);
  const url = await w.serve();
  const index = builtIndex();
  for (const path of ["page.js", "page.css", "runs/r-old1/members/builder"]) {
    const got = await fetch(new URL(path, url));
    assert.equal(got.status, 200, path);
    assert.equal(got.headers.get("content-type"), "text/html; charset=utf-8", path);
    assert.equal(await got.text(), index, path);
  }
});

test("sous serve --new-page exits 2 as an unknown flag", async (t) => {
  const w = world(t);
  const refused = await w.sousWith({ timeoutMs: 15_000 }, "serve", "--no-open", "--port", "0", "--new-page");
  assert.equal(refused.code, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /Unknown flag --new-page\./);
  assert.equal(refused.stdout, "");
});
