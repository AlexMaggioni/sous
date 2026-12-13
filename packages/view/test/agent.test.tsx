/// <reference types="node" />
import type { AgentView, Avatar } from "@sous-run/sdk";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { AgentPage } from "../src/pages/agent.tsx";
import { AvatarSvg } from "../src/ui/avatar.tsx";
import { fetched, renderAt } from "./helpers/app.tsx";
import { agentViews, billing, catalogWorld, detailPath, web } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const view = (name: string) => agentViews[name] as AgentView;

/** An avatar as GET /agents/<name> answers it: the avatar, the keys sous picked from the name, and the line as written. */
type ViewAvatar = AgentView["avatar"];

/** The avatar of a half-bad line: its shape as written, and its color picked from the name in place of pink. */
const HALF_BAD: ViewAvatar = { shape: "square", color: "teal", picked: { shape: false, color: true }, line: "avatar: { shape: square, color: pink }" };

/** The person's home folder, from the server's home /home/me/.sous. */
const HOME = "/home/me";

/** The ?project of a page link: the dir, encoded, or ~ for the user's. */
const searchOf = (place: string) => (place === "~" ? "~" : encodeURIComponent(place));

/**
 * The agent page of `agent` alone at `place`, a project's dir or ~ for the user's, with the server
 * answering E's catalog and `agent` at its own detail path, so a test can serve a view E's catalog
 * does not hold. Waits until the page shows its h1.
 */
async function agentPage(agent: AgentView, place = "~") {
  const world = catalogWorld();
  const path = detailPath("agents", agent.name, place === "~" ? undefined : place);
  world.details = { ...world.details, [path]: agent };
  const page = `/agents/${agent.name}?project=${searchOf(place)}`;
  const { container, unmount } = await renderAt(<AgentPage name={agent.name} project={place} />, page, world);
  const main = within(container);
  await main.findByRole("heading", { level: 1, name: agent.name });
  return { container, main, unmount };
}

/** The dd of the row `label` of the page's kv list. */
function row(container: HTMLElement, label: string): HTMLElement {
  const dt = [...container.querySelectorAll("dl.kv dt")].find((one) => one.textContent === label);
  expect(dt, label).toBeDefined();
  const dd = dt?.nextElementSibling;
  expect(dd?.tagName).toBe("DD");
  return dd as HTMLElement;
}

/** The one link of `container` at `href`. */
function linkAt(container: HTMLElement, href: string): HTMLAnchorElement {
  const links = [...container.querySelectorAll("a")].filter((link) => link.getAttribute("href") === href);
  expect(links, href).toHaveLength(1);
  return links[0] as HTMLAnchorElement;
}

/** The g of an avatar as AvatarSvg draws it: its fill and its path (G6). */
function drawn(avatar: Avatar): string {
  const { container, unmount } = render(<AvatarSvg spec={avatar} size={24} />);
  const g = container.querySelector("svg.av g")?.outerHTML ?? "";
  unmount();
  return g;
}

/** The div of the avatar block whose whole text is `text`, such as "hex, lavender". */
const lineOf = (dd: HTMLElement, text: string) => within(dd).getByText((_, element) => element?.tagName === "DIV" && element.textContent === text);

/** The section of the page headed `title`. */
const section = (main: ReturnType<typeof within>, title: string) => main.getByRole("heading", { level: 2, name: title }).closest(".sec") as HTMLElement;

/** The titles of the page's sections after its rows, in order. */
function sectionsAfterRows(container: HTMLElement): Array<string | null | undefined> {
  const page = container.querySelector(".page") as HTMLElement;
  const sections = [...page.querySelectorAll(":scope > .sec")];
  const rows = sections.findIndex((sec) => sec.querySelector(":scope > dl.kv.wide"));
  expect(rows).toBeGreaterThanOrEqual(0);
  return sections.slice(rows + 1).map((sec) => sec.querySelector(":scope > h2")?.textContent);
}

test("the rows show the agent's avatar, where its file is, then its harness, model, effort, tools, skills and MCP servers", async () => {
  const { container } = await agentPage(view("reviewer"));
  expect([...container.querySelectorAll("dl.kv.wide dt")].map((dt) => dt.textContent)).toEqual(["Avatar", "File", "Harness", "Model", "Effort", "Tools", "Skills", "MCP servers"]);
});

