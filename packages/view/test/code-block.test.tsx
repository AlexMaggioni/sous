import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { CodeBlock } from "../src/ui/code-block.tsx";

describe("code block", () => {
  test("shows plain text at once, then the highlighted text once shiki loads", async () => {
    const { container } = render(<CodeBlock code={"const total = 1 // once\n"} path="total.ts" />);
    const lines = () => container.querySelector("[data-slot='scroll-area-content'] > div")!;
    expect(lines()).not.toHaveAttribute("data-highlighted");
    expect(lines()).toHaveTextContent("const total = 1 // once");
    expect(screen.getByText("1 line")).toBeInTheDocument();

    await waitFor(() => expect(lines()).toHaveAttribute("data-highlighted"), { timeout: 10_000 });
    expect(lines()).toHaveTextContent("const total = 1 // once");
    const keyword = [...container.querySelectorAll("span[style]")].find((s) => s.textContent === "const");
    expect(keyword).toHaveClass("font-medium");
    const comment = [...container.querySelectorAll("span[style]")].find((s) => s.textContent?.includes("// once"));
    expect(comment).toHaveClass("italic");
  });

  test("highlights the whole line however long the tokenizer takes", async () => {
    // shiki stops a line after 500 ms by default and keeps the rest of it as one plain token. A
    // loaded machine reaches that, so the clock here runs a second per reading.
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
    try {
      const { container } = render(<CodeBlock code={"const total = 1 // once\n"} path="slow.ts" />);
      const lines = () => container.querySelector("[data-slot='scroll-area-content'] > div")!;
      await waitFor(() => expect(lines()).toHaveAttribute("data-highlighted"), { timeout: 10_000 });
      const spans = [...container.querySelectorAll("span[style]")];
      expect(spans.find((s) => s.textContent === "const")).toHaveClass("font-medium");
      expect(spans.find((s) => s.textContent?.includes("// once"))).toHaveClass("italic");
    } finally {
      clock.mockRestore();
    }
  });

  test("shows each hidden character as its code, keeps tabs, and copies the file as it is", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const code = "const ok = true\t// \u202e;)(nur\nreturn ok\n";
    const { container } = render(<CodeBlock code={code} path="fix.ts" />);
    const lines = () => container.querySelector("[data-slot='scroll-area-content'] > div")!;
    expect(lines().textContent).not.toContain("\u202e");
    expect(lines().textContent).toContain("const ok = true\t// \\u{202e};)(nur");
    await waitFor(() => expect(lines()).toHaveAttribute("data-highlighted"), { timeout: 10_000 });
    expect(lines().textContent).not.toContain("\u202e");
    expect(lines().textContent).toContain("\\u{202e};)(nur");
    await userEvent.click(screen.getByRole("button", { name: "Copy the file" }));
    expect(writeText).toHaveBeenCalledWith(code);
  });

  test("a language shiki doesn't know stays plain", () => {
    const { container } = render(<CodeBlock code="all: build" path="Makefile" />);
    expect(container.querySelector("[data-highlighted]")).toBeNull();
    expect(screen.getByText("all: build")).toBeInTheDocument();
  });
});
