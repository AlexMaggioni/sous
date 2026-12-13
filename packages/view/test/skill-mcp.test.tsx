import type { McpView, SkillView } from "@sous-run/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { McpPage } from "../src/pages/mcp.tsx";
import { SkillPage } from "../src/pages/skill.tsx";
import { fetched, renderAt, type World } from "./helpers/app.tsx";
import { avatars, billing, catalogWorld, detailPath, skillViews, web } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** The ?project of a page link: the dir, encoded, or ~ for the user's. */
const searchOf = (place: string) => (place === "~" ? "~" : encodeURIComponent(place));

/** The href of an agent chip: the agent's page at `place`, a project's dir or ~ for the user's. */
const agentHref = (name: string, place = "~") => `/agents/${name}?project=${searchOf(place)}`;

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

/** The texts of the dts of `list`, in order. */
const termsOf = (list: Element) => [...list.querySelectorAll("dt")].map((term) => term.textContent);

/** Checks that `link` is an agent chip of `name` at `place` with its 18 px avatar in its color. */
function expectChip(link: HTMLElement, name: string, place = "~") {
  expect(link).toHaveClass("chip");
  expect(link).toHaveAttribute("href", agentHref(name, place));
  const svg = link.querySelector("svg.av");
  expect(svg).not.toBeNull();
  expect(svg).toHaveAttribute("width", "18");
  expect(svg?.querySelector("g")).toHaveAttribute("fill", `var(--av-${avatars[name]?.color})`);
}

/**
 * The Used by dd of the page's one block, once it holds what the agents' reads gave: a chip, or
 * the line that no agent lists the thing.
 */
async function usedByOf(block: Element): Promise<HTMLElement> {
  const used = valueOf(block, "Used by");
  await waitFor(() => expect(used.textContent).not.toBe(""));
  return used;
}

/** The skill page of `name` at `place`, a project's dir or ~ for the user's, with the server answering `world`. */
async function skillAt(name: string, place = "~", world: World = catalogWorld()) {
  const project = place === "~" ? undefined : place;
  const { container } = await renderAt(<SkillPage name={name} project={project} />, `/skills/${name}${project ? `?project=${searchOf(place)}` : ""}`, world);
  const blocks = await blocksOf(container, name);
  expect(blocks).toHaveLength(1);
  return { container, block: blocks[0] as Element };
}

/** The MCP page of `name` at `place`, a project's dir or ~ for the user's, with the server answering `world`. */
async function mcpAt(name: string, place = "~", world: World = catalogWorld()) {
  const project = place === "~" ? undefined : place;
  const { container } = await renderAt(<McpPage name={name} project={project} />, `/mcp/${name}${project ? `?project=${searchOf(place)}` : ""}`, world);
  const blocks = await blocksOf(container, name);
  expect(blocks).toHaveLength(1);
  return { container, block: blocks[0] as Element };
}

test("reviewing shows its File, its harness and a reviewer chip with an avatar, linking to the user's reviewer", async () => {
  const { block } = await skillAt("reviewing");
  const view = skillViews.reviewing as SkillView;
  expect(screen.getByText(view.description ?? "")).toHaveClass("sub");
  expect(termsOf(block)).toEqual(["File", "Harness", "Used by"]);
  const file = valueOf(block, "File");
  expect(file).toHaveTextContent(/^~\/\.claude\/skills\/reviewing\/SKILL\.md$/);
  expect(file).toHaveClass("mono");
  expect(valueOf(block, "Harness")).toHaveTextContent(/^Claude Code$/);
  const used = await usedByOf(block);
  const links = within(used).getAllByRole("link");
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveAccessibleName("reviewer");
  expectChip(links[0] as HTMLElement, "reviewer");
});

test("Used by reads each agent of the place's catalog, and lists the agents whose skills line names the skill", async () => {
  const { block } = await skillAt("implementing");
  const used = await usedByOf(block);
  const links = within(used).getAllByRole("link");
  expect(links).toHaveLength(1);
  expectChip(within(used).getByRole("link", { name: "implementer" }), "implementer");
  expect(fetched).toContain("/api/v1/catalog");
  for (const name of ["implementer", "reviewer", "verifier", "codex-fixer"]) expect(fetched).toContain(`/api/v1${detailPath("agents", name)}`);
  // writer is web's, so a run of the user's does not find it, and the page does not read it.
  expect(fetched).not.toContain(`/api/v1${detailPath("agents", "writer")}`);
});

