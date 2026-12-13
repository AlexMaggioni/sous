import type { EventView, RunView } from "@sous-run/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi, type MockInstance } from "vitest";
import { router } from "../src/router.tsx";
import { acts, holdActs, openAt, refusePosts } from "./helpers/app.tsx";
import { HANDOFF_MESSAGE, runViews } from "./helpers/run-views.ts";

// The step panel (brief item 5): a click on a step opens it beside the step, and it shows the
// step's settings and exits, then each entry with the message it received, its handoff message,
// its scripts with their exit codes and output, its artifacts and a link to its transcript. Message
// aims the box at the entry, and Join opens the entry's session, as a member's card did.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** Opens the run page at `path` and returns the step panel, once it shows. */
async function panelAt(path: string, views?: Record<string, RunView>): Promise<HTMLElement> {
  openAt(path, undefined, views ? { views } : {});
  await waitFor(() => expect(document.querySelector(".step-pop")).not.toBeNull());
  return document.querySelector<HTMLElement>(".step-pop")!;
}

/** The value of the panel's line `term`. */
function kv(panel: HTMLElement, term: string): string {
  const dt = [...panel.querySelectorAll("dt")].find((each) => each.textContent === term);
  return dt?.nextElementSibling?.textContent ?? "";
}

/** The section of the entry `path`. */
const entrySection = (panel: HTMLElement, path: string) => within(panel).getByRole("region", { name: `Entry ${path}` });

test("a click on a step opens its panel, and the URL names the step", async () => {
  const user = userEvent.setup();
  openAt("/runs/r-7k2m");
  const box = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('button.node.step[data-step="review"]');
    if (!found) throw new Error("no review box yet");
    return found;
  });
  await user.click(box);
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m?step=review"));
  const panel = document.querySelector<HTMLElement>(".step-pop")!;
  expect(within(panel).getByRole("heading", { level: 3, name: "review" })).toBeInTheDocument();
});

test("the panel of an agent step shows its settings, its exits and its entry: what it handed on, its scripts, its artifacts and its transcript", async () => {
  const panel = await panelAt("/runs/r-7k2m?step=implement");
  expect(within(panel).getByRole("heading", { level: 3, name: "implement" })).toBeInTheDocument();
  expect(panel.querySelector(".pop-head .st")).toHaveTextContent("done, 1 entry");
  expect(kv(panel, "Kind")).toBe("agent");
  expect(kv(panel, "Agent")).toBe("implementer");
  expect(kv(panel, "Model")).toBe("Claude Code, opus, high effort");
  // Its one exit is named as its target, so the panel names the target once.
  expect(kv(panel, "Exits")).toBe("review. The tests pass.");

  const entry = entrySection(panel, "implement.1");
  expect(entry.querySelector(".entry-from")).toHaveTextContent(/^It took review\.$/);
  expect(within(entry).queryByText("Message it received")).toBeNull();
  expect(within(entry).getByText("Handoff message")).toBeInTheDocument();
  expect(within(entry).getByRole("heading", { level: 2, name: "Done" })).toBeInTheDocument();
  expect(HANDOFF_MESSAGE).toContain("## Done");
  const script = entry.querySelector(".script-l")!;
  expect(script).toHaveAttribute("data-code", "0");
  expect(script).toHaveTextContent(".sous/scripts/check.sh exited with code 0 in 812ms.");
  expect(within(entry).getByRole("link", { name: "notes.md" })).toHaveAttribute("href", "/runs/r-7k2m/artifact?entry=implement.1&file=notes.md");
  expect(within(entry).getByRole("link", { name: "Read its transcript" })).toHaveAttribute("href", "/runs/r-7k2m/transcript?entry=implement.1");
  expect(await within(panel).findByRole("button", { name: "Join in Terminal" })).toBeInTheDocument();
  expect(within(panel).getByRole("button", { name: "Open with" })).toBeInTheDocument();
  // implement.1 is done, so its panel has no Message (decision 94).
  expect(within(panel).queryByRole("button", { name: "Message" })).toBeNull();
});

test("an entry another handed off to shows the exit that led to it and the message it received", async () => {
  const panel = await panelAt("/runs/r-7k2m?step=review");
  expect(kv(panel, "Cap")).toBe("3 entries");
  expect(kv(panel, "Exits")).toBe("changes to implement. The change needs more work.ship to verify");
  const entry = entrySection(panel, "review.1");
  expect(entry.querySelector(".entry-from")).toHaveTextContent(/^After implement\.1 took review\.$/);
  expect(within(entry).getByText("Message it received")).toBeInTheDocument();
  expect(within(entry).getByRole("heading", { level: 2, name: "Done" })).toBeInTheDocument();
  expect(within(entry).queryByText("Handoff message")).toBeNull();
});