test("reviewer, read in billing, shows its rows, its skill chip, no MCP server, its file, its instructions and the workflow that uses it", async () => {
  const reviewer = view("reviewer");
  const { container, main } = await agentPage(reviewer, billing.dir);
  const head = container.querySelector(".head") as HTMLElement;
  const avatar = head.querySelector(".h-av svg.av");
  expect(avatar).toHaveAttribute("width", "36");
  expect(avatar?.querySelector("g")?.getAttribute("fill")).toBe(`var(--av-${reviewer.avatar.color})`);
  expect(main.getByText(reviewer.description as string)).toHaveClass("sub");

  expect(row(container, "Harness")).toHaveTextContent(/^Claude Code$/);
  expect(row(container, "Model")).toHaveTextContent(/^opus$/);
  expect(row(container, "Effort")).toHaveTextContent(/^high$/);
  const tools = row(container, "Tools");
  expect(within(tools).getByText("Read, Grep, Glob, Bash(git diff:*)")).toHaveClass("mono");
  const skill = linkAt(row(container, "Skills"), `/skills/reviewing?project=${encodeURIComponent(billing.dir)}`);
  expect(skill).toHaveClass("chip");
  expect(skill).toHaveTextContent(/^reviewing$/);
  expect(skill.querySelector("svg")).not.toBeNull();
  const mcp = row(container, "MCP servers");
  expect(mcp).toHaveTextContent(/^none$/);
  expect(mcp.querySelector("a")).toBeNull();
  expect(row(container, "File")).toHaveTextContent(reviewer.file.replace(HOME, "~"));
  expect(row(container, "File")).toHaveClass("mono");

  // The instructions render as a document: each paragraph of the file is a p with its whole text,
  // and the document holds nothing else.
  const instructions = section(main, "Instructions").querySelector(".doc");
  expect(instructions).not.toBeNull();
  expect(instructions?.querySelector(".pre")).toBeNull();
  expect([...(instructions?.querySelectorAll(":scope > *") ?? [])].map((el) => [el.tagName, el.textContent])).toEqual(
    reviewer.instructions.split("\n\n").map((text) => ["P", text]),
  );
  expect(main.queryByRole("heading", { level: 2, name: "sous check" })).toBeNull();

  // Used by links each workflow a run in billing can use with a step that names the agent.
  const usedBy = section(main, "Used by 1");
  const workflow = linkAt(usedBy, `/workflows/implement-ticket?project=${encodeURIComponent(billing.dir)}`);
  expect(within(workflow).getByText("implement-ticket")).toBeInTheDocument();
  expect(within(workflow).getByText(reviewer.usedBy[0]?.description as string)).toBeInTheDocument();
});

test("implementer's instructions render as a document: its numbered steps are an ol, between its two paragraphs", async () => {
  const implementer = view("implementer");
  const { container, main } = await agentPage(implementer, billing.dir);
  const instructions = section(main, "Instructions");
  const doc = instructions.querySelector(".doc") as HTMLElement;
  expect(doc).not.toBeNull();
  const [first, steps, last] = implementer.instructions.split("\n\n") as [string, string, string];
  // The document is exactly the first paragraph, the list and the last paragraph.
  expect([...doc.querySelectorAll(":scope > *")].map((el) => el.tagName)).toEqual(["P", "OL", "P"]);
  expect([...doc.querySelectorAll(":scope > p")].map((p) => p.textContent)).toEqual([first, last]);
  const items = [...doc.querySelectorAll(":scope > ol > li")].map((li) => li.textContent);
  expect(items).toEqual(steps.split("\n").map((line) => line.replace(/^\d+\. /, "")));
  // The section keeps its place: after the rows, before Used by.
  expect(sectionsAfterRows(container)).toEqual(["Instructions", "Used by 1"]);
});

