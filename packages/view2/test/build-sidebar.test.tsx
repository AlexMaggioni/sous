import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentRow, Project } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { Sidebar } from "../src/shell/sidebar.tsx";
import { AvatarSvg } from "../src/ui/avatar.tsx";
import { renderAt } from "./helpers/app.tsx";
import { agentRows, billing, catalogHome, catalogPaths, mcpRows, skillRows, web, workflowRows } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A Build path whose page is no row of the lists, so no row is on. */
const NO_ROW = "/mcp/nope";

// The sidebar alone, in Build mode at `path`, with E's catalog served.
async function buildSidebarAt(path: string, gets: Record<string, unknown> = catalogPaths()) {
  const { container } = await renderAt(<Sidebar />, path, catalogHome, { gets });
  const side = within(container);
  // The lists have loaded once the last group's rows show.
  await side.findByText("github");
  return { container, side };
}

/**
 * The href of a row: its page, with ?project=<dir> for a project's row and ?project=~ for a user's.
 * An MCP server's row is one per name, with no ?project.
 */
const hrefOf = (kind: string, name: string, project?: Project) =>
  `/${kind}/${name}${kind === "mcp" ? "" : `?project=${project ? encodeURIComponent(project.dir) : "~"}`}`;

/** The one link at `href`. */
function linkAt(container: HTMLElement, href: string): HTMLAnchorElement {
  const links = [...container.querySelectorAll("a")].filter((link) => link.getAttribute("href") === href);
  expect(links, href).toHaveLength(1);
  return links[0] as HTMLAnchorElement;
}

const rows: Array<[string, Array<{ name: string; project?: Project }>]> = [
  ["workflows", workflowRows],
  ["agents", agentRows],
  ["skills", skillRows],
  ["mcp", mcpRows],
];

test("each catalog row is listed, a project's row links with ?project=<dir> and a user's with ?project=~", async () => {
  const { container } = await buildSidebarAt(NO_ROW);
  for (const [kind, list] of rows) {
    for (const row of list) {
      const link = linkAt(container, hrefOf(kind, row.name, row.project));
      expect(within(link).getByText(row.name)).toBeInTheDocument();
    }
  }
  expect(linkAt(container, "/workflows/implement-ticket?project=%2Fwork%2Fbilling-api")).toBeInTheDocument();
  expect(linkAt(container, "/agents/writer?project=%2Fwork%2Fweb")).toBeInTheDocument();
  expect(linkAt(container, "/agents/reviewer?project=~")).toBeInTheDocument();
  expect(linkAt(container, "/workflows/triage?project=~")).toBeInTheDocument();
});

test("a workflow with a warning shows 1 warning with its title, and one without shows none", async () => {
  const { container } = await buildSidebarAt(NO_ROW);
  const triage = linkAt(container, hrefOf("workflows", "triage"));
  expect(within(triage).getByText("1 warning")).toHaveAttribute("title", "sous check has a warning");
  const ticket = linkAt(container, hrefOf("workflows", "implement-ticket", billing));
  expect(within(ticket).queryByText(/warning/)).toBeNull();
});

test("an agent row shows its model without -codex", async () => {
  const { container } = await buildSidebarAt(NO_ROW);
  expect(within(linkAt(container, hrefOf("agents", "codex-fixer"))).getByText("gpt-5.5")).toBeInTheDocument();
  expect(within(linkAt(container, hrefOf("agents", "reviewer"))).getByText("opus")).toBeInTheDocument();
});

test("each agent row draws E's avatar of 18 in its shape and color", async () => {
  const { container } = await buildSidebarAt(NO_ROW);
  for (const row of agentRows) {
    const drawn = linkAt(container, hrefOf("agents", row.name, row.project)).querySelector("svg.av");
    const { container: own } = render(<AvatarSvg spec={row.avatar} letter={row.name.charAt(0).toUpperCase()} size={18} />);
    expect(drawn?.outerHTML, row.name).toBe(own.querySelector("svg")?.outerHTML);
    expect(drawn?.querySelector("g")?.getAttribute("fill")).toBe(`var(--av-${row.avatar.color})`);
  }
});

test("New agent is disabled, shows its hint on keyboard focus, and goes nowhere", async () => {
  const user = userEvent.setup();
  const { side } = await buildSidebarAt(NO_ROW);
  const button = side.getByRole("button", { name: /New agent/ });
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(within(button).getByText("later")).toBeInTheDocument();

  for (let tab = 0; tab < 40 && document.activeElement !== button; tab++) await user.tab();
  expect(button).toHaveFocus();
  expect(await screen.findByText("Creating agents from the page comes later", {}, { timeout: 2000 })).toBeInTheDocument();

  const before = router.state.location.href;
  await user.click(button);
  expect(router.state.location.href).toBe(before);
});

