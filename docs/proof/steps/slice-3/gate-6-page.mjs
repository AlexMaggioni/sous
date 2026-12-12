// The browser part of gate 6, which gate-6.sh starts with the server's address, the run's id, the
// note to approve with and the evidence folder. It drives the run's page in Chromium through the
// playwright library of packages/cli2, and runs axe (@axe-core/playwright) on each view at 1440x900
// and 375x812, in the light and the dark theme. axe's serious and critical issues fail the gate, as
// the page's own browser stories fail on them (packages/cli2/test/helpers/browser.ts); every issue
// axe found, of any impact, goes to axe.json. Each view's screenshot goes to the evidence folder.
// Console errors, page errors and CSP violations fail the gate too. It prints "ok" or "FAIL" for
// each check, and exits 1 when one failed.
//
//   node gate-6-page.mjs <url> <run> <note> <evidence folder>

import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const CLI2 = new URL("../../../../packages/cli2/package.json", import.meta.url);
const need = createRequire(CLI2);
const { chromium } = need("playwright");
const { AxeBuilder } = need("@axe-core/playwright");

const [url, run, note, evidence] = process.argv.slice(2);
const SIZES = { desktop: { width: 1440, height: 900 }, phone: { width: 375, height: 812 } };
const THEMES = ["light", "dark"];
let checks = 0;
let fails = 0;
const ok = (what) => {
  checks += 1;
  console.log(`ok   ${what}`);
};
const bad = (what) => {
  checks += 1;
  fails += 1;
  console.log(`FAIL ${what}`);
};
const same = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? ok(`${what}: ${JSON.stringify(got)}`) : bad(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
// step(what, fn): runs one step of a story, and records a failure with its error instead of stopping.
async function step(what, fn) {
  try {
    const got = await fn();
    ok(got === undefined ? what : `${what}: ${got}`);
  } catch (error) {
    bad(`${what}: ${String(error.message ?? error).split("\n")[0]}`);
  }
}

const axeFound = [];
/** Waits until the page's animations ended, as the page's own axe helper does, then runs axe. */
async function axe(page, view, size, theme) {
  await page.evaluate(`(async () => {
    const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const marked = () => document.querySelector("[data-starting-style], [data-ending-style]") !== null;
    const ending = () => document.getAnimations().filter((each) => each.playState === "running" && each.effect?.getComputedTiming().iterations !== Infinity);
    const until = performance.now() + 5000;
    await frames();
    while (marked() && performance.now() < until) await frames();
    let quiet = 0;
    while (quiet < 2 && performance.now() < until) {
      await frames();
      const running = ending();
      if (running.length === 0 && !marked()) quiet += 1;
      else { quiet = 0; await Promise.all(running.map((each) => each.finished.catch(() => undefined))); }
    }
  })()`);
  const { violations, passes } = await new AxeBuilder({ page }).analyze();
  for (const violation of violations) axeFound.push({ view, size, theme, id: violation.id, impact: violation.impact, help: violation.help, nodes: violation.nodes.map((node) => node.target.join(" ")) });
  const serious = violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
  const lesser = violations.length - serious.length;
  if (serious.length === 0) ok(`axe on the ${view} at ${size} in ${theme}: ${passes.length} rules pass, no serious or critical issue${lesser ? `, ${lesser} lesser (axe.json)` : ""}`);
  else bad(`axe on the ${view} at ${size} in ${theme}: ${serious.map((v) => `${v.impact} ${v.id} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`).join("; ")}`);
  await page.screenshot({ path: join(evidence, `${view}-${size}-${theme}.png`), fullPage: true });
}

async function keepsWidth(page, view) {
  const [scroll, width] = await page.evaluate("[document.documentElement.scrollWidth, window.innerWidth]");
  if (scroll <= width) ok(`the ${view} at 375 does not scroll sideways (${scroll} <= ${width})`);
  else bad(`the ${view} at 375 scrolls sideways: ${scroll} > ${width}`);
}

const browser = await chromium.launch();
/** Opens the run's page at a size in a theme, and records its console errors, page errors and CSP violations. */
async function open(size, theme) {
  const context = await browser.newContext({ viewport: SIZES[size], colorScheme: theme });
  context.setDefaultTimeout(15_000);
  const problems = [];
  await context.exposeBinding("__csp", (_source, text) => void problems.push(`CSP violation: ${text}`));
  await context.addInitScript(`document.addEventListener("securitypolicyviolation", (e) => window.__csp(e.violatedDirective + " blocked " + (e.blockedURI || "inline")));`);
  const page = await context.newPage();
  page.on("console", (message) => message.type() === "error" && problems.push(`console error: ${message.text()}`));
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  await page.goto(`${url}/runs/${run}`, { waitUntil: "load" });
  return {
    page,
    async close() {
      await context.close();
      same(`no console error, page error or CSP violation at ${size} in ${theme}`, problems, []);
    },
  };
}

// Before the approval, at each size in each theme: the steps and exits, the step panel, the
// transcript of plan.1 and the artifact plan.md.
for (const size of Object.keys(SIZES)) {
  for (const theme of THEMES) {
    console.log(`\nThe waiting run at ${size} in ${theme}:`);
    const { page, close } = await open(size, theme);
    await step("the run is waiting", () => page.locator('.run-status[data-status="waiting"]').waitFor({ state: "attached" }));
    for (const id of ["plan", "gate", "finish"]) await step(`the graph has the step ${id}`, () => page.locator(`button.node.step[data-step="${id}"]`).waitFor());
    const exits = await page.locator(".elabel").evaluateAll((labels) => labels.map((label) => label.getAttribute("title")));
    same("the graph's exits", exits.map((title) => title.replace(/ Taken \d+ times?\.$/, "")).sort(), ["Exit gate from plan to gate.", "Exit redo from gate to plan.", "Exit ship from gate to finish.", "Exit done from finish to done."].sort());
    same("the exit taken from plan to gate is counted once", await page.locator('.elabel[title^="Exit gate from plan to gate."] .cnt').textContent().catch(() => null), "1");
    if (size === "phone") {
      await step("the strip under the graph says gate.1 waits", async () => {
        const text = (await page.locator(".peek.needs .ph1").textContent())?.trim();
        if (text !== "gate.1 waits for your approval") throw new Error(`it says ${JSON.stringify(text)}`);
        return text;
      });
      await keepsWidth(page, "run");
    }
    await axe(page, "run", size, theme);

    await step("clicking the step plan opens its panel, Entry plan.1, with its message", async () => {
      await page.locator('button.node.step[data-step="plan"]').click();
      const entry = page.getByRole("region", { name: "Entry plan.1" });
      await entry.getByText("The plan is saved.").waitFor();
    });
    const entry = page.getByRole("region", { name: "Entry plan.1" });
    same("the panel lists the file plan.md", await entry.locator(".file-link").allTextContents().catch(() => []), ["plan.md"]);
    await axe(page, "step-panel", size, theme);

    await step("Read its transcript opens the transcript of plan.1", async () => {
      await entry.getByRole("link", { name: "Read its transcript" }).click();
      await page.getByRole("heading", { level: 1, name: "Transcript of plan.1" }).waitFor();
    });
    await step("the transcript shows the step's prompt", () => page.locator(".t-lines").getByText("Save the artifact plan.md").first().waitFor());
    await step("the transcript shows the handoff call", () => page.locator(".t-lines").getByText("handoff").first().waitFor());
    if (size === "phone") await keepsWidth(page, "transcript");
    await axe(page, "transcript", size, theme);

    await step("Back to the run, then plan.md opens the artifact", async () => {
      await page.getByRole("link", { name: "Back to the run" }).click();
      await page.getByRole("region", { name: "Entry plan.1" }).getByRole("link", { name: "plan.md" }).click();
      await page.getByRole("heading", { level: 1, name: "plan.md" }).waitFor();
    });
    same("the artifact's list, as Markdown", await page.locator(".page.artifact ol li").allTextContents().catch(() => []), ["Add the test.", "Make it pass."]);
    await step("the artifact's own heading, a level down", () => page.locator(".page.artifact").getByRole("heading", { level: 3, name: "Steps" }).waitFor());
    if (size === "phone") await keepsWidth(page, "artifact");
    await axe(page, "artifact", size, theme);
    await close();
  }
}

// Approving from the page, at 1440 in light, with the box's exits and a note.
console.log("\nApproving from the page at desktop in light:");
{
  const { page, close } = await open("desktop", "light");
  const box = page.locator("#composer");
  await step("the box says gate.1 waits for your approval", () => box.getByText("waits for your approval").waitFor());
  same("the box's exits", await box.locator("button[data-exit]").allTextContents().catch(() => []), ["ship", "redo"]);
  await page.screenshot({ path: join(evidence, "approve-before.png"), fullPage: true });
  await step("the note goes in, and ship is clicked", async () => {
    await box.getByLabel("Note for gate.1").fill(note);
    await box.locator('button[data-exit="ship"]').click();
  });
  await step("the box's exits go", () => box.locator("button[data-exit]").first().waitFor({ state: "detached" }));
  await step("the page shows the run done, once finish.1 ended", () => page.locator('.run-status[data-status="done"]').waitFor({ state: "attached", timeout: 300_000 }));
  await step("the graph's step finish is reached", () => page.locator('button.node.step[data-step="finish"]').waitFor());
  same("the exit ship is counted once", await page.locator('.elabel[title^="Exit ship from gate to finish."] .cnt').textContent().catch(() => null), "1");
  await page.screenshot({ path: join(evidence, "approve-after.png"), fullPage: true });
  await close();
}

// The run done, at each size in each theme.
for (const size of Object.keys(SIZES)) {
  for (const theme of THEMES) {
    console.log(`\nThe done run at ${size} in ${theme}:`);
    const { page, close } = await open(size, theme);
    await step("the run is done", () => page.locator('.run-status[data-status="done"]').waitFor({ state: "attached" }));
    if (size === "phone") await keepsWidth(page, "done run");
    await axe(page, "done-run", size, theme);
    await close();
  }
}

await browser.close();
writeFileSync(join(evidence, "axe.json"), `${JSON.stringify(axeFound, null, 2)}\n`);
console.log(`\naxe issues of any impact: ${axeFound.length} (axe.json)`);
console.log(`gate-6-page: ${checks - fails} of ${checks} checks passed`);
process.exit(fails === 0 ? 0 : 1);
