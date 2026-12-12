import { screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { WorkflowView } from "../src/api/contract.ts";
import { WorkflowDetails } from "../src/pages/workflow-details.tsx";
import { renderAt } from "./helpers/app.tsx";
import { catalogHome, workflowViews } from "./helpers/catalog.ts";

// Markdown makes a heading of "#" to "######" only when a space or the line's end follows. A
// wrapped line that starts with a channel name such as "#releases" joins the line before it.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const implement = workflowViews["implement-ticket"] as WorkflowView;

test("a line that starts with '#' and no space joins the line before it, and a real heading keeps its line", async () => {
  const brief =
    "Write the notes. Then post them to\n#releases when the person approves.\n\n## Steps\nRead the log.\n#\nDone.\n####### seven\nmarks.";
  await renderAt(<WorkflowDetails workflow={{ ...implement, brief }} />, `/workflows/${implement.name}?project=~`, catalogHome);
  await screen.findByRole("complementary", { name: "Workflow details" });
  const box = document.querySelector(".sec .box.pre") as HTMLElement;
  expect(box.textContent).toBe(
    "Write the notes. Then post them to #releases when the person approves.\n\n## Steps\nRead the log.\n#\nDone. ####### seven marks.",
  );
});