test("at /agents/reviewer?project=~ the reviewer row is on and no other row is", async () => {
  const { container } = await buildSidebarAt("/agents/reviewer?project=~");
  await waitFor(() => expect(linkAt(container, hrefOf("agents", "reviewer"))).toHaveClass("on"));
  for (const [kind, list] of rows) {
    for (const row of list) {
      if (kind === "agents" && row.name === "reviewer") continue;
      expect(linkAt(container, hrefOf(kind, row.name, row.project)), `${kind} ${row.name}`).not.toHaveClass("on");
    }
  }
});

test("a user reviewer and a project reviewer are two rows with their own hrefs and the same text", async () => {
  const projectReviewer: AgentRow = { ...(agentRows.find((row) => row.name === "reviewer") as AgentRow), project: web, file: `${web.dir}/.claude/agents/reviewer.md` };
  const gets = { ...catalogPaths(), "/api/agents": [...agentRows, projectReviewer] };
  const { container } = await buildSidebarAt("/agents/reviewer?project=%2Fwork%2Fweb", gets);
  const user = linkAt(container, "/agents/reviewer?project=~");
  const project = linkAt(container, "/agents/reviewer?project=%2Fwork%2Fweb");
  expect(project.textContent).toBe(user.textContent);
  await waitFor(() => expect(project).toHaveClass("on"));
  expect(user).not.toHaveClass("on");
});

test("a user's row links with ?project=~ and a project's row with its dir, and only the clicked one is on", async () => {
  const clicks = userEvent.setup();
  const projectReviewer: AgentRow = { ...(agentRows.find((row) => row.name === "reviewer") as AgentRow), project: web, file: `${web.dir}/.claude/agents/reviewer.md` };
  const gets = { ...catalogPaths(), "/api/agents": [...agentRows, projectReviewer] };
  const { container } = await buildSidebarAt(NO_ROW, gets);
  const user = linkAt(container, "/agents/reviewer?project=~");
  const project = linkAt(container, `/agents/reviewer?project=${encodeURIComponent(web.dir)}`);

  await clicks.click(user);
  await waitFor(() => expect(user).toHaveClass("on"));
  expect(router.state.location.search).toEqual({ project: "~" });
  expect(project).not.toHaveClass("on");

  await clicks.click(project);
  await waitFor(() => expect(project).toHaveClass("on"));
  expect(router.state.location.search).toEqual({ project: web.dir });
  expect(user).not.toHaveClass("on");
});

test("a workflow with problems shows 2 problems titled sous check failed, and one with two warnings shows 2 warnings with their count", async () => {
  const gets = catalogPaths();
  gets["/api/workflows"] = workflowRows.map((row) => {
    if (row.name === "release-notes") return { ...row, problems: ["team.writer.to names nobody", "start names nobody"] };
    if (row.name === "triage") return { ...row, warnings: [...row.warnings, "the agent triager names no model"] };
    return row;
  });
  const { container } = await buildSidebarAt(NO_ROW, gets);
  const release = linkAt(container, hrefOf("workflows", "release-notes", web));
  expect(within(release).getByText("2 problems")).toHaveAttribute("title", "sous check failed");
  const triage = linkAt(container, hrefOf("workflows", "triage"));
  expect(within(triage).getByText("2 warnings")).toHaveAttribute("title", "sous check has 2 warnings");
});

test("a click on a Build list's head folds its rows and opens them again, no head links to a page, and the fold is kept", async () => {
  const user = userEvent.setup();
  const { container, side } = await buildSidebarAt(NO_ROW);
  const head = side.getByRole("button", { name: `Workflows ${workflowRows.length}` });
  expect(head).toHaveAttribute("aria-expanded", "true");
  await user.click(head);
  expect(head).toHaveAttribute("aria-expanded", "false");
  expect([...container.querySelectorAll("a")].filter((link) => link.getAttribute("href")?.startsWith("/workflows/"))).toEqual([]);
  expect(linkAt(container, hrefOf("agents", "reviewer"))).toBeInTheDocument();
  expect(localStorage.getItem("sous.folded")).toBe(JSON.stringify(["build:workflows"]));
  for (const page of ["/workflows", "/agents", "/skills", "/mcp"]) {
    expect([...container.querySelectorAll("a")].filter((link) => link.getAttribute("href") === page)).toEqual([]);
  }

  await user.click(head);
  expect(head).toHaveAttribute("aria-expanded", "true");
  await waitFor(() => expect(linkAt(container, hrefOf("workflows", "triage"))).toBeInTheDocument());
  expect(localStorage.getItem("sous.folded")).toBe(JSON.stringify([]));
});
