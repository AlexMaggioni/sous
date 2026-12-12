import { createClient, type RunView, SousError } from "@sous-run/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { sous } from "../src/api/sous.ts";
import { calls, openAt, serveApi } from "./helpers/app.tsx";
import { runViews } from "./helpers/run-views.ts";

// The page's calls on the sous API under /api/v1, through the SDK's client (ticket 9, item 0):
// each sends the token the server put in the page's <meta name="sous-token"> as a bearer, the run
// view reads its run each second, and a refused call shows the server's sentence.

afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelector('meta[name="sous-token"]')?.remove();
});

/** Puts the token in the page, as sous serve does in index.html (design 9.2). */
function pageToken(token: string): void {
  const meta = document.createElement("meta");
  meta.name = "sous-token";
  meta.content = token;
  document.head.append(meta);
}

const runReads = () => calls.filter((call) => call.method === "GET" && call.path === "/api/v1/runs/r-7k2m").length;

test("the run page reads its run from /api/v1 with the page's token as a bearer", async () => {
  pageToken("tok-5f2a9c");
  openAt("/runs/r-7k2m");
  const main = within(await screen.findByRole("main"));
  expect(await main.findByRole("heading", { level: 1, name: "TK-142 Add CSV export to the invoices page" })).toBeInTheDocument();
  const read = calls.find((call) => call.path === "/api/v1/runs/r-7k2m");
  expect(read).toMatchObject({ method: "GET", authorization: "Bearer tok-5f2a9c", body: null });
  expect(calls.every((call) => call.authorization === "Bearer tok-5f2a9c")).toBe(true);
});

test("the run page reads its run again each second, and shows what changed", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const views: Record<string, RunView> = { ...runViews };
  openAt("/runs/r-7k2m", undefined, { views });
  const main = within(await screen.findByRole("main"));
  await main.findByRole("heading", { level: 1, name: "TK-142 Add CSV export to the invoices page" });
  const before = runReads();

  const run = runViews["r-7k2m"]!;
  const last = run.events.at(-1)!;
  views["r-7k2m"] = { ...run, events: [...run.events, { kind: "note", text: "The reviewer read the tests.", seq: last.seq + 1, at: last.at, frame: "" }] };
  await vi.advanceTimersByTimeAsync(1000);
  await waitFor(() => expect(runReads()).toBeGreaterThan(before));
  expect(await main.findByText("The reviewer read the tests.")).toBeInTheDocument();
});

test("a run the server does not know shows No such run with the server's sentence", async () => {
  openAt("/runs/r-gone");
  const main = within(await screen.findByRole("main"));
  expect(await main.findByRole("heading", { level: 1, name: "No such run" })).toBeInTheDocument();
  expect(main.getByText("Nothing at /api/v1/runs/r-gone.")).toBeInTheDocument();
});

test("each call of the client goes to its path under /api/v1 with its method and JSON body", async () => {
  pageToken("tok-1");
  serveApi();
  await sous.runs.tell("r-7k2m", { text: "Check the header row.", entry: "review.1" });
  await sous.runs.approve("r-2b7e", { entry: "check.1", exit: "ship", note: "Ship it." });
  await sous.runs.stop("r-7k2m");
  await sous.runs.resume("r-6e0b");
  await sous.runs.discard("r-8c1d");
  await sous.runs.open("r-7k2m", { entry: "review.1", app: "terminal" });
  expect(await sous.joinApps()).toEqual({ apps: [{ id: "terminal", name: "Terminal" }, { id: "ghostty", name: "Ghostty" }] });
  expect(await sous.runs.transcript("r-7k2m", { entry: "review.1", after: 1 })).toHaveLength(1);
  expect((await sous.artifacts.list("r-8c1d")).map((artifact) => artifact.file)).toEqual(["report.md", "words.txt", "data.json", "chart.png", "bundle.zip"]);
  const file = await sous.artifacts.read("r-8c1d", { entry: "build.1", file: "words.txt" });
  expect(new TextDecoder().decode(file.data)).toBe("WORDS-2643113570\n");
  expect(file.type).toBe("text/plain");
  await sous.runs.list();
  await sous.runs.start({ project: "/work/web", workflow: "release-notes", inputs: { since: "v2.3.0" } });
  await sous.projects();
  await sous.health();
  await sous.catalog();
  await sous.catalog({ project: "/work/web" });
  await sous.catalog.workflow("release-notes", { project: "/work/web" }).catch(() => undefined);
  await sous.catalog.agent("reviewer").catch(() => undefined);
  await sous.catalog.skill("reviewing").catch(() => undefined);
  await sous.catalog.mcp("linear").catch(() => undefined);
  expect(calls.filter((call) => call.path.startsWith("/api/v1/")).map(({ method, path, body }) => [method, path, body])).toEqual([
    ["POST", "/api/v1/runs/r-7k2m/tell", { text: "Check the header row.", entry: "review.1" }],
    ["POST", "/api/v1/runs/r-2b7e/approve", { entry: "check.1", exit: "ship", note: "Ship it." }],
    ["POST", "/api/v1/runs/r-7k2m/stop", {}],
    ["POST", "/api/v1/runs/r-6e0b/resume", {}],
    ["DELETE", "/api/v1/runs/r-8c1d", null],
    ["POST", "/api/v1/runs/r-7k2m/open", { entry: "review.1", app: "terminal" }],
    ["GET", "/api/v1/join-apps", null],
    ["GET", "/api/v1/runs/r-7k2m/transcript?entry=review.1&after=1", null],
    ["GET", "/api/v1/runs/r-8c1d/artifacts", null],
    ["GET", "/api/v1/runs/r-8c1d/artifact?entry=build.1&file=words.txt", null],
    ["GET", "/api/v1/runs", null],
    ["POST", "/api/v1/runs", { project: "/work/web", workflow: "release-notes", inputs: { since: "v2.3.0" } }],
    ["GET", "/api/v1/projects", null],
    ["GET", "/api/v1/health", null],
    ["GET", "/api/v1/catalog", null],
    ["GET", "/api/v1/catalog?project=%2Fwork%2Fweb", null],
    ["GET", "/api/v1/workflows/release-notes?project=%2Fwork%2Fweb", null],
    ["GET", "/api/v1/agents/reviewer", null],
    ["GET", "/api/v1/skills/reviewing", null],
    ["GET", "/api/v1/mcp/linear", null],
  ]);
  expect(calls.every((call) => call.authorization === "Bearer tok-1")).toBe(true);
});

test("the page's client is the SDK's client, with each of its calls", () => {
  const client = createClient({ url: "", token: "" });
  expect(Object.keys(sous).sort()).toEqual(Object.keys(client).sort());
  expect(Object.keys(sous.runs).sort()).toEqual(Object.keys(client.runs).sort());
  expect(Object.keys(sous.artifacts).sort()).toEqual(["list", "read"]);
  expect(typeof sous.catalog).toBe("function");
  expect(Object.keys(sous.catalog).sort()).toEqual(["agent", "mcp", "skill", "workflow"]);
});

test("a refused call throws a SousError with the server's sentence and status", async () => {
  serveApi();
  const refused = sous.runs.get("r-gone");
  await expect(refused).rejects.toBeInstanceOf(SousError);
  await expect(refused).rejects.toMatchObject({ message: "Nothing at /api/v1/runs/r-gone.", status: 404 });
});
