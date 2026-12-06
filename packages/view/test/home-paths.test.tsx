import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentView, Home, Project, SkillView, WorkflowView } from "../src/api/contract.ts";
import { AgentPage } from "../src/pages/agent.tsx";
import { SkillPage } from "../src/pages/skill.tsx";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { router } from "../src/router.tsx";
import { homeWith, posts, renderAt } from "./helpers/app.tsx";
import { agentViews, catalogPaths, detailPath, skillViews, workflowViews } from "./helpers/catalog.ts";

// A file path under the person's home folder shows as "~" and the rest, as E's paths read: the
// workflow page's file, and the agent and skill pages' File. A ?project and a post keep the whole
// path. run-head-home.test.tsx tests the run head's Works in, since it opens the whole page.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const HOME = "/Users/al";
const webHere: Project = { name: "web", dir: `${HOME}/code/web` };
const billingHere: Project = { name: "billing-api", dir: `${HOME}/code/billing-api` };

/** /api/home of a person whose home folder is HOME, with these projects. */
const homeOf = (projects: Project[]): Home => ({ ...homeWith([]), here: projects[0] as Project, projects, userHome: HOME });

/** "~" and what follows HOME in `path`. */
const tilde = (path: string) => `~${path.slice(HOME.length)}`;

/** E's implement-ticket, held in billing-api under HOME. */
const implement: WorkflowView = {
  ...(workflowViews["implement-ticket"] as WorkflowView),
  project: billingHere,
  file: `${billingHere.dir}/.sous/workflows/implement-ticket.md`,
};

test("the workflow page's file shows as ~/..., and Start posts the project's whole dir", async () => {
  const user = userEvent.setup();
  const path = detailPath("workflows", implement.name, billingHere);
  const page = `/workflows/${implement.name}?project=${encodeURIComponent(billingHere.dir)}`;
  await renderAt(<WorkflowPage name={implement.name} project={billingHere.dir} />, page, homeOf([billingHere]), { gets: { [path]: implement }, run: "r-new" });
  await screen.findByRole("heading", { level: 1, name: implement.name });
  const meta = document.querySelector(".meta") as HTMLElement;
  await waitFor(() => expect(within(meta).getByText(tilde(implement.file))).toBeInTheDocument());
  expect(meta).toHaveTextContent("~/code/billing-api/.sous/workflows/implement-ticket.md");
  expect(meta).not.toHaveTextContent(HOME);

  const pane = within(screen.getByRole("complementary", { name: "Workflow details" }));
  await user.type(pane.getByRole("textbox", { name: /^ticket\b/ }), "TK-150");
  await user.click(pane.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-new"));
  expect(posts[0]?.body).toMatchObject({ project: billingHere.dir, workflow: implement.name });
});

/** The dd of the kv row `label`. */
function rowOf(container: HTMLElement, label: string): HTMLElement {
  const dt = [...container.querySelectorAll("dl.kv dt")].find((one) => one.textContent === label);
  const dd = dt?.nextElementSibling;
  if (!(dd instanceof HTMLElement)) throw new Error(`no row ${label}`);
  return dd;
}

test("a user's agent page shows its File as ~/...", async () => {
  const reviewer: AgentView = { ...(agentViews.reviewer as AgentView), file: `${HOME}/.claude/agents/reviewer.md` };
  const gets = { ...catalogPaths(), [`${detailPath("agents", "reviewer")}?project=~`]: reviewer };
  const { container } = await renderAt(<AgentPage name="reviewer" project="~" />, "/agents/reviewer?project=~", homeOf([webHere]), { gets });
  await within(container).findByRole("heading", { level: 1, name: "reviewer" });
  await waitFor(() => expect(rowOf(container, "File").textContent).toBe("~/.claude/agents/reviewer.md"));
  expect(rowOf(container, "File")).toHaveClass("mono");
});

test("a project agent's File outside the home folder shows whole", async () => {
  const writer = agentViews.writer as AgentView;
  const project = writer.project as Project;
  const { container } = await renderAt(<AgentPage name="writer" project={project.dir} />, `/agents/writer?project=${encodeURIComponent(project.dir)}`, homeOf([webHere]), { gets: catalogPaths() });
  await within(container).findByRole("heading", { level: 1, name: "writer" });
  expect(rowOf(container, "File").textContent).toBe(writer.file);
});

test("a user's skill page shows its File as ~/...", async () => {
  const reviewing: SkillView = { ...(skillViews.reviewing as SkillView), file: `${HOME}/.claude/skills/reviewing/SKILL.md` };
  const gets = { ...catalogPaths(), [`${detailPath("skills", "reviewing")}?project=~`]: reviewing };
  const { container } = await renderAt(<SkillPage name="reviewing" project="~" />, "/skills/reviewing?project=~", homeOf([webHere]), { gets });
  await within(container).findByRole("heading", { level: 1, name: "reviewing" });
  await waitFor(() => expect(rowOf(container, "File").textContent).toBe("~/.claude/skills/reviewing/SKILL.md"));
});
