import type { AgentView, Project, WorkflowView } from "@sous-run/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { AgentPage } from "../src/pages/agent.tsx";
import { McpPage } from "../src/pages/mcp.tsx";
import { SkillPage } from "../src/pages/skill.tsx";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { router } from "../src/router.tsx";
import { acts, renderAt, type World } from "./helpers/app.tsx";
import { agentViews, billing, catalogWorld, detailPath, web, workflowViews } from "./helpers/catalog.ts";

// A file path under the person's home folder shows as "~" and the rest, as E's paths read: the
// workflow page's file and source, and the agent, skill and MCP pages' File. GET /health names the
// person's home, /home/me. A ?project, a link and a post keep the whole path. run-head.test.tsx
// tests the run head's Works in, since it opens the whole page.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const HOME = "/home/me";
const billingHere: Project = { name: "billing-api", dir: `${HOME}/code/billing-api` };
const webHere: Project = { name: "web", dir: `${HOME}/code/web` };

/** "~" and what follows HOME in `path`. */
const tilde = (path: string) => `~${path.slice(HOME.length)}`;

/** E's catalog world with `details` served beside its own, and these projects, whose catalogs are billing-api's and web's. */
function worldWith(details: Record<string, unknown>, projects: Project[]): World {
  const world = catalogWorld();
  const catalogs = { ...world.catalogs, [billingHere.dir]: world.catalogs?.[billing.dir], [webHere.dir]: world.catalogs?.[web.dir] } as World["catalogs"];
  return { ...world, projects, catalogs, details: { ...world.details, ...details } };
}

/** E's implement-ticket, held in billing-api under HOME. */
const implement: WorkflowView = {
  ...(workflowViews["implement-ticket"] as WorkflowView),
  file: `${billingHere.dir}/.sous/workflows/implement-ticket.md`,
};

/** The dd of the kv row `label`. */
function rowOf(container: HTMLElement, label: string): HTMLElement {
  const dt = [...container.querySelectorAll("dl.kv dt")].find((one) => one.textContent === label);
  const dd = dt?.nextElementSibling;
  if (!(dd instanceof HTMLElement)) throw new Error(`no row ${label}`);
  return dd;
}

