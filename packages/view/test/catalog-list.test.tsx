import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentRow, McpRow, Project, SkillRow } from "../src/api/contract.ts";
import { CatalogList, type ListKind } from "../src/pages/catalog-list.tsx";
import { router } from "../src/router.tsx";
import { AvatarSvg } from "../src/ui/avatar.tsx";
import { renderAt } from "./helpers/app.tsx";
import { agentRows, agentViews, catalogHome, catalogPaths, mcpRows, skillRows, skillViews, workflowRows } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** The list of `kind` alone at /<kind>, with E's catalog served, once its rows show. */
async function listAt(kind: ListKind, gets: Record<string, unknown> = catalogPaths()) {
  const { container } = await renderAt(<CatalogList kind={kind} />, `/${kind}`, catalogHome, { gets });
  await vi.waitFor(() => expect(container.querySelectorAll(".rows a.row").length).toBeGreaterThan(0));
  return container;
}

/** The rows of the list, in the order the page shows them. */
const rowsOf = (container: HTMLElement) => [...container.querySelectorAll<HTMLAnchorElement>(".rows a.row")];

/** The text of a row's part: its name .t, its right side .r or its second line .s. */
const part = (row: HTMLElement, name: "t" | "r" | "s") => row.querySelector(`.${name}`)?.textContent ?? null;

/** The row named `name`. */
function rowNamed(container: HTMLElement, name: string): HTMLAnchorElement {
  const found = rowsOf(container).filter((row) => part(row, "t") === name);
  expect(found, name).toHaveLength(1);
  return found[0] as HTMLAnchorElement;
}

/** A row's href: its page, with ?project=<dir> for a project's thing and ?project=~ for a user's. */
const hrefOf = (kind: string, name: string, project?: Project) => `/${kind}/${name}?project=${project ? encodeURIComponent(project.dir) : "~"}`;

const lists: Array<[ListKind, Array<{ name: string }>]> = [
  ["workflows", workflowRows],
  ["agents", agentRows],
  ["skills", skillRows],
  ["mcp", mcpRows],
];

test.each(lists)("the %s list shows its rows in catalog order", async (kind, rows) => {
  const container = await listAt(kind);
  expect(rowsOf(container).map((row) => part(row, "t"))).toEqual(rows.map((row) => row.name));
});

test("a workflow row shows its project, or every project for a user's, and its description", async () => {
  const container = await listAt("workflows");
  const ticket = rowNamed(container, "implement-ticket");
  expect(part(ticket, "r")).toBe("billing-api");
  expect(part(ticket, "s")).toBe(workflowRows[0]?.description);
  expect(part(rowNamed(container, "release-notes"), "r")).toBe("web");
  expect(part(rowNamed(container, "triage"), "r")).toBe("every project");
});

test.each([
  ["workflows", workflowRows],
  ["agents", agentRows],
  ["skills", skillRows],
] as Array<[ListKind, Array<{ name: string; project?: Project }>]>)(
  "a row of the %s list links with ?project=<dir> for a project's thing and ?project=~ for a user's",
  async (kind, rows) => {
    const container = await listAt(kind);
    for (const row of rows) expect(rowNamed(container, row.name).getAttribute("href"), row.name).toBe(hrefOf(kind, row.name, row.project));
    expect(rows.some((row) => row.project)).toBe(true);
    expect(rows.some((row) => !row.project)).toBe(true);
  },
);

test("an MCP row links to its server with no ?project", async () => {
  const container = await listAt("mcp");
  for (const row of mcpRows) expect(rowNamed(container, row.name).getAttribute("href")).toBe(`/mcp/${row.name}`);
});

