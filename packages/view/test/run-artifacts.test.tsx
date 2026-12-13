import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { router } from "../src/router.tsx";
import { calls, openAt } from "./helpers/app.tsx";
import { PNG_BASE64 } from "./helpers/run-views.ts";

// The artifact views (brief item 7): the run head links to the list of a run's artifacts, and each
// opens on its own route, where Markdown shows rendered, JSON pretty-printed, text as text, an image
// as an image, and any other file as a link that downloads it.

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Opens the artifact `file` of `entry` of `id`, and returns the page's main. */
async function artifactAt(id: string, entry: string, file: string): Promise<HTMLElement> {
  openAt(`/runs/${id}/artifact?entry=${encodeURIComponent(entry)}&file=${encodeURIComponent(file)}`);
  const main = await screen.findByRole("main");
  await within(main).findByRole("heading", { level: 1, name: file });
  return main;
}

test("the run head links to the run's artifacts, with their count", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-8c1d");
  const main = await screen.findByRole("main");
  const link = await within(main).findByRole("link", { name: "Artifacts 5" });
  expect(link).toHaveAttribute("href", "/runs/r-8c1d/artifacts");
  await user.click(link);
  await waitFor(() => expect(router.state.location.pathname).toBe("/runs/r-8c1d/artifacts"));
  expect(await within(main).findByRole("heading", { level: 1, name: "Artifacts" })).toBeInTheDocument();
});

test("the list of artifacts names each file, the entry that saved it and its size, and links to its view", async () => {
  openAt("/runs/r-8c1d/artifacts");
  const main = await screen.findByRole("main");
  const list = await waitFor(() => {
    const found = main.querySelector<HTMLElement>("ul.art-list");
    if (!found) throw new Error("no list yet");
    return found;
  });
  const items = within(list).getAllByRole("listitem");
  expect(items.map((item) => item.querySelector(".file-link")?.textContent)).toEqual(["report.md", "words.txt", "data.json", "chart.png", "bundle.zip"]);
  expect(items[0]).toHaveTextContent("build.1");
  expect(items[0]).toHaveTextContent("18 bytes");
  expect(items[3]).toHaveTextContent("70 bytes");
  expect(within(items[1]!).getByRole("link", { name: "words.txt" })).toHaveAttribute("href", "/runs/r-8c1d/artifact?entry=build.1&file=words.txt");
  expect(within(main).getByRole("link", { name: "Back to the run" })).toHaveAttribute("href", "/runs/r-8c1d");
  expect(calls.some((call) => call.method === "GET" && call.path === "/api/v1/runs/r-8c1d/artifacts")).toBe(true);
});

test("a run with no artifact says so", async () => {
  openAt("/runs/r-3f9a/artifacts");
  const main = await screen.findByRole("main");
  expect(await within(main).findByText("The run saved no artifact yet.")).toBeInTheDocument();
});

test("a Markdown artifact shows rendered, under the page's one heading of level 1", async () => {
  const main = await artifactAt("r-8c1d", "build.1", "report.md");
  expect(await within(main).findByRole("heading", { level: 2, name: "Report" })).toBeInTheDocument();
  expect(within(main).getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(within(main).getByText("REPORT-2421120570").tagName).toBe("P");
  expect(main).toHaveTextContent("Saved by build.1");
  expect(within(main).getByRole("link", { name: "All artifacts of the run" })).toHaveAttribute("href", "/runs/r-8c1d/artifacts");
  expect(calls.some((call) => call.path === "/api/v1/runs/r-8c1d/artifact?entry=build.1&file=report.md")).toBe(true);
});

test("a JSON artifact shows pretty-printed", async () => {
  const main = await artifactAt("r-8c1d", "build.1", "data.json");
  const shown = await waitFor(() => {
    const found = main.querySelector("pre.art-text");
    if (!found) throw new Error("no text yet");
    return found;
  });
  expect(shown).toHaveAttribute("data-kind", "json");
  expect(shown.textContent).toBe('{\n  "files": 1,\n  "words": [\n    "a",\n    "b"\n  ]\n}');
});

test("a text artifact shows as text", async () => {
  const main = await artifactAt("r-8c1d", "build.1", "words.txt");
  const shown = await waitFor(() => {
    const found = main.querySelector("pre.art-text");
    if (!found) throw new Error("no text yet");
    return found;
  });
  expect(shown).toHaveAttribute("data-kind", "text");
  expect(shown.textContent).toBe("WORDS-2643113570\n");
});

test("an image artifact shows as an image, from a data: URL the page's CSP allows", async () => {
  const main = await artifactAt("r-8c1d", "build.1", "chart.png");
  const image = await within(main).findByRole("img", { name: "chart.png" });
  expect(image).toHaveClass("art-img");
  expect(image).toHaveAttribute("src", `data:image/png;base64,${PNG_BASE64}`);
});

test("any other artifact shows as a link that downloads it", async () => {
  const main = await artifactAt("r-8c1d", "build.1", "bundle.zip");
  const link = await within(main).findByRole("link", { name: "Download bundle.zip" });
  expect(link).toHaveAttribute("download", "bundle.zip");
  expect(link).toHaveAttribute("href", "data:application/zip;base64,UEsDBA==");
});

test("an artifact the server does not have shows the server's sentence", async () => {
  const main = await artifactAt("r-8c1d", "build.1", "gone.txt");
  expect(await within(main).findByText("Nothing at /api/v1/runs/r-8c1d/artifact?entry=build.1&file=gone.txt.")).toBeInTheDocument();
});
