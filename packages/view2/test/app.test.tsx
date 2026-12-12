import { screen, waitFor } from "@testing-library/react";
import { beforeAll, expect, test, vi } from "vitest";

// The page starts as the browser starts it: index.html's #root, then src/main.tsx. The module runs
// once, so both tests share one app.
const errors = vi.spyOn(console, "error");
const root = Object.assign(document.createElement("div"), { id: "root" });
document.body.append(root);

// The import loads every module of the page. That takes about 0.4 s on an idle machine and 4 to
// 6 s while the tests of four packages run at once. It runs before the tests, as the imports of
// the other test files do, with a bound of its own, so a test's 5 s cover only its checks.
beforeAll(async () => {
  await import("../src/main.tsx");
}, 30_000);

// The first render takes about 0.1 s on an idle machine and up to 0.9 s under that load.
async function started(): Promise<HTMLElement> {
  await waitFor(() => expect(root).not.toBeEmptyDOMElement(), { timeout: 4_000 });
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
