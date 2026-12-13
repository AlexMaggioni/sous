/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import "../src/styles/tokens.css";
import "../src/styles/style.css";

// The page's motion, as src/styles/style.css writes it on the curves and durations of
// src/styles/tokens.css. Both load as main.tsx loads them, but vitest gives a CSS import no text,
// even with ?raw, so the tests read the files from disk, as tokens.test.ts does.
//
// The rules: no ease-in curve and no scale(0). No transition or animation runs over 300 ms, but a
// loop that runs forever, such as the spinner, is no transition. A transition moves only transform,
// opacity, height, a color or grid-template-columns, or flips visibility, which does not move but
// keeps a part that hides visible until its slide ends. As the sidebar slides, the pages' tops make
// room for the Show button with it: .page's and .run-top's padding-left and .canvas-hint's left move
// there alone, and not at all with reduced motion. A transform that moves, a translate or a scale
// in a state that starts, ends or presses, has an override under prefers-reduced-motion: reduce,
// in the same at-rules, that sets a transform that does not move.
const styles = join(import.meta.dirname, "..", "src", "styles");
const styleCss = readFileSync(join(styles, "style.css"), "utf8");
const tokensCss = readFileSync(join(styles, "tokens.css"), "utf8");

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** A style rule: its selector, the at-rules it sits in from the outside in, and its declarations in order. */
interface Rule {
  selector: string;
  at: string[];
  decls: Array<[string, string]>;
}

/** Each style rule of `css`, a keyframe's step included. Declarations outside a rule are left out. */
function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [];
  const frames: Array<{ prelude: string; decls: Array<[string, string]> }> = [];
  let text = "";
  const declare = () => {
    const top = frames.at(-1);
    const colon = text.indexOf(":");
    if (top && !top.prelude.startsWith("@") && colon > 0) top.decls.push([text.slice(0, colon).trim().toLowerCase(), text.slice(colon + 1).trim()]);
    text = "";
  };
  for (const char of withoutComments(css)) {
    if (char === "{") {
      frames.push({ prelude: text.trim().replace(/\s+/g, " "), decls: [] });
      text = "";
    } else if (char === ";") declare();
    else if (char === "}") {
      if (text.trim()) declare();
      text = "";
      const frame = frames.pop();
      if (frame && !frame.prelude.startsWith("@")) rules.push({ selector: frame.prelude, at: frames.map((each) => each.prelude), decls: frame.decls });
    } else text += char;
  }
  return rules;
}

const rules = rulesOf(styleCss);

/** The custom properties tokens.css sets, by name, each with its last value. */
const tokens = new Map(rulesOf(tokensCss).flatMap((rule) => rule.decls.filter(([name]) => name.startsWith("--"))));

/** `value` with each var(--x) of tokens.css put in its place. */
const resolved = (value: string): string => value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (whole, name: string) => (tokens.has(name) ? resolved(tokens.get(name) as string) : whole));

/** The parts of a list of values, split at the commas outside brackets. */
function splitTop(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(part.trim());
      part = "";
    } else part += char;
  }
  if (part.trim()) parts.push(part.trim());
  return parts;
}

/** Each duration of a value, such as 0.2s or 150ms, in milliseconds. */
const durations = (value: string) => [...value.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)].map((m) => Number(m[1]) * (m[2] === "s" ? 1000 : 1));

/** Where a rule sits, for a message. */
const where = (rule: Rule) => [...rule.at, rule.selector].join(" > ");

/** Each declaration of a property `names` matches, with its rule. */
const declsOf = (names: RegExp) => rules.flatMap((rule) => rule.decls.filter(([name]) => names.test(name)).map(([name, value]) => ({ rule, name, value })));

const REDUCED = /prefers-reduced-motion:\s*reduce/;
const STATE = /\[data-starting-style\]|\[data-ending-style\]|:active\b/;
const MOVES = /\b(translate[XYZ3d]*|scale[XYZ3d]*)\s*\(/;

test("the motion tokens hold the three curves, and style.css times each transition with a token", () => {
  expect(tokens.get("--ease-out")).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
  expect(tokens.get("--ease-in-out")).toBe("cubic-bezier(0.77, 0, 0.175, 1)");
  expect(tokens.get("--ease-drawer")).toBe("cubic-bezier(0.32, 0.72, 0, 1)");
  const transitions = declsOf(/^transition(-duration|-timing-function)?$/);
  expect(transitions.length).toBeGreaterThan(0);
  const raw = transitions.filter(({ value }) => {
    const own = value.replace(/var\([^)]*\)/g, "");
    return own !== "none" && (durations(own).length > 0 || /(?<![-\w])(ease|ease-out|ease-in-out|linear|cubic-bezier|steps)(?![-\w])/.test(own));
  });
  expect(raw.map(({ rule, value }) => `${where(rule)}: ${value}`)).toEqual([]);
});

