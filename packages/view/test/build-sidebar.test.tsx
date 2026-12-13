import type { AgentRow, Avatar, Catalog, Project } from "@sous-run/sdk";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { Sidebar } from "../src/shell/sidebar.tsx";
import { AvatarSvg } from "../src/ui/avatar.tsx";
import { fetched, renderAt, type World } from "./helpers/app.tsx";
import { billing, catalogOf, catalogWorld, projects, sousProject, web } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A Build path whose page is no row of the lists, so no row is on. */
const NO_ROW = "/mcp/nope";

type Kind = "workflows" | "agents" | "skills" | "mcp";
const KINDS: Kind[] = ["workflows", "agents", "skills", "mcp"];

/** A row the sidebar lists, with the project whose file it is. The user's rows have none. */
interface Listed {
  name: string;
  file: string;
  avatar?: Avatar;
  project?: Project;
}

/**
 * The rows of a kind that the world's catalogs hold: each row of the user's GET /catalog, then each
 * row of a project's GET /catalog?project=<dir> whose name and file the user's catalog does not hold.
 */
function listed(kind: Kind, world: World = catalogWorld()): Listed[] {
  const catalogs = world.catalogs as Record<string, Catalog>;
  const user: Listed[] = (catalogs[""] as Catalog)[kind];
  const own = projects.flatMap((project) =>
    ((catalogs[project.dir] as Catalog)[kind] as Listed[]).filter((row) => !user.some((one) => one.name === row.name && one.file === row.file)).map((row) => ({ ...row, project })),
  );
  return [...user, ...own];
}

// The sidebar alone, in Build mode at `path`, with E's catalog served.
async function buildSidebarAt(path: string, world: World = catalogWorld()) {
  const { container } = await renderAt(<Sidebar />, path, world);
  const side = within(container);
  // The lists have loaded once the last group's rows show.
  await side.findByText("github");
  return { container, side };
}

/** The href of a row: its page, with ?project=<dir> for a project's row and ?project=~ for a user's. */
const hrefOf = (kind: string, name: string, project?: Project) => `/${kind}/${name}?project=${project ? encodeURIComponent(project.dir) : "~"}`;

/** The one link at `href`. */
function linkAt(container: HTMLElement, href: string): HTMLAnchorElement {
  const links = [...container.querySelectorAll("a")].filter((link) => link.getAttribute("href") === href);
  expect(links, href).toHaveLength(1);
  return links[0] as HTMLAnchorElement;
}

/** The hrefs of the rows of a kind, in the order the sidebar lists them. */
const hrefsOf = (container: HTMLElement, kind: Kind) =>
  [...container.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "").filter((href) => href.startsWith(`/${kind}/`));

/** The world with web's catalog holding its own reviewer, in place of the user's, as a project's agent shadows the user's of its name. */
function withWebReviewer(): World {
  const world = catalogWorld();
  const catalogs = world.catalogs as Record<string, Catalog>;
  const webCatalog = catalogs[web.dir] as Catalog;
  const userReviewer = webCatalog.agents.find((row) => row.name === "reviewer") as AgentRow;
  const webReviewer: AgentRow = { ...userReviewer, file: `${web.dir}/.claude/agents/reviewer.md` };
  catalogs[web.dir] = { ...webCatalog, agents: webCatalog.agents.map((row) => (row.name === "reviewer" ? webReviewer : row)) };
  return world;
}

test("E's catalog has 3 workflows, 5 agents, 6 skills and 3 MCP servers, over the user's home and two projects", () => {
  expect(KINDS.map((kind) => listed(kind).length)).toEqual([3, 5, 6, 3]);
  expect(listed("workflows").map((row) => [row.name, row.project?.name])).toEqual([
    ["triage", undefined],
    ["implement-ticket", "billing-api"],
    ["release-notes", "web"],
  ]);
});

