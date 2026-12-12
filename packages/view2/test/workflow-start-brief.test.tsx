import { screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { WorkflowView } from "../src/api/contract.ts";
import { WorkflowDetails } from "../src/pages/workflow-details.tsx";
import { renderAt } from "./helpers/app.tsx";
import { catalogHome, workflowViews } from "./helpers/catalog.ts";

// E's Start fields of a workflow (app.js:742): each input is a field stack of its label above its
// input, with no hint line. And E's brief, whose paragraphs read as Markdown joins them: one
// newline is a space, a blank line starts a paragraph, with each {{name}} still marked.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const implement = workflowViews["implement-ticket"] as WorkflowView;

/** Renders the details pane of `view` at its page. */
async function details(view: WorkflowView) {
  const page = `/workflows/${encodeURIComponent(view.name)}?project=${view.project ? encodeURIComponent(view.project.dir) : "~"}`;
  await renderAt(<WorkflowDetails workflow={view} />, page, catalogHome);
  return within(await screen.findByRole("complementary", { name: "Workflow details" }));
}

test("each Start input is E's field stack: its label, then its input, and no hint line", async () => {
  const pane = await details(implement);
  const form = pane.getByRole("heading", { level: 2, name: "Start" }).closest("form") as HTMLElement;
  const inputs = implement.inputs.map((input) => pane.getByRole("textbox", { name: new RegExp(`^${input.name}\\b`) }));
  expect(inputs).toHaveLength(2);
  for (const [at, input] of inputs.entries()) {
    const field = input.parentElement as HTMLElement;
    expect(field.className).toBe("field stack");
    expect([...field.children].map((child) => child.tagName)).toEqual(["LABEL", "INPUT"]);
    expect(field.querySelector("label")).toHaveAttribute("for", input.id);
    expect(input).toHaveAttribute("placeholder", implement.inputs[at]?.description);
  }
  expect(form.querySelectorAll(".hint")).toHaveLength(0);
  for (const input of implement.inputs) expect(within(form).queryByText(input.description as string)).toBeNull();
});

/** The brief's box once the pane shows `brief`, and the text of each placeholder mark in it. */
async function briefOf(brief: string) {
  await details({ ...implement, brief });
  const box = document.querySelector(".sec .box.pre") as HTMLElement;
  return { text: box.textContent, marks: [...box.querySelectorAll(".ph")].map((mark) => mark.textContent) };
}

test("one newline inside a paragraph reads as a space, and a blank line starts a paragraph", async () => {
  const brief = "Implement this ticket.\n\nThe reviewer reads the change\nand hands back what must change.\nThe verifier tries each case.\n";
  const { text } = await briefOf(brief);
  expect(text).toBe("Implement this ticket.\n\nThe reviewer reads the change and hands back what must change. The verifier tries each case.");
});

test("blank lines with spaces, or several of them, start one new paragraph, and a line's own spaces at its ends go", async () => {
  const { text } = await briefOf("First line\n   second line  \n \n\n\n  Third paragraph\n");
  expect(text).toBe("First line second line\n\nThird paragraph");
});

test("each {{name}} stays marked after its lines join", async () => {
  const { text, marks } = await briefOf("Write the notes since {{since}}. Hand the draft\nto {{person}} for approval.\n\nTicket: {{ticket}}");
  expect(text).toBe("Write the notes since {{since}}. Hand the draft to {{person}} for approval.\n\nTicket: {{ticket}}");
  expect(marks).toEqual(["{{since}}", "{{person}}", "{{ticket}}"]);
});

test("a list item or a heading starts its own line, as Markdown keeps it", async () => {
  const { text } = await briefOf("# Steps\nDo these:\n- read the ticket\n- write the tests\n  first\n1. run them\n2. commit");
  expect(text).toBe("# Steps\nDo these:\n- read the ticket\n- write the tests first\n1. run them\n2. commit");
});

test("implement-ticket's brief runs its last paragraph on, as E's does", async () => {
  const { text, marks } = await briefOf(implement.brief);
  expect(text).toContain("The reviewer reads the change and hands back what must change.");
  expect(text).toBe("Implement this ticket in the current folder.\n\nTicket: {{ticket}}\n\nThe implementer changes the code and the tests, and does not commit. The reviewer reads the change and hands back what must change. The verifier tries each case the ticket names.");
  expect(marks).toEqual(["{{ticket}}"]);
});
