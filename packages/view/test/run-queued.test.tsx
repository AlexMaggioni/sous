import { screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { homeWith, openAt, runRow } from "./helpers/app.tsx";
import { runViews } from "./helpers/run-views.ts";

// A queued run (triggers design 8.6): it waits for a slot of its project. Home lists it under
// Running, since it has not ended, with its own icon and the words that it waits for a slot. The
// sidebar groups it as running. The run's head says Queued, with Stop and Discard.

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("home lists a queued run under Running with the queued icon, saying it waits for a slot", async () => {
  openAt("/", homeWith([runRow("r-q1", "Nightly sweep", "queued"), runRow("r-d1", "Old sweep", "done")]));
  const running = (await screen.findByRole("heading", { level: 2, name: /^Running/ })).closest<HTMLElement>(".sec")!;
  const link = await within(running).findByRole("link", { name: /Nightly sweep/ });
  expect(link.querySelector("svg.ico.queued")).not.toBeNull();
  expect(link.querySelector(".r")).toHaveTextContent(/^web, waits for a slot, asked for .+ ago$/);
  expect(within(running).queryByRole("link", { name: /Old sweep/ })).toBeNull();
});

test("the head of a queued run says Queued, with Stop and Discard", async () => {
  const done = runViews["r-8c1d"]!;
  const queued = { ...done, id: "r-q1", status: "queued" as const, endedAt: undefined, can: { tell: true, approve: true, stop: true, resume: false, discard: true } };
  openAt("/runs/r-q1", undefined, { views: { ...runViews, "r-q1": queued } });
  const main = await screen.findByRole("main");
  expect(router.state.location.pathname).toBe("/runs/r-q1");
  const head = (await within(main).findByRole("heading", { level: 1, name: done.title })).closest<HTMLElement>(".run-top")!;
  const status = head.querySelector(".run-status")!;
  expect(status).toHaveAttribute("data-status", "queued");
  expect(status.querySelector("b")).toHaveTextContent("Queued");
  expect(status.querySelector("svg.ico.queued")).not.toBeNull();
  expect(within(head.querySelector<HTMLElement>(".actions")!).queryAllByRole("button").map((button) => button.textContent)).toEqual(["Stop", "Discard"]);
});
