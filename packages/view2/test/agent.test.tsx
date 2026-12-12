import type { AgentView, Avatar } from "@sous-run/sdk";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
  const { container } = await renderAt(<AgentPage name={agent.name} project={place} />, page, world);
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

/** The g of an avatar as AvatarSvg draws it: its fill and its path (G6). */
function drawn(avatar: Avatar): string {
  const { container, unmount } = render(<AvatarSvg spec={avatar} size={24} />);
  const g = container.querySelector("svg.av g")?.outerHTML ?? "";
  unmount();
  return g;
}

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

test("the rows say where the agent's file is, then its harness, model, effort, tools, skills and MCP servers", async () => {
  const { container } = await agentPage(view("reviewer"));
  expect([...container.querySelectorAll("dl.kv.wide dt")].map((dt) => dt.textContent)).toEqual(["File", "Harness", "Model", "Effort", "Tools", "Skills", "MCP servers"]);
});

test("reviewer shows its rows, its skill chip, no MCP server, its file and its instructions", async () => {
  const reviewer = view("reviewer");
  const { container, main } = await agentPage(reviewer);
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
  const skill = linkAt(row(container, "Skills"), "/skills/reviewing?project=~");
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
});

test("implementer's instructions render as a document: its numbered steps are an ol, between its two paragraphs", async () => {
  const implementer = view("implementer");
  const { container, main } = await agentPage(implementer);
  const instructions = section(main, "Instructions");
  const doc = instructions.querySelector(".doc") as HTMLElement;
  expect(doc).not.toBeNull();
  const [first, steps, last] = implementer.instructions.split("\n\n") as [string, string, string];
  // The document is exactly the first paragraph, the list and the last paragraph.
  expect([...doc.querySelectorAll(":scope > *")].map((el) => el.tagName)).toEqual(["P", "OL", "P"]);
  expect([...doc.querySelectorAll(":scope > p")].map((p) => p.textContent)).toEqual([first, last]);
  const items = [...doc.querySelectorAll(":scope > ol > li")].map((li) => li.textContent);
  expect(items).toEqual(steps.split("\n").map((line) => line.replace(/^\d+\. /, "")));
  // The section keeps its place: right after the rows, and the last section of an agent with no problem.
  expect(sectionsAfterRows(container)).toEqual(["Instructions"]);
});

test("codex-fixer runs on Codex with every tool and Codex's skills text", async () => {
  const { container } = await agentPage(view("codex-fixer"));
  expect(row(container, "Harness")).toHaveTextContent(/^Codex$/);
  expect(row(container, "Model")).toHaveTextContent(/^gpt-5\.5-codex$/);
  expect(row(container, "Tools")).toHaveTextContent(/^all$/);
  expect(row(container, "Skills")).toHaveTextContent(/^all \(Codex has no per-agent skill list\)$/);
  expect(row(container, "Skills").querySelector("a")).toBeNull();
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
  const avatar: Avatar = { shape: "square", color: "teal" };
  const problem = `${view("reviewer").file}: avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.`;
  const { container, main } = await agentPage({ ...view("reviewer"), avatar, problems: [problem] });
  expect(container.querySelector(".head .h-av svg.av g")?.outerHTML).toBe(drawn(avatar));

  const check = section(main, "sous check");
  const failed = within(check).getByText(problem);
  expect(failed.parentElement?.querySelector('svg[stroke="var(--fail)"]')).not.toBeNull();
  expect(sectionsAfterRows(container)).toEqual(["Instructions", "sous check"]);
});

test("two identical problems both show under sous check, with no duplicate key", async () => {
  const error = vi.spyOn(console, "error");
  const problem = `${view("reviewer").file}: avatar color "pink" is not one of sage, lavender, teal, rose, olive, sand, slate, stone.`;
  const { main } = await agentPage({ ...view("reviewer"), problems: [problem, problem] });
  expect(within(section(main, "sous check")).getAllByText(problem)).toHaveLength(2);
  const said = error.mock.calls.map((call) => call.map(String).join(" "));
  expect(said.filter((line) => /same key/.test(line))).toEqual([]);
});
