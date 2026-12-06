import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentView, Avatar } from "../src/api/contract.ts";
import { AgentPage } from "../src/pages/agent.tsx";
import { AvatarSvg } from "../src/ui/avatar.tsx";
import { renderAt } from "./helpers/app.tsx";
import { agentViews, billing, catalogHome, catalogPaths, detailPath, web } from "./helpers/catalog.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const view = (name: string) => agentViews[name] as AgentView;

/** The ?project of a thing's page link: its project's dir, encoded, or ~ for the user's. */
const placeOf = (project?: { dir: string }) => (project ? encodeURIComponent(project.dir) : "~");

/**
 * The agent page of `agent` alone, with sous serve answering E's catalog, and `agent` at its own
 * path, so a test can serve a view E's catalog does not hold. Waits until the page shows its h1.
 */
async function agentPage(agent: AgentView) {
  const project = agent.project ? agent.project.dir : "~";
  const path = agent.project ? detailPath("agents", agent.name, agent.project) : `${detailPath("agents", agent.name)}?project=~`;
  const page = `/agents/${agent.name}?project=${placeOf(agent.project)}`;
  const { container } = await renderAt(<AgentPage name={agent.name} project={project} />, page, catalogHome, { gets: { ...catalogPaths(), [path]: agent } });
  const main = within(container);
  await main.findByRole("heading", { level: 1, name: agent.name });
  return { container, main };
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

/** The div of the avatar block whose whole text is `text`, such as "hex, lavender". */
const lineOf = (dd: HTMLElement, text: string) => within(dd).getByText((_, element) => element?.tagName === "DIV" && element.textContent === text);

/** The g of an avatar as AvatarSvg draws it: its fill and its path (G6). */
function drawn(avatar: Avatar): string {
  const { container, unmount } = render(<AvatarSvg spec={avatar} size={24} />);
  const g = container.querySelector("svg.av g")?.outerHTML ?? "";
  unmount();
  return g;
}

/** The section of the page headed `title`. */
const section = (main: ReturnType<typeof within>, title: string) => main.getByRole("heading", { level: 2, name: title }).closest(".sec") as HTMLElement;

test("reviewer shows its rows, its skill chip, no MCP server, its file, its instructions and the workflow that uses it", async () => {
  const reviewer = view("reviewer");
  const { container, main } = await agentPage(reviewer);
  const head = container.querySelector(".head") as HTMLElement;
  const avatar = head.querySelector(".h-av svg.av");
  expect(avatar).toHaveAttribute("width", "36");
  expect(avatar?.querySelector("g")?.getAttribute("fill")).toBe(`var(--av-${reviewer.avatar.color})`);
  expect(main.getByText(reviewer.description as string)).toHaveClass("sub");

  expect(row(container, "Runs on")).toHaveTextContent(/^Claude Code$/);
  expect(row(container, "Model")).toHaveTextContent(/^opus$/);
  expect(row(container, "Effort")).toHaveTextContent(/^high$/);
  const tools = row(container, "Tools");
  expect(within(tools).getByText("Read, Grep, Glob, Bash(git diff:*)")).toHaveClass("mono");
  const skill = linkAt(row(container, "Skills"), `/skills/reviewing?project=${placeOf(reviewer.project)}`);
  expect(skill).toHaveClass("chip");
  expect(skill).toHaveTextContent(/^reviewing$/);
  expect(skill.querySelector("svg")).not.toBeNull();
  const mcp = row(container, "MCP servers");
  expect(mcp).toHaveTextContent(/^none$/);
  expect(mcp.querySelector("a")).toBeNull();
  expect(row(container, "File")).toHaveTextContent(reviewer.file.replace(catalogHome.userHome, "~"));

  // The instructions render as a document: each paragraph of the file is a p with its whole text,
  // and the document holds nothing else.
  const instructions = section(main, "Instructions").querySelector(".doc");
  expect(instructions).not.toBeNull();
  expect(instructions?.querySelector(".pre")).toBeNull();
  expect([...(instructions?.querySelectorAll(":scope > *") ?? [])].map((el) => [el.tagName, el.textContent])).toEqual(
    reviewer.instructions?.split("\n\n").map((text) => ["P", text]),
  );

  const usedBy = section(main, "Used by 1");
  const workflow = linkAt(usedBy, `/workflows/implement-ticket?project=${placeOf(billing)}`);
  expect(within(workflow).getByText("implement-ticket")).toBeInTheDocument();
  expect(within(workflow).getByText(reviewer.usedBy[0]?.description as string)).toBeInTheDocument();
  expect(main.queryByRole("heading", { level: 2, name: "sous check" })).toBeNull();
});

test("implementer's instructions render as a document: its numbered steps are an ol, between its two paragraphs", async () => {
  const implementer = view("implementer");
  const { main } = await agentPage(implementer);
  const instructions = section(main, "Instructions");
  const doc = instructions.querySelector(".doc") as HTMLElement;
  expect(doc).not.toBeNull();
  const [first, steps, last] = (implementer.instructions as string).split("\n\n") as [string, string, string];
  // The document is exactly the first paragraph, the list and the last paragraph.
  expect([...doc.querySelectorAll(":scope > *")].map((el) => el.tagName)).toEqual(["P", "OL", "P"]);
  expect([...doc.querySelectorAll(":scope > p")].map((p) => p.textContent)).toEqual([first, last]);
  const items = [...doc.querySelectorAll(":scope > ol > li")].map((li) => li.textContent);
  expect(items).toEqual(steps.split("\n").map((line) => line.replace(/^\d+\. /, "")));
  // The section keeps its place: after the rows, before Used by.
  const page = instructions.closest(".page") as HTMLElement;
  const sections = [...page.querySelectorAll(":scope > .sec")];
  const rows = sections.findIndex((sec) => sec.querySelector(":scope > dl.kv.wide"));
  expect(rows).toBeGreaterThanOrEqual(0);
  expect(sections.slice(rows + 1).map((sec) => sec.querySelector(":scope > h2")?.textContent)).toEqual(["Instructions", "Used by 1"]);
});

test("codex-fixer runs on Codex with every tool, Codex's skills text, and no workflow that uses it", async () => {
  const { container, main } = await agentPage(view("codex-fixer"));
  expect(row(container, "Runs on")).toHaveTextContent(/^Codex$/);
  expect(row(container, "Tools")).toHaveTextContent(/^all$/);
  expect(row(container, "Skills")).toHaveTextContent(/^all \(Codex has no per-agent skill list\)$/);
  const usedBy = section(main, "Used by 0");
  expect(within(usedBy).getByText("No workflow uses it yet. A team of agent names can still start it.")).toBeInTheDocument();
  expect(usedBy.querySelector("a")).toBeNull();
});

test("writer's MCP chip links to /mcp/slack, and its skill chip to the skill of its project", async () => {
  const writer = view("writer");
  const { container } = await agentPage(writer);
  const slack = linkAt(row(container, "MCP servers"), "/mcp/slack");
  expect(slack).toHaveClass("chip");
  expect(slack).toHaveTextContent(/^slack$/);
  expect(slack.querySelector("svg")).not.toBeNull();
  expect(linkAt(row(container, "Skills"), `/skills/release-notes?project=${placeOf(web)}`)).toHaveClass("chip");
});

test("writer's Tools row shows the tools its file lists, as E does, and leaves mcp__slack to the MCP servers row", async () => {
  const writer = view("writer");
  expect(writer.tools?.allow).toContain("mcp__slack");
  const { container } = await agentPage(writer);
  const tools = row(container, "Tools");
  expect(tools).toHaveTextContent(/^Read, Grep, Bash\(git log:\*\)$/);
  expect(within(tools).getByText("Read, Grep, Bash(git log:*)")).toHaveClass("mono");
});

test("a Tools row whose allow list names only its MCP servers' tools still shows them", async () => {
  const { container } = await agentPage({ ...view("writer"), tools: { allow: ["mcp__slack"] } });
  expect(row(container, "Tools")).toHaveTextContent(/^mcp__slack$/);
});

test("a Claude agent with deny, no skills line, no model and no effort", async () => {
  const { skills: _skills, model: _model, effort: _effort, ...rest } = view("reviewer");
  const { container } = await agentPage({ ...rest, tools: { deny: ["Bash", "WebFetch"] } });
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

test("reviewer's avatar block: hex, lavender with no picked text, its line, and 12 swatches with hex and lavender on", async () => {
  const user = userEvent.setup();
  const reviewer = view("reviewer");
  const { container } = await agentPage(reviewer);
  const dd = row(container, "Avatar");
  expect(lineOf(dd, "hex, lavender")).toBeInTheDocument();
  expect(within(dd).getByText(reviewer.avatarLine as string)).toHaveClass("mono");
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
  const avatar: Avatar = { shape: "square", color: "teal", picked: { shape: false, color: true } };
  const problem = `${view("reviewer").file}: avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.`;
  const line = "avatar: { shape: square, color: pink }";
  const { container, main } = await agentPage({ ...view("reviewer"), avatar, avatarLine: line, problems: [problem] });
  const dd = row(container, "Avatar");
  expect(lineOf(dd, `${avatar.shape}, ${avatar.color}, color picked from the name`)).toBeInTheDocument();
  expect(within(dd).getByText(line)).toHaveClass("mono");
  expect(container.querySelector(".head .h-av svg.av g")?.outerHTML).toBe(drawn(avatar));

  const check = section(main, "sous check");
  const failed = within(check).getByText(problem);
  expect(failed.parentElement?.querySelector('svg[stroke="var(--fail)"]')).not.toBeNull();
});

test("a Claude agent with no avatar line shows both keys picked and the line in Claude's syntax", async () => {
  const { avatarLine: _line, ...rest } = view("reviewer");
  const avatar: Avatar = { shape: "drop", color: "sand", picked: { shape: true, color: true } };
  const { container } = await agentPage({ ...rest, avatar });
  const dd = row(container, "Avatar");
  expect(lineOf(dd, "drop, sand, picked from the name")).toBeInTheDocument();
  expect(within(dd).getByText("avatar: { shape: drop, color: sand }")).toHaveClass("mono");
});

test("a Codex agent with no avatar line shows the line in Codex's syntax, and one picked key", async () => {
  const { avatarLine: _line, ...rest } = view("codex-fixer");
  const avatar: Avatar = { shape: "circle", color: "olive", picked: { shape: true, color: false } };
  const { container } = await agentPage({ ...rest, avatar });
  const dd = row(container, "Avatar");
  expect(lineOf(dd, "circle, olive, shape picked from the name")).toBeInTheDocument();
  expect(within(dd).getByText('avatar = { shape = "circle", color = "olive" }')).toHaveClass("mono");
});

test("a stone agent marks its shape's swatch and no color swatch, since stone has none", async () => {
  const avatar: Avatar = { shape: "hex", color: "stone", picked: { shape: false, color: false } };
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
