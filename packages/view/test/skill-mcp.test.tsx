import { screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { McpConfig, McpView, Project } from "../src/api/contract.ts";
import { McpPage } from "../src/pages/mcp.tsx";
import { SkillPage } from "../src/pages/skill.tsx";
import { renderAt } from "./helpers/app.tsx";
import { avatars, catalogHome, catalogPaths, mcpViews, skillViews, web } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** The href of an agent chip: the agent's page, with ?project=<dir> for a project's agent and ?project=~ for a user's. */
const agentHref = (name: string, project?: Project) => `/agents/${name}?project=${project ? encodeURIComponent(project.dir) : "~"}`;

/** The dd that follows the dt of `label` in `list`, which must hold exactly one such dt. */
function valueOf(list: Element, label: string): HTMLElement {
  const terms = [...list.querySelectorAll("dt")].filter((term) => term.textContent === label);
  expect(terms, label).toHaveLength(1);
  const value = terms[0]?.nextElementSibling;
  expect(value?.tagName).toBe("DD");
  return value as HTMLElement;
}

/** The page's dl.kv.wide blocks, in the order they show, once the page's h1 shows `name`. */
async function blocksOf(container: HTMLElement, name: string): Promise<Element[]> {
  await within(container).findByRole("heading", { level: 1, name });
  return [...container.querySelectorAll("dl.kv.wide")];
}

/** The one dl.kv.wide that holds a dt of `label`. */
function blockWith(blocks: Element[], label: string): Element {
  const found = blocks.filter((block) => [...block.querySelectorAll("dt")].some((term) => term.textContent === label));
  expect(found, label).toHaveLength(1);
  return found[0] as Element;
}

/** The texts of the dts of `list`, in order. */
const termsOf = (list: Element) => [...list.querySelectorAll("dt")].map((term) => term.textContent);

/** Checks that `link` is an agent chip of `name` with its 18 px avatar in `avatar`'s color. */
function expectChip(link: HTMLElement, name: string, project?: Project) {
  expect(link).toHaveClass("chip");
  expect(link).toHaveAttribute("href", agentHref(name, project));
  const svg = link.querySelector("svg.av");
  expect(svg).not.toBeNull();
  expect(svg).toHaveAttribute("width", "18");
  expect(svg?.querySelector("g")).toHaveAttribute("fill", `var(--av-${avatars[name]?.color})`);
}

test("reviewing shows its File and a reviewer chip with an avatar, linking to the user's reviewer", async () => {
  const { container } = await renderAt(<SkillPage name="reviewing" />, "/skills/reviewing", catalogHome, { gets: catalogPaths() });
  const view = skillViews.reviewing;
  const blocks = await blocksOf(container, "reviewing");
  expect(screen.getByText(view?.description ?? "")).toHaveClass("sub");
  const block = blockWith(blocks, "File");
  const file = valueOf(block, "File");
  expect(file).toHaveTextContent((view?.file ?? "").replace(catalogHome.userHome, "~"));
  expect(file).toHaveClass("mono");
  const used = valueOf(block, "Used by");
  const links = within(used).getAllByRole("link");
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveTextContent("reviewer");
  expectChip(links[0] as HTMLElement, "reviewer");
});

test("security-review says no agent lists it, and that agents with every skill still load it", async () => {
  const { container } = await renderAt(<SkillPage name="security-review" />, "/skills/security-review", catalogHome, { gets: catalogPaths() });
  const used = valueOf(blockWith(await blocksOf(container, "security-review"), "Used by"), "Used by");
  expect(used).toHaveTextContent("No agent lists it. Agents with every skill, such as Codex ones, still load it.");
  expect(within(used).queryAllByRole("link")).toHaveLength(0);
});

test("slack shows its kind, address, scope and masked env as served, a writer chip, and no Tools", async () => {
  const { container } = await renderAt(<McpPage name="slack" />, "/mcp/slack", catalogHome, { gets: catalogPaths() });
  const blocks = await blocksOf(container, "slack");
  const config = blockWith(blocks, "Kind");
  expect(valueOf(config, "Kind")).toHaveTextContent(/^stdio$/);
  expect(valueOf(config, "Address")).toHaveTextContent(/^npx @slack\/mcp-server$/);
  expect(valueOf(config, "Scope")).toHaveTextContent(/^project web$/);
  expect(valueOf(config, "Secrets")).toHaveTextContent(/^SLACK_TOKEN=xoxb-••••••••$/);
  const used = valueOf(blockWith(blocks, "Used by"), "Used by");
  const links = within(used).getAllByRole("link");
  expect(links).toHaveLength(1);
  expectChip(links[0] as HTMLElement, "writer", web);
  expect(container).not.toHaveTextContent("Tools");
});

test("github shows Secrets none and that no agent lists it", async () => {
  const { container } = await renderAt(<McpPage name="github" />, "/mcp/github", catalogHome, { gets: catalogPaths() });
  const blocks = await blocksOf(container, "github");
  expect(valueOf(blockWith(blocks, "Kind"), "Secrets")).toHaveTextContent(/^none$/);
  const used = valueOf(blockWith(blocks, "Used by"), "Used by");
  expect(used).toHaveTextContent(/^No agent lists it\.$/);
  expect(within(used).queryAllByRole("link")).toHaveLength(0);
});

test("a one-config server's Used by is the last row of the dl that holds its Secrets, as in E's pageMcp", async () => {
  const { container } = await renderAt(<McpPage name="github" />, "/mcp/github", catalogHome, { gets: catalogPaths() });
  const blocks = await blocksOf(container, "github");
  expect(blocks).toHaveLength(1);
  expect(blockWith(blocks, "Used by")).toBe(blockWith(blocks, "Secrets"));
  expect(termsOf(blocks[0] as Element)).toEqual(["Kind", "Address", "Scope", "Secrets", "Used by"]);
});

test("a name with a claude user http config and a codex user stdio config shows two blocks in that order, Used by once after the second's Secrets", async () => {
  const claude: McpConfig = {
    program: "claude",
    scope: "user",
    file: "/home/me/.claude/.claude.json",
    kind: "http",
    address: "https://mcp.example.com/mcp",
    env: {},
    headers: { Authorization: "Bearer ••••••••" },
  };
  const codex: McpConfig = {
    program: "codex",
    scope: "user",
    file: "/home/me/.codex/config.toml",
    kind: "stdio",
    address: "npx example-mcp",
    env: { EXAMPLE_KEY: "ex-••••••••", EXAMPLE_HOST: "example.com" },
    headers: {},
  };
  const both: McpView = { name: "both", configs: [claude, codex], usedBy: mcpViews.linear?.usedBy ?? [] };
  const { container } = await renderAt(<McpPage name="both" />, "/mcp/both", catalogHome, { gets: { ...catalogPaths(), "/api/mcp/both": both } });
  const blocks = await blocksOf(container, "both");
  const configs = blocks.filter((block) => [...block.querySelectorAll("dt")].some((term) => term.textContent === "Kind"));
  expect(configs).toHaveLength(2);
  const [first, second] = configs as [Element, Element];
  expect(valueOf(first, "Kind")).toHaveTextContent(/^http$/);
  expect(valueOf(first, "Address")).toHaveTextContent(/^https:\/\/mcp\.example\.com\/mcp$/);
  expect(valueOf(first, "Scope")).toHaveTextContent(/^user$/);
  expect([...valueOf(first, "Secrets").children].map((line) => line.textContent)).toEqual(["Authorization=Bearer ••••••••"]);
  expect(valueOf(second, "Kind")).toHaveTextContent(/^stdio$/);
  expect(valueOf(second, "Address")).toHaveTextContent(/^npx example-mcp$/);
  expect([...valueOf(second, "Secrets").children].map((line) => line.textContent)).toEqual(["EXAMPLE_KEY=ex-••••••••", "EXAMPLE_HOST=example.com"]);
  // The shared Used by comes once, as the last row of the second config's dl, after its Secrets.
  expect(blocks).toHaveLength(2);
  const used = blockWith(blocks, "Used by");
  expect(used).toBe(second);
  expect(termsOf(first)).toEqual(["Kind", "Address", "Scope", "Secrets"]);
  expect(termsOf(second)).toEqual(["Kind", "Address", "Scope", "Secrets", "Used by"]);
  expectChip(within(valueOf(used, "Used by")).getByRole("link", { name: "implementer" }), "implementer");
});

test("a local config shows local to web, and lists its env lines, then its header lines", async () => {
  const mixed: McpConfig = {
    program: "claude",
    scope: "local",
    project: web,
    file: "/home/me/.claude.json",
    kind: "sse",
    address: "https://mcp.example.com/sse",
    env: { TOKEN: "tk-••••••••" },
    headers: { "X-Key": "xk-••••••••" },
  };
  const view: McpView = { name: "mixed", configs: [mixed], usedBy: [] };
  const { container } = await renderAt(<McpPage name="mixed" />, "/mcp/mixed", catalogHome, { gets: { ...catalogPaths(), "/api/mcp/mixed": view } });
  const config = blockWith(await blocksOf(container, "mixed"), "Kind");
  expect(valueOf(config, "Scope")).toHaveTextContent(/^local to web$/);
  expect([...valueOf(config, "Secrets").children].map((line) => line.textContent)).toEqual(["TOKEN=tk-••••••••", "X-Key=xk-••••••••"]);
});
