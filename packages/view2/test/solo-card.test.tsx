import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { JoinApps, Program } from "../src/api/contract.ts";
import { SoloCard } from "../src/pages/solo-card.tsx";
import { homeWith, openAt, posts, renderInPage } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** E's r-8c1d with its one member, writer on Codex or on the program given, started on its agent file or on none. */
function session(agentFile: boolean, program: Program = "codex") {
  const run = runs["r-8c1d"];
  if (!run) throw new Error("the fixtures have no r-8c1d");
  const members = run.members.map((each) => ({ ...each, name: "writer", agent: "writer", agentFile, program }));
  return { ...run, members, team: run.team ? { ...run.team, start: "writer" } : run.team };
}

const APPS: JoinApps = { apps: [{ id: "paradev", name: "paradev" }, { id: "terminal", name: "Terminal" }] };

test("a session started on an agent file names that agent, not a plain session", () => {
  const { container } = renderInPage(<SoloCard run={session(true)} />);
  const name = container.querySelector(".solo-n");
  expect(name?.textContent).toContain("writer agent");
  expect(name?.textContent).not.toContain("a plain Claude Code session");
});

test("a session on no agent file says a plain Claude Code session", () => {
  renderInPage(<SoloCard run={session(false, "claude")} />);
  expect(screen.getByText("a plain Claude Code session")).toBeInTheDocument();
});

test("the solo card of r-8c1d has Join for its member, which posts a join of that member", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-8c1d", homeWith([]), { gets: { "/api/join-apps": APPS } });
  const solo = await screen.findByText("Last text").then((label) => label.closest(".solo") as HTMLElement);
  const actions = within(solo);
  await user.click(await actions.findByRole("button", { name: "Join in paradev" }));
  expect(actions.getByRole("button", { name: "Open with" })).toBeInTheDocument();
  await vi.waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual({ path: "/runs/r-8c1d/join", contentType: "application/json", body: { member: "agent", app: "paradev" } });
});

test("a session that ended has no Join", () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(APPS), { status: 200, headers: { "content-type": "application/json" } })));
  renderInPage(<SoloCard run={{ ...session(false), status: "done" }} />);
  expect(screen.getByText("Last text")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Join in/ })).toBeNull();
});

test("the solo card names the first member that is neither setup nor the overseer", () => {
  const run = session(true);
  const writer = run.members[0]!;
  const others = [
    { ...writer, name: "setup", agent: "setup", setup: true },
    { ...writer, name: "overseer", agent: "overseer" },
    writer,
  ];
  const { container } = renderInPage(<SoloCard run={{ ...run, members: others, team: run.team ? { ...run.team, start: "overseer" } : run.team }} />);
  expect(container.querySelector(".solo-n")?.textContent).toMatch(/^writer /);
});

test("given onMessage, the solo card has Message, which calls it with its member", async () => {
  const user = userEvent.setup();
  const onMessage = vi.fn();
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(APPS), { status: 200, headers: { "content-type": "application/json" } })));
  renderInPage(<SoloCard run={session(true)} onMessage={onMessage} />);
  await user.click(screen.getByRole("button", { name: "Message" }));
  expect(onMessage).toHaveBeenCalledTimes(1);
  expect(onMessage).toHaveBeenCalledWith("writer");
});
