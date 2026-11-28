import { render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { guardHidden } from "../src/ui/hidden-guard.ts";

// A right-to-left override, which would turn the words after it around.
const RLO = "‮";
const settle = () => new Promise((done) => setTimeout(done, 0));

let stop = () => {};
afterEach(() => stop());

describe("the page's guard against hidden characters", () => {
  test("shows each hidden character in text, a tooltip and an added node as its code, and keeps line breaks", async () => {
    stop = guardHidden(document.body);
    const { rerender } = render(
      <div>
        <p title={`a${RLO}b`}>{`Deploy ${RLO}gnigats`}</p>
        <pre>{"one\n\ttwo"}</pre>
      </div>,
    );
    await settle();
    expect(document.body.textContent).not.toContain(RLO);
    expect(document.querySelector("p")!.textContent).toBe("Deploy \\u{202e}gnigats");
    expect(document.querySelector("p")!.getAttribute("title")).toBe("a\\u{202e}b");
    expect(document.querySelector("pre")!.textContent).toBe("one\n\ttwo");

    rerender(
      <div>
        <p title="plain">{`Then ${RLO}later`}</p>
        <span>{`new ${RLO}node`}</span>
      </div>,
    );
    await settle();
    expect(document.body.textContent).not.toContain(RLO);
    expect(document.querySelector("span")!.textContent).toBe("new \\u{202e}node");
  });

  test("leaves the text a person types as it is", async () => {
    stop = guardHidden(document.body);
    render(<textarea defaultValue={`mine ${RLO}`} />);
    await settle();
    expect(document.querySelector("textarea")!.value).toBe(`mine ${RLO}`);
  });
});