test("codex-fixer runs on Codex with every tool, Codex's skills text, and no workflow that uses it", async () => {
  const { container, main } = await agentPage(view("codex-fixer"));
  expect(row(container, "Harness")).toHaveTextContent(/^Codex$/);
  expect(row(container, "Model")).toHaveTextContent(/^gpt-5\.5-codex$/);
  expect(row(container, "Tools")).toHaveTextContent(/^all$/);
  expect(row(container, "Skills")).toHaveTextContent(/^all \(Codex has no per-agent skill list\)$/);
  expect(row(container, "Skills").querySelector("a")).toBeNull();
  const usedBy = section(main, "Used by 0");
  expect(within(usedBy).getByText("No workflow uses it yet.")).toBeInTheDocument();
  expect(usedBy).not.toHaveTextContent(/team/i);
  expect(usedBy.querySelector("a")).toBeNull();
});

test("writer's MCP chip links to slack in its project, and its skill chip to the skill of its project", async () => {
  const writer = view("writer");
  const { container } = await agentPage(writer, web.dir);
  const slack = linkAt(row(container, "MCP servers"), `/mcp/slack?project=${encodeURIComponent(web.dir)}`);
  expect(slack).toHaveClass("chip");
  expect(slack).toHaveTextContent(/^slack$/);
  expect(slack.querySelector("svg")).not.toBeNull();
  expect(linkAt(row(container, "Skills"), `/skills/release-notes?project=${encodeURIComponent(web.dir)}`)).toHaveClass("chip");
});

test("an MCP server the catalog does not list, such as one in the agent's own file, shows as a plain name with no link", async () => {
  const { container } = await agentPage({ ...view("reviewer"), mcpServers: ["linear", "own-tools"] });
  expect(fetched).toContain("/api/v1/catalog");
  const servers = row(container, "MCP servers");
  // linear is the user's configured server, so the catalog lists it and its chip links.
  expect(linkAt(servers, "/mcp/linear?project=~")).toHaveTextContent(/^linear$/);
  const own = within(servers).getByText("own-tools");
  expect(own.closest("a")).toBeNull();
  expect(own).toHaveClass("chip");
  expect(servers.querySelectorAll("a")).toHaveLength(1);
});

test("an MCP server that a project's catalog lists links there, and the user's catalog alone does not make it link", async () => {
  const writer = view("writer");
  const inWeb = await agentPage(writer, web.dir);
  expect(fetched).toContain(`/api/v1/catalog?project=${encodeURIComponent(web.dir)}`);
  expect(linkAt(row(inWeb.container, "MCP servers"), `/mcp/slack?project=${encodeURIComponent(web.dir)}`)).toHaveClass("chip");
  inWeb.unmount();
  // Read as the user's, writer's slack is a name no catalog of the user lists.
  const { container } = await agentPage(writer);
  const servers = row(container, "MCP servers");
  expect(within(servers).getByText("slack").closest("a")).toBeNull();
  expect(servers.querySelector("a")).toBeNull();
});

test("with ?project the page reads the agent as a run in that project finds it, and its chips link with that project", async () => {
  const { container } = await agentPage(view("implementer"), billing.dir);
  expect(fetched).toContain(`/api/v1${detailPath("agents", "implementer", billing.dir)}`);
  expect(fetched).not.toContain(`/api/v1${detailPath("agents", "implementer")}`);
  const place = encodeURIComponent(billing.dir);
  expect(linkAt(row(container, "Skills"), `/skills/implementing?project=${place}`)).toHaveClass("chip");
  expect(linkAt(row(container, "Skills"), `/skills/writing-tests?project=${place}`)).toHaveClass("chip");
  expect(linkAt(row(container, "MCP servers"), `/mcp/linear?project=${place}`)).toHaveClass("chip");
});

test("with ?project=~ the page reads the user's agent with no query string", async () => {
  await agentPage(view("reviewer"));
  expect(fetched.filter((path) => path.startsWith("/api/v1/agents/"))).toEqual([`/api/v1${detailPath("agents", "reviewer")}`]);
});

test("writer's Tools row shows the tools its file lists, as E does, and leaves mcp__slack to the MCP servers row", async () => {
  const writer = view("writer");
  expect(writer.tools.allow).toContain("mcp__slack");
  const { container } = await agentPage(writer, web.dir);
  const tools = row(container, "Tools");
  expect(tools).toHaveTextContent(/^Read, Grep, Bash\(git log:\*\)$/);
  expect(within(tools).getByText("Read, Grep, Bash(git log:*)")).toHaveClass("mono");
});

