import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { applyLive } from "../src/api/queries.ts";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { ApiError, TriggerAsk } from "../src/api/contract.ts";
import { TriggerAskRow } from "../src/pages/trigger-asks.tsx";

// An agent's request to turn a trigger on, on the runs home. The row says what the trigger would
// do, and its buttons send the person's own commands.

const ASK: TriggerAsk = {
  trigger: "fix-1a2b3c4d",
  workflow: "fix",
  file: "/p/.sous/workflows/fix.js",
  project: "/p",
  source: "github-pr",
  watch: { repo: "acme/api", labels: ["bug"] },
  events: ["matched"],
  every: "30s",
  limits: { maxActive: 2 },
  program: "claude",
  at: "2026-11-27T10:00:00.000Z",
  command: "sous trigger on /p/.sous/workflows/fix.js --project /p --terms 0123456789abcdef0123456789abcdef",
  argv: ["trigger", "on", "/p/.sous/workflows/fix.js", "--project", "/p", "--terms", "0123456789abcdef0123456789abcdef"],
};

const ANYONE: ApiError = {
  code: "needs_person",
  message: 'fix takes from: "anyone", so anyone who can write an item it watches starts a run on this machine.',
  change: "Type the command again with --yes when you mean it.",
  call: "sous trigger on /p/.sous/workflows/fix.js --project /p --terms 0123456789abcdef0123456789abcdef --yes",
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/** A stand-in for sous serve that notes each call's words. The first answer may be a refusal. */
function serve(first?: ApiError) {
  const calls: string[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: string, init?: RequestInit) => {
      calls.push((JSON.parse(String(init?.body)) as { argv: string[] }).argv);
      if (first && calls.length === 1) return json({ ok: false, error: first });
      return json({ ok: true, data: {}, notes: [], next: [] });
    }),
  );
  return calls;
}

function show(ask: TriggerAsk = ASK) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ul>
        <TriggerAskRow ask={ask} />
      </ul>
    </QueryClientProvider>,
  );
}

const press = async (name: string) => act(async () => screen.getByRole("button", { name }).click());

afterEach(() => vi.unstubAllGlobals());

/** The row's lines of terms, in order. */
const terms = () =>
  screen
    .getAllByRole("listitem")
    .filter((item) => item.closest("ul ul"))
    .map((item) => item.textContent);

describe("the terms of a request", () => {
  test("name the watch, the events, whose items start a run, and the limits", () => {
    show();
    expect(terms()).toEqual(["Watches github-pr: repo acme/api, labels [\"bug\"].", "Starts a run on matched, for the items of members.", "Polls every 30s.", "Limits: maxActive 2.", "Runs in the project /p."]);
  });

  test("name the inputs each run gets and the texts Turn on approves", () => {
    show({ ...ASK, inputs: { target: "prod" }, approves: ["fix", "deploy"] });
    expect(terms()).toEqual([
      "Watches github-pr: repo acme/api, labels [\"bug\"].",
      "Starts a run on matched, for the items of members.",
      "Gives each run the inputs target prod.",
      "Polls every 30s.",
      "Limits: maxActive 2.",
      "Runs in the project /p.",
      "Approves the text of fix, deploy, as the files say now.",
    ]);
  });

  test("say the source names the kinds when sous does not know them, and never guess matched", () => {
    const { events: _events, ...unknown } = ASK;
    show(unknown);
    expect(terms()[1]).toBe("Starts a run on the kinds its source names, which sous trigger test shows, for the items of members.");
  });

  test("name the source file when sous does not ship the source", () => {
    show({ ...ASK, sourceFile: "/p/.sous/sources/github-pr.mjs" });
    expect(terms()[1]).toBe("Source file /p/.sous/sources/github-pr.mjs, which sous does not ship.");
  });

  test("say anyone and no limits when the trigger takes items from anyone with no limits", () => {
    const { every: _every, ...unpaced } = ASK;
    show({ ...unpaced, events: ["matched", "updated"], from: "anyone", limits: {} });
    expect(terms()).toEqual([
      "Watches github-pr: repo acme/api, labels [\"bug\"].",
      "Starts a run on matched, updated, for the items of anyone who can write one.",
      "Polls every 1m.",
      "No limits.",
      "Runs in the project /p.",
    ]);
  });
});

describe("a request whose entry changed", () => {
  test("says so above the terms, which are what the file says now", () => {
    show({ ...ASK, changed: "the on entry changed in /p/.sous/workflows/fix.js since the agent asked." });
    expect(screen.getByRole("status")).toHaveTextContent("Changed since the agent asked: the on entry changed in /p/.sous/workflows/fix.js since the agent asked.");
  });

  test("shows no such line when the terms are what the agent asked for", () => {
    show();
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("offers no Turn on when the entry the agent asked for is gone, only Drop", () => {
    const { argv: _argv, ...gone } = ASK;
    show({ ...gone, changed: "/p/.sous/workflows/fix.js has no on entry 1 now." });
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
    expect(screen.getByRole("button", { name: "Drop" })).toBeInTheDocument();
  });

  test("offers no command to copy when the entry is gone", () => {
    const { argv: _argv, command: _command, ...gone } = ASK;
    show({ ...gone, changed: "/p/.sous/workflows/fix.js has no on entry 1 now." });
    expect(screen.queryByRole("button", { name: "Copy the command" })).toBeNull();
  });

  test("is read again when a workflow file changes, since it shows what the file says now", () => {
    const client = new QueryClient();
    const requests = ["questions", "requests"];
    client.setQueryData(requests, [ASK]);
    applyLive(client, { type: "changed", runs: [], questions: false, workflows: true, catalog: false });
    expect(client.getQueryState(requests)?.isInvalidated).toBe(true);
  });
});

describe("the row's buttons", () => {
  test("Turn on sends the person's turn-on, and Drop drops the request alone, so a trigger that is on stays on", async () => {
    const calls = serve();
    show();
    expect(screen.getByText("Turn on fix?")).toBeInTheDocument();
    expect(screen.getByText(/An agent on Claude Code asks/)).toBeInTheDocument();
    await press("Turn on");
    await press("Drop");
    expect(calls).toEqual([ASK.argv!, ["trigger", "drop", ASK.trigger]]);
  });

  test("shows the refusal of a trigger from anyone, and gives the yes only on a second press", async () => {
    const calls = serve(ANYONE);
    show({ ...ASK, from: "anyone" });
    await press("Turn on");
    expect(screen.getByRole("alert")).toHaveTextContent(/anyone who can write an item it watches/);
    expect(calls).toEqual([ASK.argv]);
    await press("Turn on for anyone");
    expect(calls).toEqual([ASK.argv!, [...ASK.argv!, "--yes"]]);
  });
});