test("each catalog row is listed, a project's row links with ?project=<dir> and a user's with ?project=~", async () => {
  const { container } = await buildSidebarAt(NO_ROW);
  for (const kind of KINDS) {
    for (const row of listed(kind)) {
      const link = linkAt(container, hrefOf(kind, row.name, row.project));
      expect(within(link).getByText(row.name)).toBeInTheDocument();
    }
  }
  expect(linkAt(container, "/workflows/implement-ticket?project=%2Fwork%2Fbilling-api")).toBeInTheDocument();
  expect(linkAt(container, "/agents/writer?project=%2Fwork%2Fweb")).toBeInTheDocument();
  expect(linkAt(container, "/agents/reviewer?project=~")).toBeInTheDocument();
  expect(linkAt(container, "/workflows/triage?project=~")).toBeInTheDocument();
});

test("an MCP server's row links with ?project as the others do: slack with web's dir, and linear and github with ~", async () => {
  const { container } = await buildSidebarAt(NO_ROW);
  expect(hrefsOf(container, "mcp")).toEqual(["/mcp/github?project=~", "/mcp/linear?project=~", "/mcp/slack?project=%2Fwork%2Fweb"]);
  expect(within(linkAt(container, "/mcp/slack?project=%2Fwork%2Fweb")).getByText("slack")).toBeInTheDocument();
});

test("the lists read the user's GET /catalog, GET /projects, and the GET /catalog of each project", async () => {
  await buildSidebarAt(NO_ROW);
  expect(fetched).toContain("/api/v1/catalog");
  expect(fetched).toContain("/api/v1/projects");
  for (const project of [billing, web, sousProject]) expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(project.dir)}`);
});

test("a project whose folder is gone answers 404, and the lists still show the user's rows and the other projects' rows (decision 103)", async () => {
  const { container } = await buildSidebarAt(NO_ROW, { ...catalogWorld(), gone: [web.dir] });
  expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(web.dir)}`);
  expect(hrefsOf(container, "workflows")).toEqual(["/workflows/implement-ticket?project=%2Fwork%2Fbilling-api", "/workflows/triage?project=~"]);
  expect(hrefsOf(container, "agents")).toEqual(["/agents/codex-fixer?project=~", "/agents/implementer?project=~", "/agents/reviewer?project=~", "/agents/verifier?project=~"]);
  expect(hrefsOf(container, "mcp")).toEqual(["/mcp/github?project=~", "/mcp/linear?project=~"]);
});

