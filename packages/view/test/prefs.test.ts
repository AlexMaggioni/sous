import { afterEach, expect, test, vi } from "vitest";
import { lastPage, rememberPage } from "../src/shell/prefs.ts";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

test("a page the person visited reads back as the last page of its mode, with its search", () => {
  rememberPage("/runs/r-7k2m?member=reviewer");
  rememberPage("/agents/reviewer?project=web");
  expect(lastPage("run")).toBe("/runs/r-7k2m?member=reviewer");
  expect(lastPage("build")).toBe("/agents/reviewer?project=web");
});

test("a later page of a mode replaces the one before it, and leaves the other mode's page", () => {
  rememberPage("/workflows/implement-ticket");
  rememberPage("/start?size=team");
  rememberPage("/mcp/linear");
  expect(lastPage("build")).toBe("/mcp/linear");
  expect(lastPage("run")).toBe("/start?size=team");
});

test("with no saved page, Run opens / and Build has no page", () => {
  expect(lastPage("run")).toBe("/");
  expect(lastPage("build")).toBeUndefined();
});

test("a kept Build list path, which the page no longer has, reads as no Build page", () => {
  for (const path of ["/workflows", "/agents/", "/skills?x=1", "/mcp#top"]) {
    localStorage.setItem("sous.lastBuild", path);
    expect(lastPage("build")).toBeUndefined();
  }
  rememberPage("/mcp/linear");
  expect(lastPage("build")).toBe("/mcp/linear");
});

test("with a localStorage that throws on every call, a read gives the first page and a write throws nothing", () => {
  const refuse = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
  expect(() => rememberPage("/runs/r-7k2m")).not.toThrow();
  expect(() => rememberPage("/skills/release-notes")).not.toThrow();
  expect(lastPage("run")).toBe("/");
  expect(lastPage("build")).toBeUndefined();
});
