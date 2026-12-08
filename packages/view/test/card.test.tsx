import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { HelperRow, JoinApps } from "../src/api/contract.ts";
import type { TeamGraphProps } from "../src/graph/team-graph.tsx";
import { router } from "../src/router.tsx";
import { TOASTS } from "../src/ui/toast.tsx";
import { openAt, posts } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The graph stands in for its ticket. Each node is a .react-flow__node with its id in data-id and a
// button inside, as a node of the team graph renders, and a click selects it: a member by its name,
// the end nodes as "done" and "person", and a helper by its id.
vi.mock("../src/graph/team-graph.tsx", () => ({
  TeamGraph: ({ run, onSelect }: TeamGraphProps) => (
    <div className="graph">
      {[...(run.team?.members ?? []), "done", "person", ...run.helpers.map((helper) => helper.id)].map((id) => (
        <div key={id} className="react-flow__node" data-id={id}>
          <button type="button" onClick={() => onSelect({ member: id })}>
            {id}
          </button>
        </div>
      ))}
    </div>
  ),
}));

// r-7k2m gains a done helper that implementer started, and verifier, which has not started, the
// reason sous serve gives for its closed Join (show.ts joinRefusal).
const helper: HelperRow = {
  id: "r-9h1c",
  name: "explore",
  member: "implementer",
  status: "done",
  needsYou: false,
  depth: 1,
  task: "Find where the invoices page builds its table.",
  result: "The table is built in src/invoices/table.tsx from useInvoices.",
  joined: false,
  join: { run: "r-9h1c", member: "explore", can: true, command: "sous join r-9h1c explore" },
  kind: "session",
  members: [{ name: "explore", harness: "claude" }],
  place: "folder",
  folder: "/work/web",
};
const team = runs["r-7k2m"];
if (!team) throw new Error("helpers/runs.ts has no r-7k2m");
team.helpers = [helper];
const verifier = team.members.find((member) => member.name === "verifier");
if (!verifier) throw new Error("r-7k2m has no verifier");
const why = "verifier has no session in run r-7k2m yet, so there is nothing to join.";
verifier.join = { ...verifier.join, why };

// The apps command.ts joinApps lists when it finds all four.
const APPS: JoinApps = {
  apps: [
    { id: "paradev", name: "paradev" },
    { id: "terminal", name: "Terminal" },
    { id: "iterm", name: "iTerm" },
    { id: "ghostty", name: "Ghostty" },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** Opens the page at `path`, with sous serve also answering GET /api/join-apps with APPS. */
function openWithApps(path: string): void {
  openAt(path);
  const served = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === "/api/join-apps"
      ? Promise.resolve(new Response(JSON.stringify(APPS), { status: 200, headers: { "content-type": "application/json" } }))
      : served(input, init),
  );
}

/** The open card, once it shows `name` as its heading. */
async function cardOf(name: string): Promise<HTMLElement> {
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name });
  return card;
}

/** The button of the graph node `id`. */
function nodeButton(id: string): HTMLElement {
  const button = document.querySelector(`.react-flow__node[data-id="${id}"] button`);
  if (!(button instanceof HTMLElement)) throw new Error(`no node ${id}`);
  return button;
}

test("the reviewer card shows its state line, its model, Message and Join", async () => {
  openWithApps("/runs/r-7k2m/reviewer");
  const card = await cardOf("reviewer");
  expect(card.querySelector(".st")).toHaveTextContent("asks you a question");
  expect(within(card).getByText("Nothing yet.")).toBeInTheDocument();
  expect(within(card).getByText("the program's default model")).toBeInTheDocument();
  expect(await within(card).findByRole("button", { name: "Join in paradev" })).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "Open with" })).toBeInTheDocument();
  expect(within(card).getByRole("button", { name: "Message" })).toBeInTheDocument();
});

test("the Join arrow opens a menu of the apps /api/join-apps answers, with last used on the stored one", async () => {
  localStorage.setItem("sous.joinApp", "ghostty");
  const user = userEvent.setup();
  openWithApps("/runs/r-7k2m/reviewer");
  const card = await cardOf("reviewer");
  expect(await within(card).findByRole("button", { name: "Join in Ghostty" })).toBeInTheDocument();

  await user.click(within(card).getByRole("button", { name: "Open with" }));
  const menu = await screen.findByRole("menu");
  expect(within(menu).getByText("Open with")).toBeInTheDocument();
  for (const app of APPS.apps) expect(within(menu).getByText(app.name)).toBeInTheDocument();
  const marked = within(menu)
    .getAllByRole("menuitem")
    .filter((item) => within(item).queryByText(/last used/) !== null);
  expect(marked).toHaveLength(1);
  expect(marked[0]).toHaveTextContent("Ghostty");
});

test("picking an app posts /runs/r-7k2m/join with it and stores it, and Join then uses it", async () => {
  const user = userEvent.setup();
  openWithApps("/runs/r-7k2m/reviewer");
  const card = await cardOf("reviewer");
  await within(card).findByRole("button", { name: "Join in paradev" });

  await user.click(within(card).getByRole("button", { name: "Open with" }));
  await user.click(within(await screen.findByRole("menu")).getByText("Terminal"));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/runs/r-7k2m/join", contentType: "application/json", body: { member: "reviewer", app: "terminal" } });
  expect(localStorage.getItem("sous.joinApp")).toBe("terminal");

  await user.click(await within(card).findByRole("button", { name: "Join in Terminal" }));
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]?.body).toEqual({ member: "reviewer", app: "terminal" });
});