test("the workflow page's file and source show as ~/..., and Start posts the project's whole dir and the workflow's whole file", async () => {
  const user = userEvent.setup();
  const world = worldWith({ [detailPath("workflows", implement.name, billingHere.dir)]: implement }, [billingHere]);
  const page = `/workflows/${implement.name}?project=${encodeURIComponent(billingHere.dir)}`;
  await renderAt(<WorkflowPage name={implement.name} project={billingHere.dir} />, page, world, { run: "r-new" });
  await screen.findByRole("heading", { level: 1, name: implement.name });
  const meta = document.querySelector(".meta") as HTMLElement;
  await waitFor(() => expect(within(meta).getByText(tilde(implement.file))).toBeInTheDocument());
  expect(meta).toHaveTextContent("~/code/billing-api/.sous/workflows/implement-ticket.md");
  expect(meta).not.toHaveTextContent(HOME);

  const pane = within(screen.getByRole("complementary", { name: "Workflow details" }));
  const source = pane.getByRole("heading", { level: 2, name: "Source file" }).closest(".sec") as HTMLElement;
  expect(within(source).getByText(tilde(implement.file))).toHaveClass("mono");
  expect(source).not.toHaveTextContent(HOME);

  await user.type(pane.getByRole("textbox", { name: /^ticket\b/ }), "TK-150");
  await user.click(pane.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-new"));
  expect(acts().map((call) => [call.method, call.path])).toEqual([["POST", "/api/v1/runs"]]);
  expect(acts()[0]?.body).toEqual({ project: billingHere.dir, workflow: implement.file, inputs: { ticket: "TK-150", test: "pnpm test" } });
});

test("a user's agent page shows its File as ~/...", async () => {
  const { container } = await renderAt(<AgentPage name="reviewer" project="~" />, "/agents/reviewer?project=~", catalogWorld());
  await within(container).findByRole("heading", { level: 1, name: "reviewer" });
  await waitFor(() => expect(rowOf(container, "File").textContent).toBe("~/.claude/agents/reviewer.md"));
  expect(rowOf(container, "File")).toHaveClass("mono");
});

test("a project agent under the home folder shows its File as ~/..., and its chips keep the project's whole dir", async () => {
  const writer: AgentView = { ...(agentViews.writer as AgentView), file: `${webHere.dir}/.claude/agents/writer.md` };
  const world = worldWith({ [detailPath("agents", "writer", webHere.dir)]: writer }, [webHere]);
  const { container } = await renderAt(<AgentPage name="writer" project={webHere.dir} />, `/agents/writer?project=${encodeURIComponent(webHere.dir)}`, world);
  await within(container).findByRole("heading", { level: 1, name: "writer" });
  await waitFor(() => expect(rowOf(container, "File").textContent).toBe("~/code/web/.claude/agents/writer.md"));
  const place = encodeURIComponent(webHere.dir);
  expect(within(rowOf(container, "MCP servers")).getByRole("link", { name: "slack" })).toHaveAttribute("href", `/mcp/slack?project=${place}`);
  expect(within(rowOf(container, "Skills")).getByRole("link", { name: "release-notes" })).toHaveAttribute("href", `/skills/release-notes?project=${place}`);
});

test("a project agent's File outside the home folder shows whole", async () => {
  const writer = agentViews.writer as AgentView;
  const { container } = await renderAt(<AgentPage name="writer" project={web.dir} />, `/agents/writer?project=${encodeURIComponent(web.dir)}`, catalogWorld());
  await within(container).findByRole("heading", { level: 1, name: "writer" });
  await waitFor(() => expect(rowOf(container, "Harness").textContent).toBe("Claude Code"));
  expect(rowOf(container, "File").textContent).toBe(writer.file);
});

test("the home folder is the one GET /health names, wherever the sous home is", async () => {
  const elsewhere: World = { ...catalogWorld(), health: { name: "sous", version: "0.9.0", home: "/srv/sous-test", pid: 4242, userHome: HOME } };
  const one = await renderAt(<AgentPage name="reviewer" project="~" />, "/agents/reviewer?project=~", elsewhere);
  await within(one.container).findByRole("heading", { level: 1, name: "reviewer" });
  await waitFor(() => expect(rowOf(one.container, "File").textContent).toBe("~/.claude/agents/reviewer.md"));
  one.unmount();

  // A sous home in a .sous folder does not make its parent the home folder: /health's userHome does.
  const reviewer: AgentView = { ...(agentViews.reviewer as AgentView), file: "/Users/al/.claude/agents/reviewer.md" };
  const other: World = {
    ...worldWith({ [detailPath("agents", "reviewer")]: reviewer }, []),
    health: { name: "sous", version: "0.9.0", home: `${HOME}/.sous`, pid: 4242, userHome: "/Users/al" },
  };
  const two = await renderAt(<AgentPage name="reviewer" project="~" />, "/agents/reviewer?project=~", other);
  await within(two.container).findByRole("heading", { level: 1, name: "reviewer" });
  await waitFor(() => expect(rowOf(two.container, "File").textContent).toBe("~/.claude/agents/reviewer.md"));
});

test("a user's skill page shows its File as ~/...", async () => {
  const { container } = await renderAt(<SkillPage name="reviewing" project="~" />, "/skills/reviewing?project=~", catalogWorld());
  await within(container).findByRole("heading", { level: 1, name: "reviewing" });
  await waitFor(() => expect(rowOf(container, "File").textContent).toBe("~/.claude/skills/reviewing/SKILL.md"));
});

test("a user's MCP page shows its File as ~/...", async () => {
  const { container } = await renderAt(<McpPage name="linear" project="~" />, "/mcp/linear?project=~", catalogWorld());
  await within(container).findByRole("heading", { level: 1, name: "linear" });
  await waitFor(() => expect(rowOf(container, "File").textContent).toBe("~/.claude.json"));
});