test("a project that GET /projects marks gone has no GET /catalog asked, and the lists still show the user's rows and the other projects' rows (decision 112)", async () => {
  const marked = projects.map((project) => (project === web ? { ...project, gone: true as const } : project));
  const { container } = await buildSidebarAt(NO_ROW, { ...catalogWorld(), projects: marked, gone: [web.dir] });
  for (const project of [billing, sousProject]) expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(project.dir)}`);
  expect(fetched).not.toContain(`/api/v1/catalog?project=${encodeURIComponent(web.dir)}`);
  expect(hrefsOf(container, "workflows")).toEqual(["/workflows/implement-ticket?project=%2Fwork%2Fbilling-api", "/workflows/triage?project=~"]);
  expect(hrefsOf(container, "agents")).toEqual(["/agents/codex-fixer?project=~", "/agents/implementer?project=~", "/agents/reviewer?project=~", "/agents/verifier?project=~"]);
});

test("a user's thing that each project's catalog also holds is one row, the user's, and each list goes by name", async () => {
  const { container, side } = await buildSidebarAt(NO_ROW);
  expect(hrefsOf(container, "workflows")).toEqual(["/workflows/implement-ticket?project=%2Fwork%2Fbilling-api", "/workflows/release-notes?project=%2Fwork%2Fweb", "/workflows/triage?project=~"]);
  expect(hrefsOf(container, "agents")).toEqual([
    "/agents/codex-fixer?project=~",
    "/agents/implementer?project=~",
    "/agents/reviewer?project=~",
    "/agents/verifier?project=~",
    "/agents/writer?project=%2Fwork%2Fweb",
  ]);
  expect(hrefsOf(container, "skills")).toHaveLength(6);
  for (const [label, count] of [
    ["Workflows", 3],
    ["Agents", 5],
    ["Skills", 6],
    ["MCP servers", 3],
  ] as const) {
    expect(side.getByRole("button", { name: `${label} ${count}` })).toBeInTheDocument();
  }
});

test("a workflow with a warning shows 1 warning with its title, and one without shows none", async () => {
  const { container } = await buildSidebarAt(NO_ROW);
  const triage = linkAt(container, hrefOf("workflows", "triage"));
  expect(within(triage).getByText("1 warning")).toHaveAttribute("title", "sous check has a warning");
  const ticket = linkAt(container, hrefOf("workflows", "implement-ticket", billing));
  expect(within(ticket).queryByText(/warning|problem/)).toBeNull();
});

test("a workflow with problems shows 2 problems titled sous check failed, and one with two warnings shows 2 warnings with their count", async () => {
  const world = catalogWorld();
  const catalogs = world.catalogs as Record<string, Catalog>;
  for (const [dir, catalog] of Object.entries(catalogs)) {
    const workflows = catalog.workflows.map((row) => {
      if (row.name === "release-notes") return { ...row, problems: 2 };
      if (row.name === "triage") return { ...row, warnings: 2 };
      return row;
    });
    catalogs[dir] = { ...catalog, workflows };
  }
  const { container } = await buildSidebarAt(NO_ROW, world);
  const release = linkAt(container, hrefOf("workflows", "release-notes", web));
  expect(within(release).getByText("2 problems")).toHaveAttribute("title", "sous check failed");
  const triage = linkAt(container, hrefOf("workflows", "triage"));
  expect(within(triage).getByText("2 warnings")).toHaveAttribute("title", "sous check has 2 warnings");
});

test("an agent row shows its model without -codex, and an agent with no model shows none", async () => {
  const world = catalogWorld();
  const catalogs = world.catalogs as Record<string, Catalog>;
  catalogs[""] = { ...(catalogs[""] as Catalog), agents: (catalogs[""] as Catalog).agents.map(({ model, ...row }) => (row.name === "verifier" ? row : { ...row, model })) };
  const { container } = await buildSidebarAt(NO_ROW, world);
  expect(within(linkAt(container, hrefOf("agents", "codex-fixer"))).getByText("gpt-5.5")).toBeInTheDocument();
  expect(within(linkAt(container, hrefOf("agents", "reviewer"))).getByText("opus")).toBeInTheDocument();
  expect(linkAt(container, hrefOf("agents", "verifier")).querySelector(".age")).toBeNull();
});

test("each agent row draws E's avatar of 18 in its shape and color", async () => {
  const { container } = await buildSidebarAt(NO_ROW);
  for (const row of listed("agents")) {
    const avatar = row.avatar as Avatar;
    const drawn = linkAt(container, hrefOf("agents", row.name, row.project)).querySelector("svg.av");
    const { container: own } = render(<AvatarSvg spec={avatar} letter={row.name.charAt(0).toUpperCase()} size={18} />);
    expect(drawn?.outerHTML, row.name).toBe(own.querySelector("svg")?.outerHTML);
    expect(drawn?.querySelector("g")?.getAttribute("fill")).toBe(`var(--av-${avatar.color})`);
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
  for (const kind of KINDS) {
    for (const row of listed(kind)) {
      if (kind === "agents" && row.name === "reviewer") continue;
      expect(linkAt(container, hrefOf(kind, row.name, row.project)), `${kind} ${row.name}`).not.toHaveClass("on");
    }
  }
});

test("a user reviewer and a project reviewer are two rows with their own hrefs and the same text", async () => {
  const world = withWebReviewer();
  expect(listed("agents", world).filter((row) => row.name === "reviewer")).toHaveLength(2);
  const { container } = await buildSidebarAt("/agents/reviewer?project=%2Fwork%2Fweb", world);
  const user = linkAt(container, "/agents/reviewer?project=~");
  const project = linkAt(container, "/agents/reviewer?project=%2Fwork%2Fweb");
  expect(project.textContent).toBe(user.textContent);
  await waitFor(() => expect(project).toHaveClass("on"));
  expect(user).not.toHaveClass("on");
});

test("a user's row links with ?project=~ and a project's row with its dir, and only the clicked one is on", async () => {
  const clicks = userEvent.setup();
  const { container } = await buildSidebarAt(NO_ROW, withWebReviewer());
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

test("a click on a Build list's head folds its rows and opens them again, no head links to a page, and the fold is kept", async () => {
  const user = userEvent.setup();
  const { container, side } = await buildSidebarAt(NO_ROW);
  const head = side.getByRole("button", { name: `Workflows ${listed("workflows").length}` });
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