test("Copy command writes the join command, shows its toast and closes the menu", async () => {
  const user = userEvent.setup();
  openWithApps("/runs/r-7k2m/reviewer");
  const card = await cardOf("reviewer");
  await within(card).findByRole("button", { name: "Join in paradev" });

  await user.click(within(card).getByRole("button", { name: "Open with" }));
  const menu = await screen.findByRole("menu");
  expect(within(menu).getByText("sous join r-7k2m reviewer")).toBeInTheDocument();
  await user.click(within(menu).getByText("Copy command"));
  expect(await navigator.clipboard.readText()).toBe("sous join r-7k2m reviewer");
  expect(await screen.findByText(TOASTS.command)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(posts).toEqual([]);
});

test("a Join with can false is disabled, shows its reason in a hint, and posts nothing", async () => {
  const user = userEvent.setup();
  openWithApps("/runs/r-7k2m/verifier");
  const card = await cardOf("verifier");
  const join = await within(card).findByRole("button", { name: "Join in paradev" });
  expect(join).toHaveAttribute("aria-disabled", "true");
  expect(within(card).getByRole("button", { name: "Open with" })).toBeDisabled();

  await user.hover(join);
  expect(await screen.findByText(why, {}, { timeout: 2000 })).toBeInTheDocument();
  await user.click(join);
  expect(posts).toEqual([]);
});

test("the done node opens the end card, and a helper's node opens the helper card", async () => {
  const user = userEvent.setup();
  openWithApps("/runs/r-7k2m");
  await user.click(await screen.findByRole("button", { name: "done" }));
  const end = await cardOf("done");
  expect(within(end).getByText("A handoff to done ends the run. Its message is the result.")).toBeInTheDocument();

  await user.click(nodeButton("r-9h1c"));
  const card = await cardOf("explore");
  expect(within(card).getByText("helper of implementer")).toBeInTheDocument();
  expect(within(card).getByText("Done. It sent its result to implementer.")).toBeInTheDocument();
  expect(within(card).getByText(helper.result ?? "")).toBeInTheDocument();
  expect(within(card).getByText("r-9h1c")).toBeInTheDocument();
  expect(await within(card).findByRole("button", { name: "Join in paradev" })).toBeInTheDocument();
});

test("Escape closes the card and gives focus back to its node without scrolling", async () => {
  const user = userEvent.setup();
  openWithApps("/runs/r-7k2m/reviewer");
  const card = await cardOf("reviewer");
  const focus = vi.spyOn(HTMLElement.prototype, "focus");

  await user.keyboard("{Escape}");
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-7k2m"));
  await waitFor(() => expect(card).not.toBeInTheDocument());
  // /runs/r-7k2m draws the run page again, so the node is a new element: find it after the close.
  await waitFor(() => expect(nodeButton("reviewer")).toHaveFocus());
  const node = nodeButton("reviewer");
  const calls = focus.mock.contexts.flatMap((context, index) => (context === node ? [focus.mock.calls[index]] : []));
  expect(calls).not.toHaveLength(0);
  expect(calls.filter((call) => call?.[0]?.preventScroll !== true)).toEqual([]);
  expect(document.documentElement.scrollTop).toBe(0);
});

test("a stored app that is not in the list marks the first app last used, the one Join uses", async () => {
  localStorage.setItem("sous.joinApp", "warp");
  const user = userEvent.setup();
  openWithApps("/runs/r-7k2m/reviewer");
  const card = await cardOf("reviewer");
  expect(await within(card).findByRole("button", { name: "Join in paradev" })).toBeInTheDocument();

  await user.click(within(card).getByRole("button", { name: "Open with" }));
  const menu = await screen.findByRole("menu");
  const marked = within(menu)
    .getAllByRole("menuitem")
    .filter((item) => within(item).queryByText(/last used/) !== null);
  expect(marked).toHaveLength(1);
  expect(marked[0]).toHaveTextContent("paradev");
});

test("a joined member's card has only Message, with no Join", async () => {
  const joined = runs["r-7k2m"];
  if (!joined) throw new Error("helpers/runs.ts has no r-7k2m");
  runs["r-jn"] = {
    ...joined,
    id: "r-jn",
    members: joined.members.map((member) => (member.name === "implementer" ? { ...member, state: "joined" as const } : member)),
  };
  openWithApps("/runs/r-jn/implementer");
  const card = await cardOf("implementer");
  expect(within(card).getByRole("button", { name: "Message" })).toBeInTheDocument();
  expect(within(card).queryByRole("button", { name: /^Join in/ })).toBeNull();
  expect(within(card).queryByRole("button", { name: "Open with" })).toBeNull();
  expect(within(card).queryByText("I left the session")).toBeNull();
});

test("the helper card has Join and no Message", async () => {
  openWithApps("/runs/r-7k2m/r-9h1c");
  const card = await cardOf("explore");
  expect(await within(card).findByRole("button", { name: "Join in paradev" })).toBeInTheDocument();
  expect(within(card).queryByRole("button", { name: "Message" })).toBeNull();
});

test("a helper's card opens by its id only, so its name opens no card", async () => {
  openWithApps("/runs/r-7k2m/explore");
  await screen.findByRole("complementary", { name: "Thread" });
  await new Promise((done) => setTimeout(done, 50));
  expect(screen.queryByRole("dialog")).toBeNull();
});