test("a branch's first entry shows the message its parallel step's entry received (8.2)", async () => {
  const run = runViews["r-p4r1"]!;
  const [review, merge] = run.frame.steps;
  const handed: EventView = { seq: 99, at: run.events[0]!.at, kind: "handoff", frame: "", entry: "triage.1", exit: "review", to: "review", message: "Two files changed.", artifacts: [] };
  const views = { ...runViews, "r-p4r1": { ...run, events: [handed, ...run.events], frame: { ...run.frame, steps: [{ ...review!, entries: [{ ...review!.entries[0]!, from: "triage.1" }] }, merge!] } } };
  const panel = await panelAt("/runs/r-p4r1?step=review.1%2Fcorrectness%2Fcorrectness", views);
  const entry = entrySection(panel, "review.1/correctness/correctness.1");
  expect(entry.querySelector(".entry-from")).toBeNull();
  expect(entry).toHaveTextContent("Message it received");
  expect(entry).toHaveTextContent("Two files changed.");
});

test("a step with no entry says when it starts, and has no Message or Join", async () => {
  const panel = await panelAt("/runs/r-7k2m?step=verify");
  expect(kv(panel, "Kind")).toBe("script");
  expect(kv(panel, "Agent")).toBe("");
  expect(within(panel).getByText("No entry yet. It starts when an exit leads to it.")).toBeInTheDocument();
  expect(within(panel).queryByRole("button", { name: "Message" })).toBeNull();
  expect(within(panel).queryByRole("button", { name: /^Join in/ })).toBeNull();
});

test("an approval's entry shows the message it received, and has no transcript", async () => {
  const panel = await panelAt("/runs/r-2b7e?step=check");
  expect(kv(panel, "Kind")).toBe("approval");
  const entry = entrySection(panel, "check.1");
  expect(entry.querySelector(".entry-from")).toHaveTextContent("After draft.1 took ready.");
  expect(within(entry).getByText("Message it received")).toBeInTheDocument();
  expect(entry).toHaveTextContent("The draft is in draft.md.");
  expect(within(entry).queryByRole("link", { name: "Read its transcript" })).toBeNull();
});

test("a blocked entry shows the handoff message that the cap stopped", async () => {
  const panel = await panelAt("/runs/r-6e0b?step=review");
  const entry = entrySection(panel, "review.1");
  expect(entry.querySelector(".entry-h")).toHaveTextContent("review.1blocked");
  expect(entry.querySelector(".entry-from")).toHaveTextContent(/^After work\.1 took review\.$/);
  expect(within(entry).getByText("Handoff message")).toBeInTheDocument();
  expect(entry).toHaveTextContent("Do one more pass.");
});

test("a step's entries show newest first", async () => {
  const run = runViews["r-7k2m"]!;
  const [implement, review, verify] = run.frame.steps;
  const again = { ...implement!.entries[0]!, path: "implement.2", entry: 2, state: "running" as const, from: "review.1", artifacts: [], scripts: [] };
  const views = { ...runViews, "r-7k2m": { ...run, frame: { ...run.frame, steps: [{ ...implement!, state: "running" as const, entries: [...implement!.entries, again] }, review!, verify!] } } };
  const panel = await panelAt("/runs/r-7k2m?step=implement", views);
  expect([...panel.querySelectorAll(".entry-sec")].map((section) => section.getAttribute("data-entry"))).toEqual(["implement.2", "implement.1"]);
  expect(panel.querySelector(".pop-head .st")).toHaveTextContent("running, 2 entries");
});

