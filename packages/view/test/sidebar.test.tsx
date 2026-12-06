import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Project, RunRow, RunStatus } from "../src/api/contract.ts";
import { readFolded, readGroupBy } from "../src/shell/prefs.ts";
import { homeWith, openAt, runRow } from "./helpers/app.tsx";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const billing: Project = { name: "billing-api", dir: "/work/billing-api" };
const web: Project = { name: "web", dir: "/work/web" };

const row = (id: string, title: string, status: RunStatus, project: Project): RunRow => ({ ...runRow(id, title, status), project });

// Two projects, each with a run that needs the person and one that does not.
const home = {
  ...homeWith([
    row("r-7k2m", "TK-142 Add CSV export", "waiting", billing),
    row("r-3f9a", "TK-139 Retry webhooks", "running", billing),
    row("r-2b7e", "Release notes since v2.3.0", "waiting", web),
    row("r-6e0b", "Upgrade to Node 24", "stopped", web),
  ]),
  projects: [billing, web],
};

// The sidebar is a column at the default width, since jsdom has no matchMedia.
const sidebar = async () => within(await screen.findByRole("complementary", { name: "Sidebar" }));
const projectHead = (side: ReturnType<typeof within>, name: string) => side.findByRole("button", { name: new RegExp(`^${name}\\b`) });

test("switching to status and folding a project survive a remount of the page", async () => {
  const user = userEvent.setup();
  openAt("/start", home);
  let side = await sidebar();

  // By project at first: each project's head is a button that folds it, and every run shows.
  expect(side.getByRole("button", { name: "project" })).toHaveAttribute("aria-pressed", "true");
  const head = await projectHead(side, "billing-api");
  expect(head).toHaveAttribute("aria-expanded", "true");
  expect(side.getByRole("link", { name: "TK-139 Retry webhooks" })).toBeInTheDocument();

  // Folding billing-api hides all of its runs, the one that needs the person too.
  await user.click(head);
  expect(head).toHaveAttribute("aria-expanded", "false");
  expect(side.queryByRole("link", { name: "TK-139 Retry webhooks" })).toBeNull();
  expect(side.queryByRole("link", { name: "TK-142 Add CSV export" })).toBeNull();

  await user.click(side.getByRole("button", { name: "status" }));
  expect(await side.findByText("Needs you")).toBeInTheDocument();
  expect(readGroupBy()).toBe("status");
  expect(readFolded()).toEqual([billing.dir]);

  cleanup();
  openAt("/start", home);
  side = await sidebar();
  expect(side.getByRole("button", { name: "status" })).toHaveAttribute("aria-pressed", "true");
  expect(await side.findByText("Needs you")).toBeInTheDocument();
  expect(side.getByText("Running")).toBeInTheDocument();
  expect(side.getByText("Finished")).toBeInTheDocument();

  // A status group folds too, and the fold is kept beside the project's.
  const needsHead = await projectHead(side, "Needs you");
  expect(needsHead).toHaveAttribute("aria-expanded", "true");
  expect(side.getByRole("link", { name: "TK-142 Add CSV export" })).toBeInTheDocument();
  await user.click(needsHead);
  expect(needsHead).toHaveAttribute("aria-expanded", "false");
  expect(side.queryByRole("link", { name: "TK-142 Add CSV export" })).toBeNull();
  expect(readFolded()).toEqual([billing.dir, "status:needs"]);

  await user.click(side.getByRole("button", { name: "project" }));
  expect(await projectHead(side, "billing-api")).toHaveAttribute("aria-expanded", "false");
  expect(await projectHead(side, "web")).toHaveAttribute("aria-expanded", "true");
  expect(side.queryByRole("link", { name: "TK-139 Retry webhooks" })).toBeNull();
  expect(side.queryByRole("link", { name: "TK-142 Add CSV export" })).toBeNull();
  expect(side.getByRole("link", { name: "Upgrade to Node 24" })).toBeInTheDocument();
});

test("with a localStorage that throws on every call, the sidebar still groups runs by project", async () => {
  const refuse = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
  const user = userEvent.setup();
  openAt("/start", home);
  const side = await sidebar();

  expect(side.getByRole("button", { name: "project" })).toHaveAttribute("aria-pressed", "true");
  expect(await projectHead(side, "billing-api")).toHaveAttribute("aria-expanded", "true");
  expect(await projectHead(side, "web")).toHaveAttribute("aria-expanded", "true");
  for (const run of home.runs) expect(side.getByRole("link", { name: run.title })).toBeInTheDocument();

  // The choices still work for the visit.
  await user.click(await projectHead(side, "web"));
  expect(await projectHead(side, "web")).toHaveAttribute("aria-expanded", "false");
  expect(side.queryByRole("link", { name: "Upgrade to Node 24" })).toBeNull();
  await user.click(side.getByRole("button", { name: "status" }));
  expect(await side.findByText("Needs you")).toBeInTheDocument();
  expect(readGroupBy()).toBe("project");
  expect(readFolded()).toEqual([]);
});
