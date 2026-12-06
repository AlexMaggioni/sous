// The screens of the new page that the stage 6 stories walk: mock E's 16 screens, as its mock
// control lists them, and /workflows, which E has no screen for. Each screen names the page's path
// on the fixture home (helpers/fixture-home.ts), E's hash, a selector that is visible once the
// screen shows its data, and an optional step that brings the screen to the state E's control
// names.
//
// The Build pages of one workflow, agent or skill link with ?project=<the project's dir,
// URL-encoded>, or ?project=~ for the user's (DESIGN.md section 2). The fixture's project dirs are
// temporary, so the list is a function of the fixture.

import type { Page } from "playwright";
import type { Fixture } from "./fixture-home.js";

/** One screen of the page, and E's screen it compares with. */
export interface Screen {
  /** E's name of the screen, such as `r-7k2m/reviewer`. */
  name: string;
  /** The page's path and search on the fixture home, such as `/runs/r-7k2m/reviewer`. */
  path: string;
  /** E's hash with no #, such as `run/r-7k2m/reviewer`, or undefined when E has no such screen. */
  hash?: string;
  /** A selector, for page.locator, whose first match is visible once the screen shows its data, on the page and on E alike. */
  ready: string;
  /** What brings the screen to E's state after it is ready, on the page and on E alike. */
  step?: (page: Page) => Promise<void>;
}

/**
 * The screens, in E's order, then /workflows. The workflow, agent and skill screens use the URL
 * their sidebar row links to: implement-ticket with billing-api's dir, and implementer and
 * writing-tests with ~, as they are the user's.
 */
export function SCREENS(fixture: Pick<Fixture, "projects">): Screen[] {
  const billing = encodeURIComponent(fixture.projects["billing-api"]);
  const run = (id: string, ready: string): Screen => ({ name: id, path: `/runs/${id}`, hash: `run/${id}`, ready });
  return [
    { name: "home", path: "/", hash: "home", ready: "#main .home-needs h3" },
    { name: "r-7k2m", path: "/runs/r-7k2m", hash: "run/r-7k2m", ready: NODE },
    { name: "r-7k2m/reviewer", path: "/runs/r-7k2m/reviewer", hash: "run/r-7k2m/reviewer", ready: 'h3:text-is("reviewer")', step: joinMenu },
    run("r-3f9a", NODE),
    run("r-2b7e", NODE),
    // A session draws no graph, so its title shows it read the run.
    run("r-8c1d", 'h1:has-text("Fix the failing date test")'),
    run("r-9d4c", NODE),
    run("r-1c5f", NODE),
    { name: "start", path: "/start", hash: "start", ready: 'h1:text-is("Start a run")' },
    { name: "workflow/implement-ticket", path: `/workflows/implement-ticket?project=${billing}`, hash: "workflow/implement-ticket", ready: NODE },
    { name: "agent/implementer", path: "/agents/implementer?project=~", hash: "agent/implementer", ready: 'h1:text-is("implementer")' },
    { name: "agents", path: "/agents", hash: "agents", ready: ROW },
    { name: "skills", path: "/skills", hash: "skills", ready: ROW },
    { name: "skill/writing-tests", path: "/skills/writing-tests?project=~", hash: "skill/writing-tests", ready: 'h1:text-is("writing-tests")' },
    { name: "mcp", path: "/mcp", hash: "mcp", ready: ROW },
    { name: "mcp/linear", path: "/mcp/linear", hash: "mcp/linear", ready: 'h1:text-is("linear")' },
    { name: "workflows", path: "/workflows", ready: ROW },
  ];
}

/** A member's node of a graph, on a run or a workflow. */
const NODE = "#canvas .node[data-member]";

/** A row of a Build list. */
const ROW = "#main .row";

/** How long E's Join menu step waits for E to draw the menu it opens from its hash. */
const E_MENU = 2000;

/**
 * Opens the reviewer card's Join menu, E's "reviewer + Join menu". E opens it with the card from
 * its hash, and the page only on a click of Join's "Open with" arrow, so the step clicks the arrow
 * when the menu is not open. On E, which is a file: URL, it first waits up to E_MENU for E to draw
 * the menu, so a late menu is not shut by the click. The page draws no menu before the click, so
 * it gets no such wait. Then it moves the mouse to the top left corner, off the arrow, so
 * `.btn.ink:hover` does not tint the arrow in the shot as E's shows it untinted.
 */
async function joinMenu(page: Page): Promise<void> {
  const menu = page.getByRole("menu");
  if (page.url().startsWith("file:")) await menu.waitFor({ state: "visible", timeout: E_MENU }).catch(() => undefined);
  if (!(await menu.isVisible())) await page.getByRole("button", { name: "Open with" }).click();
  await menu.waitFor({ state: "visible" });
  await page.mouse.move(0, 0);
}
