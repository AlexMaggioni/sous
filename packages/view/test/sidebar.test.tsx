import type { Project, RunRow, ShownStatus } from "@sous-run/sdk";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { readFolded, readGroupBy } from "../src/shell/prefs.ts";
import { homeWith, openAt, runRow } from "./helpers/app.tsx";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const billing: Project = { name: "billing-api", dir: "/work/billing-api" };
const web: Project = { name: "web", dir: "/work/web" };

const row = (id: string, title: string, status: ShownStatus, project: Project): RunRow => ({ ...runRow(id, title, status), project: project.dir });

// Two projects, each with a run that needs the person and one that does not, in the order GET
// /projects lists them.
const runs = [
  row("r-7k2m", "TK-142 Add CSV export", "waiting", billing),
  row("r-3f9a", "TK-139 Retry webhooks", "running", billing),
  row("r-2b7e", "Release notes since v2.3.0", "waiting", web),
  row("r-6e0b", "Upgrade to Node 24", "stopped", web),
];
const home = { ...homeWith(runs), projects: [billing, web] };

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
  for (const run of runs) expect(side.getByRole("link", { name: run.title })).toBeInTheDocument();

  // The choices still work for the visit.
  await user.click(await projectHead(side, "web"));
  expect(await projectHead(side, "web")).toHaveAttribute("aria-expanded", "false");
  expect(side.queryByRole("link", { name: "Upgrade to Node 24" })).toBeNull();
  await user.click(side.getByRole("button", { name: "status" }));
  expect(await side.findByText("Needs you")).toBeInTheDocument();
  expect(readGroupBy()).toBe("project");
  expect(readFolded()).toEqual([]);
});

test("by project the runs follow GET /projects, by status a running or waiting run with a wait needs the person and a stopped one is finished, and Home counts those runs", async () => {
  const user = userEvent.setup();
  const other = "/work/other";
  // GET /projects lists web before billing-api, and r-1c5f's folder is in no project. All runs
  // started at the same minute, so the runs of one rank keep the order GET /runs lists them in.
  const grouped: RunRow[] = [
    row("r-7k2m", "TK-142 Add CSV export", "waiting", billing),
    row("r-3f9a", "TK-139 Retry webhooks", "running", billing),
    { ...row("r-4a2c", "TK-151 Sort the export", "waiting", billing), waits: [] },
    row("r-6e0b", "Upgrade to Node 24", "stopped", web),
    {
      ...row("r-2b7e", "Release notes since v2.3.0", "stopped", web),
      waits: [{ kind: "approval", entry: "approve.1", text: "Ship it?", since: "2026-12-05T09:01:00.000Z", exits: [{ name: "ship", to: "post", taken: 0 }] }],
    },
    { ...runRow("r-1c5f", "Try the new linter", "failed"), project: other },
  ];
  openAt("/start", { ...homeWith(grouped), projects: [web, billing] });
  const side = await sidebar();
  const aside = await screen.findByRole("complementary", { name: "Sidebar" });
  const linksOf = async (head: string) => {
    const group = (await projectHead(side, head)).closest(".group") as HTMLElement;
    return within(group)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
  };

  await projectHead(side, "web");
  expect([...aside.querySelectorAll(".group-h.proj .pn")].map((name) => name.textContent)).toEqual(["web", "billing-api", "other"]);
  // r-2b7e is stopped, so its open approval does not put it first (view decision 67).
  expect(await linksOf("web")).toEqual(["/runs/r-6e0b", "/runs/r-2b7e"]);
  expect(await linksOf("billing-api")).toEqual(["/runs/r-7k2m", "/runs/r-3f9a", "/runs/r-4a2c"]);
  expect(await linksOf("other")).toEqual(["/runs/r-1c5f"]);

  // A project with a run that waits for the person has the dot. web's only wait is in a stopped
  // run, so web has none, as other has none.
  const dot = (head: HTMLElement) => head.querySelector(".pdot");
  expect(dot(await projectHead(side, "web"))).toBeNull();
  expect(dot(await projectHead(side, "billing-api"))).toHaveAttribute("title", "1 run needs you");
  expect(dot(await projectHead(side, "other"))).toBeNull();

  // Home counts the live runs with a wait: r-7k2m, and not the stopped r-2b7e.
  const homeLink = side.getByRole("link", { name: /^Home/ });
  expect(homeLink.querySelector(".count")).toHaveTextContent(/^1$/);

  await user.click(side.getByRole("button", { name: "status" }));
  await side.findByText("Needs you");
  expect([...aside.querySelectorAll(".group-h.status")].map((head) => head.querySelector("span:not(.chev)")?.textContent)).toEqual(["Needs you", "Running", "Finished"]);
  expect(await linksOf("Needs you")).toEqual(["/runs/r-7k2m"]);
  // A waiting run with no wait for the person is at work.
  expect(await linksOf("Running")).toEqual(["/runs/r-3f9a", "/runs/r-4a2c"]);
  // A stopped run with an open approval is finished.
  expect(await linksOf("Finished")).toEqual(["/runs/r-6e0b", "/runs/r-2b7e", "/runs/r-1c5f"]);
});