test("an agent whose read fails does not count as using the skill, and the page still shows the rest", async () => {
  const world = catalogWorld();
  world.details = { ...world.details };
  delete world.details[detailPath("agents", "reviewer")];
  const { block } = await skillAt("reviewing", "~", world);
  const used = await usedByOf(block);
  expect(used).toHaveTextContent("No agent lists it. Agents with every skill, such as Codex ones, still load it.");
  expect(within(used).queryAllByRole("link")).toHaveLength(0);
});

test("security-review says no agent lists it, and that agents with every skill still load it", async () => {
  const { block } = await skillAt("security-review");
  const used = await usedByOf(block);
  expect(used).toHaveTextContent("No agent lists it. Agents with every skill, such as Codex ones, still load it.");
  expect(within(used).queryAllByRole("link")).toHaveLength(0);
});

test("a skill with ?project reads that project's skill, and lists that project's agents with their project", async () => {
  const { block } = await skillAt("release-notes", web.dir);
  expect(fetched).toContain(`/api/v1${detailPath("skills", "release-notes", web.dir)}`);
  expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(web.dir)}`);
  // A project's file outside the home folder shows whole.
  expect(valueOf(block, "File")).toHaveTextContent(/^\/work\/web\/\.claude\/skills\/release-notes\/SKILL\.md$/);
  const used = await usedByOf(block);
  const links = within(used).getAllByRole("link");
  expect(links).toHaveLength(1);
  expectChip(links[0] as HTMLElement, "writer", web.dir);
});

test("slack shows its kind, address, file and harness as served, a writer chip, and no Tools, Scope or Secrets", async () => {
  const { container, block } = await mcpAt("slack", web.dir);
  expect(fetched).toContain(`/api/v1${detailPath("mcp", "slack", web.dir)}`);
  expect(termsOf(block)).toEqual(["Kind", "Address", "File", "Harness", "Used by"]);
  expect(valueOf(block, "Kind")).toHaveTextContent(/^stdio$/);
  expect(valueOf(block, "Address")).toHaveTextContent(/^npx @slack\/mcp-server$/);
  expect(valueOf(block, "Address")).toHaveClass("mono");
  expect(valueOf(block, "File")).toHaveTextContent(/^\/work\/web\/\.mcp\.json$/);
  expect(valueOf(block, "Harness")).toHaveTextContent(/^Claude Code$/);
  const used = await usedByOf(block);
  const links = within(used).getAllByRole("link");
  expect(links).toHaveLength(1);
  expectChip(links[0] as HTMLElement, "writer", web.dir);
  expect(container).not.toHaveTextContent("Tools");
  expect(container).not.toHaveTextContent("Scope");
  expect(container).not.toHaveTextContent("Secrets");
});

test("linear shows its http address, its file under the home folder as ~/..., and the user's implementer", async () => {
  const { block } = await mcpAt("linear");
  expect(fetched).toContain(`/api/v1${detailPath("mcp", "linear")}`);
  expect(valueOf(block, "Kind")).toHaveTextContent(/^http$/);
  expect(valueOf(block, "Address")).toHaveTextContent(/^https:\/\/mcp\.linear\.app\/mcp$/);
  expect(valueOf(block, "File")).toHaveTextContent(/^~\/\.claude\.json$/);
  const used = await usedByOf(block);
  const links = within(used).getAllByRole("link");
  expect(links).toHaveLength(1);
  expectChip(links[0] as HTMLElement, "implementer");
});

test("linear read with a project's ?project links its agents with that project", async () => {
  const { block } = await mcpAt("linear", billing.dir);
  expect(fetched).toContain(`/api/v1${detailPath("mcp", "linear", billing.dir)}`);
  const used = await usedByOf(block);
  expectChip(within(used).getByRole("link", { name: "implementer" }), "implementer", billing.dir);
});

test("github says that no agent lists it, in one block of five rows", async () => {
  const { container, block } = await mcpAt("github");
  expect(container.querySelectorAll("dl.kv.wide")).toHaveLength(1);
  expect(termsOf(block)).toEqual(["Kind", "Address", "File", "Harness", "Used by"]);
  const used = await usedByOf(block);
  expect(used).toHaveTextContent(/^No agent lists it\.$/);
  expect(within(used).queryAllByRole("link")).toHaveLength(0);
});

test("a Codex server shows Codex as its harness", async () => {
  const world = catalogWorld();
  const codex: McpView = { name: "docs", file: "/home/me/.codex/config.toml", harness: "codex", kind: "stdio", address: "npx docs-mcp" };
  world.details = { ...world.details, [detailPath("mcp", "docs")]: codex };
  const { block } = await mcpAt("docs", "~", world);
  expect(valueOf(block, "Harness")).toHaveTextContent(/^Codex$/);
  expect(valueOf(block, "File")).toHaveTextContent(/^~\/\.codex\/config\.toml$/);
});

test("an MCP name the server does not hold shows No such server", async () => {
  const { container } = await renderAt(<McpPage name="nope" />, "/mcp/nope", catalogWorld());
  expect(await within(container).findByRole("heading", { level: 1, name: "No such server" })).toBeInTheDocument();
});

/** The skill page of reviewing with `body` as its body, served at its path with no search. */
async function skillWithBody(body: string) {
  const skill: SkillView = { ...(skillViews.reviewing as SkillView), body };
  const world = catalogWorld();
  world.details = { ...world.details, [detailPath("skills", "reviewing")]: skill };
  const { container } = await renderAt(<SkillPage name="reviewing" />, "/skills/reviewing", world);
  await within(container).findByRole("heading", { level: 1, name: "reviewing" });
  await within(container).findByText("File");
  return container;
}

/** The .sec of the page whose h2 is `title`, or undefined when none is. */
const sectionOf = (container: HTMLElement, title: string) =>
  [...container.querySelectorAll(".sec")].find((sec) => sec.querySelector(":scope > h2")?.textContent === title) as HTMLElement | undefined;

/** The text of each element `selector` under `box`, in order. */
const textsOf = (box: Element, selector: string) => [...box.querySelectorAll(selector)].map((found) => found.textContent);

test("a skill's body shows under Instructions, after File and Used by, with its heading, list, code block and table as elements", async () => {
  const body = [
    "# Reviewing",
    "Read the diff, then the code around each change.",
    "## What blocks",
    "- a bug\n- a missing test\n- a broken contract",
    "```sh\ngit diff main...HEAD\n```",
    "| Kind | Where |\n| --- | --- |\n| bug | the file and the line |",
  ].join("\n\n");
  const container = await skillWithBody(`${body}\n`);
  const instructions = sectionOf(container, "Instructions");
  expect(instructions, "an Instructions section").toBeDefined();
  const sections = [...container.querySelectorAll(".sec")];
  const rows = sections.findIndex((sec) => sec.querySelector("dl.kv.wide"));
  expect(rows).toBeGreaterThanOrEqual(0);
  expect(sections.indexOf(instructions as HTMLElement)).toBe(rows + 1);
  const doc = (instructions as HTMLElement).querySelector(".doc") as HTMLElement;
  expect(doc).not.toBeNull();
  expect(within(doc).getByRole("heading", { level: 1, name: "Reviewing" })).toBeInTheDocument();
  expect(within(doc).getByRole("heading", { level: 2, name: "What blocks" })).toBeInTheDocument();
  expect(textsOf(doc, "p")).toEqual(["Read the diff, then the code around each change."]);
  expect(textsOf(doc, "ul > li")).toEqual(["a bug", "a missing test", "a broken contract"]);
  expect(textsOf(doc, "pre > code")).toEqual(["git diff main...HEAD\n"]);
  expect(textsOf(doc, "th")).toEqual(["Kind", "Where"]);
  expect(textsOf(doc, "td")).toEqual(["bug", "the file and the line"]);
});

test.each(["", " \n\t\n"])("a skill's body of %j shows no Instructions section", async (body) => {
  const container = await skillWithBody(body);
  expect(container.querySelector("dl.kv.wide")).not.toBeNull();
  expect(sectionOf(container, "Instructions")).toBeUndefined();
  expect(container.querySelector(".doc")).toBeNull();
});

test("raw HTML in a skill's body shows as text", async () => {
  const container = await skillWithBody('Run it.\n\n<script>alert("hi")</script>\n\n<img src=x onerror=alert(1)>\n');
  const doc = sectionOf(container, "Instructions")?.querySelector(".doc");
  expect(doc).toBeInstanceOf(HTMLElement);
  expect(doc?.querySelector("script, img, [onerror]")).toBeNull();
  expect(doc?.textContent).toContain('<script>alert("hi")</script>');
  expect(doc?.textContent).toContain("<img src=x onerror=alert(1)>");
});