test("an agent row shows its program and model, or only the program with no model", async () => {
  const bare: AgentRow = { ...(agentRows.find((row) => row.name === "verifier") as AgentRow), name: "plain" };
  delete bare.model;
  const container = await listAt("agents", { ...catalogPaths(), "/api/agents": [...agentRows, bare] });
  expect(part(rowNamed(container, "implementer"), "r")).toBe("Claude Code, sonnet");
  expect(part(rowNamed(container, "reviewer"), "r")).toBe("Claude Code, opus");
  expect(part(rowNamed(container, "codex-fixer"), "r")).toBe("Codex, gpt-5.5-codex");
  expect(part(rowNamed(container, "plain"), "r")).toBe("Claude Code");
  expect(part(rowNamed(container, "writer"), "s")).toBe(agentViews.writer?.description);
});

test("each agent row draws its avatar at 20 in its shape and color", async () => {
  const container = await listAt("agents");
  for (const row of agentRows) {
    const drawn = rowNamed(container, row.name).querySelector("svg.av");
    const { container: own } = render(<AvatarSvg spec={row.avatar} letter={row.name.charAt(0).toUpperCase()} size={20} />);
    expect(drawn?.outerHTML, row.name).toBe(own.querySelector("svg")?.outerHTML);
  }
});

test("New agent is aria-disabled, shows its hint on keyboard focus, and goes nowhere", async () => {
  const user = userEvent.setup();
  const container = await listAt("agents");
  const button = within(container).getByRole("button", { name: /New agent/ });
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button.closest(".head .actions")).not.toBeNull();

  for (let tab = 0; tab < 20 && document.activeElement !== button; tab++) await user.tab();
  expect(button).toHaveFocus();
  expect(await screen.findByText("Creating agents from the page comes later", {}, { timeout: 2000 })).toBeInTheDocument();

  const before = router.state.location.href;
  await user.click(button);
  expect(router.state.location.href).toBe(before);
});

test("a skill row says who uses it, or no agent lists it", async () => {
  const shared: SkillRow = { ...(skillRows.find((row) => row.name === "implementing") as SkillRow), name: "shared" };
  shared.usedBy = [...shared.usedBy, ...(skillViews.reviewing?.usedBy ?? [])];
  const container = await listAt("skills", { ...catalogPaths(), "/api/skills": [...skillRows, shared] });
  expect(part(rowNamed(container, "implementing"), "r")).toBe("used by implementer");
  expect(part(rowNamed(container, "shared"), "r")).toBe("used by implementer, reviewer");
  expect(part(rowNamed(container, "security-review"), "r")).toBe("no agent lists it");
  expect(part(rowNamed(container, "reviewing"), "s")).toBe(skillViews.reviewing?.description);
});

test("an MCP row shows its kind and masked address, and no tool count", async () => {
  const container = await listAt("mcp");
  const linear = rowNamed(container, "linear");
  expect(part(linear, "r")).toBe("http");
  expect(part(linear, "s")).toBe("https://mcp.linear.app/mcp");
  expect(part(rowNamed(container, "github"), "s")).toBe("https://api.githubcopilot.com/mcp/");
  const slack = rowNamed(container, "slack");
  expect(part(slack, "r")).toBe("stdio");
  expect(part(slack, "s")).toBe("npx @slack/mcp-server");
  expect(container.textContent).not.toMatch(/tools/i);
});

test("an MCP row with several configs lists their distinct kinds and shows the first address", async () => {
  const linear = mcpRows.find((row) => row.name === "linear") as McpRow;
  const first = linear.configs[0] as McpRow["configs"][number];
  const several: McpRow = {
    name: "mixed",
    configs: [
      { ...first, kind: "stdio", address: "npx mixed-server" },
      { ...first, kind: "http", address: "https://mixed.example/mcp" },
      { ...first, kind: "stdio", address: "npx other-server" },
    ],
  };
  const container = await listAt("mcp", { ...catalogPaths(), "/api/mcp": [...mcpRows, several] });
  const row = rowNamed(container, "mixed");
  expect(part(row, "r")).toBe("stdio, http");
  expect(part(row, "s")).toBe("npx mixed-server");
});
