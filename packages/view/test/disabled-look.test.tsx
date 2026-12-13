import type { AgentView, WorkflowView } from "@sous-run/sdk";
import { screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AgentPage } from "../src/pages/agent.tsx";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { renderAt } from "./helpers/app.tsx";
import { agentViews, billing, catalogWorld, workflowViews } from "./helpers/catalog.ts";

// E draws Edit as a disabled button, and its `.btn:disabled { opacity: 0.5 }` dims it. The page's
// Edit is aria-disabled in a Tooltip (decision 308), which that rule does not match, so it carries
// E's look as a style prop and stays aria-disabled.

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
  const { container } = await renderAt(<AgentPage name={agent.name} project="~" />, `/agents/${agent.name}?project=~`, catalogWorld());
  const main = within(container);
  await main.findByRole("heading", { level: 1, name: agent.name });
  looksDisabled(main.getByRole("button", { name: "Edit" }));
});

test("a workflow page's Edit is aria-disabled and at half opacity, as E's disabled button", async () => {
  const view = workflowViews["implement-ticket"] as WorkflowView;
  const project = billing.dir;
  await renderAt(<WorkflowPage name={view.name} project={project} />, `/workflows/${view.name}?project=${encodeURIComponent(project)}`, catalogWorld());
  await screen.findByRole("heading", { level: 1, name: view.name });
  looksDisabled(screen.getByRole("button", { name: "Edit" }));
});
