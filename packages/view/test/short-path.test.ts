import { expect, test } from "vitest";
import { shortPath } from "../src/format.ts";

// A path under the person's home folder shows as "~" and the rest, as E's paths read.

const HOME = "/Users/al";

test("a path under the home folder shows as ~ and the rest", () => {
  expect(shortPath(`${HOME}/code/web`, HOME)).toBe("~/code/web");
  expect(shortPath(`${HOME}/.claude/agents/implementer.md`, HOME)).toBe("~/.claude/agents/implementer.md");
  expect(shortPath(`${HOME}/code/billing-api/.sous/workflows/implement-ticket.md`, HOME)).toBe("~/code/billing-api/.sous/workflows/implement-ticket.md");
});

test("the home folder itself shows as ~", () => {
  expect(shortPath(HOME, HOME)).toBe("~");
});

test("a home folder given with a trailing slash shortens the same", () => {
  expect(shortPath(`${HOME}/code/web`, `${HOME}/`)).toBe("~/code/web");
  expect(shortPath(HOME, `${HOME}/`)).toBe("~");
});

test("a folder whose name only starts with the home's name shows whole", () => {
  expect(shortPath(`${HOME}ex/code/web`, HOME)).toBe(`${HOME}ex/code/web`);
});

test("a path outside the home folder shows whole", () => {
  expect(shortPath("/work/web/.sous/workflows/release-notes.md", HOME)).toBe("/work/web/.sous/workflows/release-notes.md");
  expect(shortPath("/Users", HOME)).toBe("/Users");
});

test("with no home folder known yet, or a home of /, every path shows whole", () => {
  expect(shortPath(`${HOME}/code/web`)).toBe(`${HOME}/code/web`);
  expect(shortPath(`${HOME}/code/web`, "")).toBe(`${HOME}/code/web`);
  expect(shortPath(`${HOME}/code/web`, "/")).toBe(`${HOME}/code/web`);
});