test("no curve is a bare ease-in, and nothing scales from 0", () => {
  for (const css of [styleCss, tokensCss]) {
    const code = withoutComments(css);
    expect(code.match(/(?<![-\w])ease-in(?![-\w])/g) ?? []).toEqual([]);
    expect(code.match(/scale[XYZ3d]*\(\s*0*\.?0*\s*[,)]/g) ?? []).toEqual([]);
  }
});

test("no transition or animation runs over 300 ms, but a loop that runs forever", () => {
  const timed = declsOf(/^(transition|animation)(-duration)?$/);
  expect(timed.length).toBeGreaterThan(0);
  const long = timed.flatMap(({ rule, name, value }) =>
    splitTop(resolved(value))
      .filter((part) => !(name.startsWith("animation") && /\binfinite\b/.test(part)))
      .filter((part) => durations(part).some((ms, at) => at === 0 && ms > 300))
      .map((part) => `${where(rule)}: ${name} ${part}`),
  );
  expect(long).toEqual([]);
});

/** The rules beside the sidebar that may move a property of layout, each with that property alone. */
const BESIDE_SIDE = new Map([
  [".app[data-side] :is(.page, .run-top)", "padding-left"],
  [".app[data-side] .canvas-hint", "left"],
]);

test("a transition moves only transform, opacity, height, a color or grid-template-columns, or flips visibility, but beside the sidebar", () => {
  const allowed = new Set(["transform", "opacity", "height", "color", "background-color", "border-color", "outline-color", "stroke", "fill", "grid-template-columns", "visibility"]);
  const moved = declsOf(/^transition(-property)?$/).flatMap(({ rule, name, value }) =>
    value === "none" ? [] : splitTop(value).map((part) => ({ rule, property: name === "transition" ? (part.split(/\s+/)[0] as string) : part })),
  );
  expect(moved.length).toBeGreaterThan(0);
  const beside = ({ rule, property }: { rule: Rule; property: string }) => rule.at.length === 0 && BESIDE_SIDE.get(rule.selector) === property;
  expect(moved.filter((each) => !allowed.has(each.property) && !beside(each)).map(({ rule, property }) => `${where(rule)}: ${property}`)).toEqual([]);
});

test("with reduced motion the pages' tops make room for the Show button at once", () => {
  const stopped = (selector: string) =>
    rules.some(
      (rule) =>
        rule.at.length === 1 &&
        REDUCED.test(rule.at[0] as string) &&
        splitTop(rule.selector).includes(selector) &&
        rule.decls.some(([name, value]) => name === "transition" && value === "none"),
    );
  expect([...BESIDE_SIDE.keys()].filter((selector) => !stopped(selector))).toEqual([]);
});

test("a transform that moves in a starting, ending or pressed state has a reduced-motion override", () => {
  const plain = (at: string[]) => at.filter((each) => !REDUCED.test(each));
  const moving = rules.filter(
    (rule) => !rule.at.some((each) => REDUCED.test(each) || each.startsWith("@keyframes")) && (STATE.test(rule.selector) || rule.at.includes("@starting-style")) && rule.decls.some(([name, value]) => name === "transform" && MOVES.test(value)),
  );
  expect(moving.length).toBeGreaterThan(0);
  const overridden = (rule: Rule) =>
    rules.some(
      (other) =>
        other.at.some((each) => REDUCED.test(each)) &&
        plain(other.at).join("\n") === rule.at.join("\n") &&
        other.selector.split(",").map((s) => s.trim()).some((s) => rule.selector.split(",").map((t) => t.trim()).includes(s)) &&
        other.decls.some(([name, value]) => name === "transform" && !MOVES.test(value)),
    );
  expect(moving.filter((rule) => !overridden(rule)).map(where)).toEqual([]);
});