test("a Tools row whose allow list names only its MCP servers' tools still shows them", async () => {
  const { container } = await agentPage({ ...view("writer"), tools: { allow: ["mcp__slack"], deny: [] } }, web.dir);
  expect(row(container, "Tools")).toHaveTextContent(/^mcp__slack$/);
});

test("a Claude agent with deny, no skills line, no model and no effort", async () => {
  const { model: _model, effort: _effort, ...rest } = view("reviewer");
  const { container } = await agentPage({ ...rest, skills: [], tools: { allow: [], deny: ["Bash", "WebFetch"] } });
  expect(row(container, "Tools")).toHaveTextContent(/^all but Bash, WebFetch$/);
  expect(row(container, "Skills")).toHaveTextContent(/^all$/);
  expect(row(container, "Model")).toHaveTextContent(/^default$/);
  expect(row(container, "Effort")).toHaveTextContent(/^default$/);
});

test("Edit is aria-disabled, and keyboard focus shows its hint", async () => {
  const user = userEvent.setup();
  const { main } = await agentPage(view("reviewer"));
  const edit = main.getByRole("button", { name: "Edit" });
  expect(edit).toHaveAttribute("aria-disabled", "true");
  for (let tab = 0; tab < 40 && document.activeElement !== edit; tab++) await user.tab();
  expect(edit).toHaveFocus();
  expect(await screen.findByText("Editing from the page comes later", {}, { timeout: 2000 })).toBeInTheDocument();
});

test("the head draws the avatar as served, and a problem shows under sous check with the failed icon", async () => {
  const avatar = HALF_BAD;
  const problem = `${view("reviewer").file}: avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.`;
  const { container, main } = await agentPage({ ...view("reviewer"), avatar, problems: [problem] });
  expect(container.querySelector(".head .h-av svg.av g")?.outerHTML).toBe(drawn(avatar));

  const check = section(main, "sous check");
  const failed = within(check).getByText(problem);
  expect(failed.parentElement?.querySelector('svg[stroke="var(--fail)"]')).not.toBeNull();
  // The view served lists implement-ticket, so Used by counts 1.
  expect(sectionsAfterRows(container)).toEqual(["Instructions", "Used by 1", "sous check"]);
});

test("reviewer's avatar block: hex, lavender with no picked text, its line as written, and 12 swatches with hex and lavender on", async () => {
  const user = userEvent.setup();
  const reviewer = view("reviewer");
  expect(reviewer.avatar).toEqual({ shape: "hex", color: "lavender", picked: { shape: false, color: false }, line: "avatar: { shape: hex, color: lavender }" });
  const { container } = await agentPage(reviewer);
  const dd = row(container, "Avatar");
  expect(dd.querySelector(".av-row svg.av g")?.outerHTML).toBe(drawn(reviewer.avatar));
  expect(lineOf(dd, "hex, lavender")).toBeInTheDocument();
  expect(within(dd).getByText(reviewer.avatar.line as string)).toHaveClass("mono");
  // The line sets both keys, so sous picked none from the name and the block says none.
  expect(within(dd).queryByText(/picked from the name/)).toBeNull();

  const group = within(dd).getByRole("group", { name: "Avatar shapes and colors" });
  expect(group).toHaveClass("swatches");
  const swatches = [...group.querySelectorAll(".sw")];
  expect(swatches).toHaveLength(12);
  const on = swatches.flatMap((swatch, index) => (swatch.classList.contains("on") ? [index] : []));
  // The third of the five shapes is hex, and the second of the seven colors is lavender.
  expect(on).toEqual([2, 5 + 1]);
  for (const index of on) expect(swatches[index]?.querySelector("svg.av g")?.outerHTML).toBe(drawn(reviewer.avatar));
  expect(dd.querySelector(".hint")).toHaveTextContent("The avatar line of the agent file sets it. It shows on the graph, in the thread and in the box. Picking it here comes with editing.");

  for (let tab = 0; tab < 40 && document.activeElement !== group; tab++) await user.tab();
  expect(group).toHaveFocus();
  expect(await screen.findByText("Picking it here comes with editing", {}, { timeout: 2000 })).toBeInTheDocument();
});

