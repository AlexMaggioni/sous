import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { Home, Project, Run } from "../src/api/contract.ts";
import { router } from "../src/router.tsx";
import { homeWith, openAt } from "./helpers/app.tsx";
import { runs } from "./helpers/runs.ts";

// The run head's Works in shows a folder under the person's home folder as "~" and the rest, as
// E's paths read. Its workflow link keeps the whole path. home-paths.test.tsx tests the other
// pages' paths: it renders a page alone, which a test file of the whole page cannot share.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const HOME = "/Users/al";
const webHere: Project = { name: "web", dir: `${HOME}/code/web` };

/** /api/home of a person whose home folder is HOME, with these projects. */
const homeOf = (projects: Project[]): Home => ({ ...homeWith([]), here: projects[0] as Project, projects, userHome: HOME });

/** "~" and what follows HOME in `path`. */
const tilde = (path: string) => `~${path.slice(HOME.length)}`;

/** E's r-2b7e: release-notes, working in the web project's folder, with no branch. */
function folderRun(folder: string): Run {
  const base = runs["r-7k2m"] as Run;
  const { branch: _branch, ...rest } = base;
  return {
    ...rest,
    id: "r-2b7e",
    title: "release-notes",
    project: webHere,
    place: "folder",
    folder,
    workflow: { name: "release-notes", file: `${webHere.dir}/.sous/workflows/release-notes.md` },
  };
}

/** The b of the run head's Works in, once it shows. */
async function worksIn(): Promise<HTMLElement> {
  const label = await screen.findByText(/^Works in/);
  const value = label.parentElement?.querySelector("b");
  if (!(value instanceof HTMLElement)) throw new Error("Works in has no b");
  return value;
}

test("the run head's Works in shows a folder under the home folder as ~/..., and its workflow link keeps the whole dir", async () => {
  const run = folderRun(webHere.dir);
  openAt(`/runs/${run.id}`, homeOf([webHere]), { gets: { [`/api/runs/${run.id}`]: run } });
  const value = await worksIn();
  await waitFor(() => expect(value.textContent).toBe(tilde(webHere.dir)));
  expect(value.textContent).toBe("~/code/web");
  const link = document.querySelector('.meta a[href^="/workflows/release-notes"]');
  expect(link).toHaveAttribute("href", `/workflows/release-notes?project=${encodeURIComponent(webHere.dir)}`);
  // The link opens the workflow page with the whole dir as its ?project.
  await userEvent.setup().click(link as HTMLElement);
  await waitFor(() => expect(router.state.location.pathname).toBe("/workflows/release-notes"));
  expect(router.state.location.search).toEqual({ project: webHere.dir });
});

test("the run head's Works in shows a folder outside the home folder whole", async () => {
  const run = folderRun("/work/web");
  openAt(`/runs/${run.id}`, homeOf([webHere]), { gets: { [`/api/runs/${run.id}`]: run } });
  const value = await worksIn();
  // The home folder loads, and the folder still shows whole.
  await waitFor(() => expect(document.querySelector('.meta a[href^="/workflows/"]')).not.toBeNull());
  expect(value.textContent).toBe("/work/web");
});
