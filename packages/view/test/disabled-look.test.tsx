import { screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentView, WorkflowView } from "../src/api/contract.ts";
import { AgentPage } from "../src/pages/agent.tsx";
import { CatalogList } from "../src/pages/catalog-list.tsx";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { renderAt } from "./helpers/app.tsx";
import { agentViews, billing, catalogHome, catalogPaths, detailPath, workflowViews } from "./helpers/catalog.ts";

// E draws Edit and New agent as disabled buttons, and its `.btn:disabled { opacity: 0.5 }` dims
// them. The page's are aria-disabled in a Tooltip (decision 308), which that rule does not match,
// so each carries E's look as a style prop and stays aria-disabled.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** Checks that `button` is aria-disabled and has E's disabled look. */
function looksDisabled(button: HTMLElement): void {
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button.style.opacity).toBe("0.5");
}

test("an agent page's Edit is aria-disabled and at half opacity, as E's disabled button", async () => {
  const agent = agentViews.reviewer as AgentView;
  const gets = { ...catalogPaths(), [`${detailPath("agents", agent.name)}?project=~`]: agent };
  const { container } = await renderAt(<AgentPage name={agent.name} project="~" />, `/agents/${agent.name}?project=~`, catalogHome, { gets });
  const main = within(container);
  await main.findByRole("heading", { level: 1, name: agent.name });
  looksDisabled(main.getByRole("button", { name: "Edit" }));
});

test("a workflow page's Edit is aria-disabled and at half opacity, as E's disabled button", async () => {
  const view = workflowViews["implement-ticket"] as WorkflowView;
  const project = billing.dir;
  const gets = { [detailPath("workflows", view.name, billing)]: view };
  await renderAt(<WorkflowPage name={view.name} project={project} />, `/workflows/${view.name}?project=${encodeURIComponent(project)}`, catalogHome, { gets });
  await screen.findByRole("heading", { level: 1, name: view.name });
  looksDisabled(screen.getByRole("button", { name: "Edit" }));
});

test("the agents list's New agent is aria-disabled and at half opacity, as E's disabled button", async () => {
  const { container } = await renderAt(<CatalogList kind="agents" />, "/agents", catalogHome, { gets: catalogPaths() });
  looksDisabled(await within(container).findByRole("button", { name: /New agent/ }));
});