test("a half-bad line shows its shape, the picked color, the line as written, and its problem under sous check", async () => {
  const avatar = HALF_BAD;
  const problem = `${view("reviewer").file}: avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.`;
  const { container, main } = await agentPage({ ...view("reviewer"), avatar, problems: [problem] });
  const dd = row(container, "Avatar");
  expect(lineOf(dd, "square, teal, color picked from the name")).toBeInTheDocument();
  expect(within(dd).getByText("color picked from the name", { exact: false })).toHaveClass("muted");
  expect(within(dd).getByText("avatar: { shape: square, color: pink }")).toHaveClass("mono");
  expect(container.querySelector(".head .h-av svg.av g")?.outerHTML).toBe(drawn(avatar));

  const check = section(main, "sous check");
  const failed = within(check).getByText(problem);
  expect(failed.parentElement?.querySelector('svg[stroke="var(--fail)"]')).not.toBeNull();
});

test("an avatar written as a block shows all its lines as written, each on its own line (decision 101)", async () => {
  const line = "avatar:\n  shape: hex\n  # the team's color\n  color: teal";
  const avatar: ViewAvatar = { shape: "hex", color: "teal", picked: { shape: false, color: false }, line };
  // vitest gives a CSS import no text, so the test puts style.css in the page, as run-weights.test.tsx does.
  const sheet = document.createElement("style");
  sheet.textContent = readFileSync(join(import.meta.dirname, "..", "src", "styles", "style.css"), "utf8");
  document.head.append(sheet);
  try {
    const { container } = await agentPage({ ...view("reviewer"), avatar });
    const dd = row(container, "Avatar");
    expect(lineOf(dd, "hex, teal")).toBeInTheDocument();
    const shown = dd.querySelectorAll(".av-row .mono");
    expect(shown).toHaveLength(1);
    expect(shown[0]?.textContent).toBe(line);
    expect(getComputedStyle(shown[0] as Element).whiteSpace).toBe("pre-wrap");
  } finally {
    sheet.remove();
  }
});

test("a Claude agent with no avatar line shows both keys picked and the line in Claude's syntax", async () => {
  const avatar: ViewAvatar = { shape: "drop", color: "sand", picked: { shape: true, color: true } };
  const { container } = await agentPage({ ...view("reviewer"), avatar });
  const dd = row(container, "Avatar");
  expect(lineOf(dd, "drop, sand, picked from the name")).toBeInTheDocument();
  expect(within(dd).getByText("avatar: { shape: drop, color: sand }")).toHaveClass("mono");
});

test("a Codex agent with no avatar line shows the line in Codex's syntax, and one picked key", async () => {
  const avatar: ViewAvatar = { shape: "circle", color: "olive", picked: { shape: true, color: false } };
  const { container } = await agentPage({ ...view("codex-fixer"), avatar });
  const dd = row(container, "Avatar");
  expect(lineOf(dd, "circle, olive, shape picked from the name")).toBeInTheDocument();
  expect(within(dd).getByText('avatar = { shape = "circle", color = "olive" }')).toHaveClass("mono");
});

test("a stone agent marks its shape's swatch and no color swatch, since stone has none", async () => {
  const avatar: ViewAvatar = { shape: "hex", color: "stone", picked: { shape: false, color: false } };
  const { container } = await agentPage({ ...view("reviewer"), avatar });
  const group = within(row(container, "Avatar")).getByRole("group", { name: "Avatar shapes and colors" });
  const swatches = [...group.querySelectorAll(".sw")];
  expect(swatches).toHaveLength(12);
  // The third of the five shapes is hex. None of the seven colors after them is on.
  expect(swatches.flatMap((swatch, index) => (swatch.classList.contains("on") ? [index] : []))).toEqual([2]);
});

test("two identical problems both show under sous check, with no duplicate key", async () => {
  const error = vi.spyOn(console, "error");
  const problem = `${view("reviewer").file}: avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.`;
  const { main } = await agentPage({ ...view("reviewer"), problems: [problem, problem] });
  expect(within(section(main, "sous check")).getAllByText(problem)).toHaveLength(2);
  const said = error.mock.calls.map((call) => call.map(String).join(" "));
  expect(said.filter((line) => /same key/.test(line))).toEqual([]);
});
