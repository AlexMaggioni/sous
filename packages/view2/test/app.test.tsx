import { screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

// The page starts as the browser starts it: index.html's #root, then src/main.tsx. The module runs
// once, so both tests share one app.
const errors = vi.spyOn(console, "error");
const root = Object.assign(document.createElement("div"), { id: "root" });
document.body.append(root);

async function started(): Promise<HTMLElement> {
  await import("../src/main.tsx");
  await waitFor(() => expect(root).not.toBeEmptyDOMElement());
  return root;
}

test("rendering the app root under its providers adds no <style> element to document.head", async () => {
  await started();
  // The page's CSP allows no inline style, so no part of the app may add a style tag.
  expect(document.head.querySelectorAll("style")).toHaveLength(0);
});

test("the root route renders inside the providers with no error", async () => {
  const app = await started();
  expect(app.textContent).not.toBe("");
  expect(screen.queryByText(/something went wrong/i)).toBeNull();
  expect(errors).not.toHaveBeenCalled();
});