test("a handoff script that refused shows its exit code, its problems and the output sous gave the agent", async () => {
  const run = runViews["r-7k2m"]!;
  const [implement, review, verify] = run.frame.steps;
  const failed = { entry: "implement.1", phase: "handoff" as const, command: ".sous/scripts/check.sh", code: 1, ms: 1500, problems: ["It did not save report.json."] };
  const entry = { ...implement!.entries[0]!, scripts: [failed, implement!.entries[0]!.scripts[0]!] };
  const refused = { kind: "refused", entry: "implement.1", why: "script", text: "FAIL src/export.test.ts\n1 test failed", seq: 99, at: run.events[0]!.at, frame: "" } as EventView;
  const views = {
    ...runViews,
    "r-7k2m": { ...run, events: [...run.events, refused], frame: { ...run.frame, steps: [{ ...implement!, entries: [entry] }, review!, verify!] } },
  };
  const panel = await panelAt("/runs/r-7k2m?step=implement", views);
  const scripts = panel.querySelectorAll(".script-l");
  expect(scripts[0]).toHaveAttribute("data-code", "1");
  expect(scripts[0]).toHaveTextContent(".sous/scripts/check.sh exited with code 1 in 2s.");
  expect(scripts[0]!.querySelector(".bad")).not.toBeNull();
  expect(within(scripts[0] as HTMLElement).getByRole("listitem")).toHaveTextContent("It did not save report.json.");
  expect(scripts[0]!.querySelector("pre.out")).toHaveTextContent("FAIL src/export.test.ts 1 test failed");
  expect(scripts[1]!.querySelector("pre.out")).toBeNull();
  expect(scripts[1]!.querySelector(".ok")).not.toBeNull();
});

test("each handoff script that refused shows the output of its own refusal, in order, and hidden characters as code points", async () => {
  const run = runViews["r-7k2m"]!;
  const [implement, review, verify] = run.frame.steps;
  const script = (code: number, ms: number) => ({ entry: "implement.1", phase: "handoff" as const, command: ".sous/scripts/check.sh", code, ms });
  const entry = { ...implement!.entries[0]!, scripts: [script(1, 1500), script(2, 900), script(0, 812)] };
  const at = run.events[0]!.at;
  const refused = (seq: number, why: string, text: string) => ({ kind: "refused", entry: "implement.1", why, text, seq, at, frame: "" }) as EventView;
  const events = [
    ...run.events,
    refused(97, "script", "FAIL first try‮"),
    refused(98, "artifacts", "It did not save report.json."),
    refused(99, "script", "FAIL second try"),
  ];
  const views = { ...runViews, "r-7k2m": { ...run, events, frame: { ...run.frame, steps: [{ ...implement!, entries: [entry] }, review!, verify!] } } };
  const panel = await panelAt("/runs/r-7k2m?step=implement", views);
  const outputs = [...panel.querySelectorAll(".script-l")].map((line) => line.querySelector("pre.out")?.textContent ?? null);
  expect(outputs).toEqual(["FAIL first try\\u{202e}", "FAIL second try", null]);
});

/** The panel of review.1 of r-7k2m, once its Join shows the first app the server found. */
async function reviewJoin(): Promise<HTMLElement> {
  const panel = await panelAt("/runs/r-7k2m?step=review");
  await within(panel).findByRole("button", { name: "Join in Terminal" });
  return panel;
}

/** Opens the Open with menu of `panel`, and returns the menu. */
async function openWith(user: ReturnType<typeof userEvent.setup>, panel: HTMLElement): Promise<HTMLElement> {
  await user.click(within(panel).getByRole("button", { name: "Open with" }));
  return screen.findByRole("menu");
}

