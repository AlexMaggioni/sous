import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { WorkflowView } from "../src/api/contract.ts";
import { WorkflowPage } from "../src/pages/workflow.tsx";
import { renderAt } from "./helpers/app.tsx";
import { catalogHome, detailPath, web, workflowViews } from "./helpers/catalog.ts";

// E's popEnd with no run, on a workflow's graph: the done node and the person's node open their cards.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const release = workflowViews["release-notes"] as WorkflowView;

/** Renders release-notes' page, with its graph of writer, done and you. */
async function show() {
  const page = `/workflows/release-notes?project=${encodeURIComponent(web.dir)}`;
  await renderAt(<WorkflowPage name="release-notes" project={web.dir} />, page, catalogHome, { gets: { [detailPath("workflows", "release-notes", web)]: release } });
  await screen.findByRole("heading", { level: 1, name: "release-notes" });
}

/** The end node `end`, done or person, as E marks it with data-end. */
const endNode = (end: string) => document.querySelector<HTMLElement>(`.node[data-end="${end}"]`);

test.each([
  ["done", "done", "A handoff to done ends the run. Its message is the result."],
  ["person", "you", "A member that hands to you waits for your answer in the thread."],
])("a click on %s opens E's card %s with no run, and a second click closes it", async (end, title, text) => {
  const user = userEvent.setup();
  await show();
  const node = await waitFor(() => endNode(end) ?? Promise.reject(new Error(`no ${end} node`)));
  await user.click(node);
  const card = await screen.findByRole("dialog");
  await within(card).findByRole("heading", { level: 3, name: title });
  expect(within(card).getByText(text)).toBeInTheDocument();

  await user.click(node);
  await waitFor(() => expect(card).not.toBeInTheDocument());
});

test("release-notes' approval route shows its label, and a route to you is E's idle-person", async () => {
  await show();
  await waitFor(() => expect(document.querySelector(".elabel .appr")).toHaveTextContent("approval"));
  expect(document.querySelector('.e[data-key="writer>person"]')).toHaveClass("idle-person");
});