test("Join asks the server to open the entry's session in the first terminal app it found", async () => {
  const user = userEvent.setup();
  const panel = await reviewJoin();
  await user.click(within(panel).getByRole("button", { name: "Join in Terminal" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-7k2m/open", body: { entry: "review.1", app: "terminal" } })]));
});

test("Open with lists the server's apps with the last used one checked, and a pick opens the session there and becomes the last used", async () => {
  const user = userEvent.setup();
  const panel = await reviewJoin();
  let menu = await openWith(user, panel);
  expect(within(menu).getByText("Open with")).toBeInTheDocument();
  const items = within(menu).getAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual(["Terminallast used", "Ghostty", "Copy commandsous join r-7k2m review.1"]);

  await user.click(within(menu).getByRole("menuitem", { name: "Ghostty" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-7k2m/open", body: { entry: "review.1", app: "ghostty" } })]));
  expect(await within(panel).findByRole("button", { name: "Join in Ghostty" })).toBeInTheDocument();
  expect(localStorage.getItem("sous.joinApp")).toBe("ghostty");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  menu = await openWith(user, panel);
  expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Terminal", "Ghosttylast used", "Copy commandsous join r-7k2m review.1"]);
});

test("a Join the server refuses shows its sentence", async () => {
  const user = userEvent.setup();
  const panel = await reviewJoin();
  refusePosts("No terminal app was found.");
  await user.click(within(panel).getByRole("button", { name: "Join in Terminal" }));
  expect(await screen.findByText("No terminal app was found.")).toBeInTheDocument();
});

test("Copy command copies the join command of the entry, closes the menu and opens nothing", async () => {
  const user = userEvent.setup();
  const panel = await reviewJoin();
  const menu = await openWith(user, panel);
  await user.click(within(menu).getByText("Copy command"));
  expect(await navigator.clipboard.readText()).toBe("sous join r-7k2m review.1");
  expect(await screen.findByText("Command copied")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(acts()).toEqual([]);
});

const COULD_NOT_COPY = "Could not copy. The command is sous join r-7k2m review.1.";

test("Copy command with no clipboard, as on a page served over plain http, shows the command in a toast", async () => {
  const user = userEvent.setup();
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as unknown as Clipboard);
  const panel = await reviewJoin();
  const menu = await openWith(user, panel);
  await user.click(within(menu).getByText("Copy command"));
  expect(await screen.findByText(COULD_NOT_COPY)).toBeInTheDocument();
  expect(screen.queryByText("Command copied")).toBeNull();
});

test("Copy command with a clipboard that refuses shows the command in a toast", async () => {
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new DOMException("Write permission denied.", "NotAllowedError"));
  const panel = await reviewJoin();
  const menu = await openWith(user, panel);
  await user.click(within(menu).getByText("Copy command"));
  expect(await screen.findByText(COULD_NOT_COPY)).toBeInTheDocument();
  expect(screen.queryByText("Command copied")).toBeNull();
});

/** The items of `menu` that say last used. */
const lastUsed = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .filter((item) => within(item).queryByText(/last used/) !== null)
    .map((item) => item.textContent);

test("Join reads the app this browser stored before the page opened, uses it, and marks it last used", async () => {
  localStorage.setItem("sous.joinApp", "ghostty");
  const user = userEvent.setup();
  const panel = await panelAt("/runs/r-7k2m?step=review");
  await user.click(await within(panel).findByRole("button", { name: "Join in Ghostty" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ path: "/api/v1/runs/r-7k2m/open", body: { entry: "review.1", app: "ghostty" } })]));
  expect(lastUsed(await openWith(user, panel))).toEqual(["Ghosttylast used"]);
});

test("a stored app that is not in the list marks the first app last used, the one Join uses", async () => {
  localStorage.setItem("sous.joinApp", "warp");
  const user = userEvent.setup();
  const panel = await reviewJoin();
  expect(lastUsed(await openWith(user, panel))).toEqual(["Terminallast used"]);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await user.click(within(panel).getByRole("button", { name: "Join in Terminal" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ path: "/api/v1/runs/r-7k2m/open", body: { entry: "review.1", app: "terminal" } })]));
});

/** The calls to focus() on `inside` or an element in it, and that there was one. */
function focusCalls(focus: MockInstance<HTMLElement["focus"]>, inside: HTMLElement): Array<Parameters<HTMLElement["focus"]>> {
  const calls = focus.mock.contexts.flatMap((context, index) => (context instanceof Node && inside.contains(context) ? [focus.mock.calls[index]!] : []));
  expect(calls).not.toHaveLength(0);
  return calls;
}

/** The calls in `calls` that may scroll the page: those without preventScroll true. */
const scrolling = (calls: Array<Parameters<HTMLElement["focus"]>>) => calls.filter((call) => call[0]?.preventScroll !== true);

test("a click on Open with focuses the menu with no scroll", async () => {
  const user = userEvent.setup();
  const panel = await reviewJoin();
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  const menu = await openWith(user, panel);
  await waitFor(() => expect(menu).toHaveFocus());
  expect(scrolling(focusCalls(focus, menu))).toEqual([]);
});

test("Enter on Open with focuses the menu's first item with no scroll", async () => {
  const user = userEvent.setup();
  const panel = await reviewJoin();
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  within(panel).getByRole("button", { name: "Open with" }).focus();
  await user.keyboard("{Enter}");
  const menu = await screen.findByRole("menu");
  const first = within(menu).getAllByRole("menuitem")[0]!;
  await waitFor(() => expect(first).toHaveFocus());
  expect(scrolling(focusCalls(focus, menu))).toEqual([]);
});

test("Escape closes the menu alone and gives focus back to Open with with no scroll", async () => {
  const user = userEvent.setup();
  const panel = await reviewJoin();
  const arrow = within(panel).getByRole("button", { name: "Open with" });
  await openWith(user, panel);
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await waitFor(() => expect(arrow).toHaveFocus());
  expect(scrolling(focusCalls(focus, arrow))).toEqual([]);
  expect(panel).toBeInTheDocument();
  expect(router.state.location.href).toBe("/runs/r-7k2m?step=review");
});

test("while a Join is out, Join and Open with are disabled, and a second click opens nothing more", async () => {
  const user = userEvent.setup();
  const panel = await reviewJoin();
  const join = within(panel).getByRole("button", { name: "Join in Terminal" });
  const arrow = within(panel).getByRole("button", { name: "Open with" });
  const release = holdActs();
  await user.click(join);
  await waitFor(() => expect(join).toBeDisabled());
  expect(arrow).toBeDisabled();
  await user.click(join);
  await user.click(arrow);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(acts()).toHaveLength(1);

  release();
  await waitFor(() => expect(join).toBeEnabled());
  expect(arrow).toBeEnabled();
  expect(acts()).toHaveLength(1);
});

test("an entry with no session has no Join", async () => {
  const panel = await panelAt("/runs/r-n3st?step=wrap-up.1%2Fsummary");
  expect(within(panel).getByRole("button", { name: "Message" })).toBeInTheDocument();
  expect(within(panel).queryByRole("button", { name: /^Join in/ })).toBeNull();
  expect(within(panel).queryByRole("button", { name: "Open with" })).toBeNull();
});

test("Message aims the box at the step's entry, and what the box sends goes to it", async () => {
  const user = userEvent.setup();
  const panel = await panelAt("/runs/r-p4r1?step=review.1%2Fstyle%2Fstyle");
  const pane = screen.getByRole("complementary", { name: "Thread" });
  const target = () => pane.querySelector("#composer .to-row .rchip .mono");
  expect(target()).toHaveTextContent("review.1/correctness/correctness.1");
  await user.click(within(panel).getByRole("button", { name: "Message" }));
  await waitFor(() => expect(target()).toHaveTextContent("review.1/style/style.1"));
  const box = within(pane).getByRole("textbox", { name: "Your answer" });
  await waitFor(() => expect(box).toHaveFocus());
  await user.type(box, "Spaces.");
  await user.click(within(pane).getByRole("button", { name: "Send answer" }));
  await waitFor(() =>
    expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-p4r1/tell", body: { text: "Spaces.", entry: "review.1/style/style.1" } })]),
  );
});

test("a done entry's panel has Join and no Message, since the engine refuses a message to an entry that ended (decision 94)", async () => {
  const panel = await panelAt("/runs/r-7k2m?step=implement");
  expect(entrySection(panel, "implement.1")).toBeInTheDocument();
  expect(await within(panel).findByRole("button", { name: "Join in Terminal" })).toBeInTheDocument();
  expect(within(panel).queryByRole("button", { name: "Message" })).toBeNull();
});

test("a blocked entry's panel has Message, and the box it opens keeps the message for that entry when the run resumes (decisions 85 and 94)", async () => {
  const user = userEvent.setup();
  const panel = await panelAt("/runs/r-6e0b?step=review");
  await user.click(within(panel).getByRole("button", { name: "Message" }));
  const pane = screen.getByRole("complementary", { name: "Thread" });
  const box = within(pane).getByRole("textbox", { name: "Message" });
  await waitFor(() => expect(box).toHaveFocus());
  expect(box).toHaveAttribute("placeholder", "Leave a message for when the run resumes.");
  expect(pane.querySelector("#composer .to-row .rchip .mono")).toHaveTextContent("review.1");
  await user.type(box, "Take one more pass.");
  await user.click(within(pane).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(acts()).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/runs/r-6e0b/tell", body: { text: "Take one more pass.", entry: "review.1" } })]));
});

test("a helper's step opens its panel beside the helper", async () => {
  const panel = await panelAt("/runs/r-n3st?step=implement.1%2F~scout%2Fmain");
  expect(within(panel).getByRole("heading", { level: 3, name: "main" })).toBeInTheDocument();
  expect(entrySection(panel, "implement.1/~scout/main.1")).toHaveTextContent("Found 3 pages.");
});

test("Close and Escape close the panel and clear the step from the URL", async () => {
  const user = userEvent.setup();
  const panel = await panelAt("/runs/r-7k2m?step=review");
  await user.click(within(panel).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m"));
  await waitFor(() => expect(document.querySelector(".step-pop")).toBeNull());

  await user.click(document.querySelector<HTMLElement>('button.node.step[data-step="implement"]')!);
  await waitFor(() => expect(document.querySelector(".step-pop")).not.toBeNull());
  await user.keyboard("{Escape}");
  await waitFor(() => expect(router.state.location.href).toBe("/runs/r-7k2m"));
});
