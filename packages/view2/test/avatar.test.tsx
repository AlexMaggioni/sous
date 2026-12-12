import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import type { Color, Shape } from "../src/api/contract.ts";
import { AvatarSvg, type AvatarKind } from "../src/ui/avatar.tsx";

// E's avSvg from mocks/e-graph-chat/app.js, word for word but for esc, which a letter never needs.
// The page's avatar must draw the same svg: the same elements, attributes and classes.
const SHAPES: Record<Shape, string> = {
  circle: `<circle cx="12" cy="12" r="11"/>`,
  square: `<rect x="1.5" y="1.5" width="21" height="21" rx="6"/>`,
  hex: `<path d="M12 1.9l8.8 5.05v10.1L12 22.1l-8.8-5.05V6.95z" stroke-width="2.6" stroke-linejoin="round"/>`,
  blob: `<path d="M12 1.4c2.7 0 4.5 1.6 5.3 3.5 2.2 0 4.4 1.3 5 3.9.6 2.6-.6 4.5-2.1 5.6.6 2.2 0 4.6-2.2 6-2.2 1.4-4.6 1-6 0-1.4 1-3.8 1.4-6 0-2.2-1.4-2.8-3.8-2.2-6C1.3 13.3.1 11.4.7 8.8 1.3 6.2 3.5 4.9 5.7 4.9 6.5 3 8.3 1.4 12 1.4z"/>`,
  drop: `<path d="M12 1c3.3 3.5 10 9.1 10 14.1a10 10 0 0 1-20 0C2 10.1 8.7 4.5 12 1z"/>`,
};
type Spec = { kind: AvatarKind } | { shape: Shape; color: Color };
function avSvg(spec: Spec, letter: string, size: number): string {
  const s = size || 24;
  const open = `<svg class="av" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true">`;
  const text = (ch: string, cls: string, y?: number) => (s >= 18 && ch ? `<text x="12" y="${y || 12.4}" text-anchor="middle" dominant-baseline="central" class="av-l${cls ? " " + cls : ""}">${ch}</text>` : "");
  if ("kind" in spec && spec.kind === "you") return `${open}<circle cx="12" cy="12" r="11" fill="var(--ink)"/><g transform="translate(5 5)" fill="none" stroke="var(--on-ink)" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="4.9" r="2.2"/><path d="M3 11.6c.4-2.1 2-3.4 4-3.4s3.6 1.3 4 3.4"/></g></svg>`;
  if ("kind" in spec && spec.kind === "done") return `${open}<circle cx="12" cy="12" r="10.5" fill="none" stroke="var(--icon-muted)" stroke-width="1.5"/><path d="M7.4 12.3l3.1 3 6.1-6.6" fill="none" stroke="var(--icon-muted)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  if ("kind" in spec && spec.kind === "setup") return `${open}<rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="var(--av-stone)"/><g transform="translate(5 5)" fill="none" stroke="var(--av-fg)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 2.5a3 3 0 0 0-3.7 3.9L2.5 8.7v2.8h2.8l2.3-2.3a3 3 0 0 0 3.9-3.7L9.6 7.4 7.6 7.1 7.3 5.1z"/></g></svg>`;
  if ("kind" in spec && spec.kind === "helper") return `${open}<circle cx="12" cy="12" r="10.4" fill="none" stroke="var(--icon-muted)" stroke-width="1.4" stroke-dasharray="2.6 2.2"/>${text(letter, "mut")}</svg>`;
  if ("kind" in spec && spec.kind === "all") return `${open}<circle cx="12" cy="12" r="11" fill="var(--bg-selected)"/>${text("@", "ink", 11.6)}</svg>`;
  const shaped = spec as { shape: Shape; color: Color };
  const shape = SHAPES[shaped.shape] ? shaped.shape : "circle";
  return `${open}<g fill="var(--av-${shaped.color})" stroke="var(--av-${shaped.color})" stroke-width="0">${SHAPES[shape]}</g>${text(letter, "", shape === "drop" ? 14.4 : 12.4)}</svg>`;
}

/** E's svg as a DOM node, parsed the way the browser parses E's innerHTML. */
function expected(html: string): Element {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return holder.firstElementChild as Element;
}

/** Fails with both svgs as text when the page's svg is not E's: isEqualNode ignores only attribute order. */
function expectSame(drawn: Element | null, html: string): void {
  const want = expected(html);
  expect(drawn?.isEqualNode(want), `drawn:\n${drawn?.outerHTML}\nE's:\n${want.outerHTML}`).toBe(true);
}

// The avatar of each agent in E's data-extra.js, by the agent's name.
const E_AVATARS: [string, Shape, Color][] = [
  ["implementer", "blob", "sage"],
  ["reviewer", "hex", "lavender"],
  ["verifier", "square", "teal"],
  ["writer", "drop", "rose"],
  ["codex-fixer", "circle", "olive"],
];

test.each(E_AVATARS)("%s's avatar, a %s in %s, draws E's svg with its letter at 24", (name, shape, color) => {
  const letter = name.charAt(0).toUpperCase();
  const { container } = render(<AvatarSvg spec={{ shape, color, picked: { shape: false, color: false } }} letter={letter} size={24} />);
  expectSame(container.firstElementChild, avSvg({ shape, color }, letter, 24));
});

test.each(E_AVATARS)("%s's avatar at 16 draws its %s in %s with no letter", (name, shape, color) => {
  const { container } = render(<AvatarSvg spec={{ shape, color, picked: { shape: true, color: true } }} letter={name.charAt(0).toUpperCase()} size={16} />);
  expectSame(container.firstElementChild, avSvg({ shape, color }, "", 16));
  expect(container.querySelector("text")).toBeNull();
});

test.each(["you", "done", "setup", "helper", "all"] as const)("the %s kind draws E's own svg", (kind) => {
  const { container } = render(<AvatarSvg spec={{ kind }} letter="H" size={36} />);
  expectSame(container.firstElementChild, avSvg({ kind }, "H", 36));
});

test("an avatar with no size is 24 wide, as E's default", () => {
  const { container } = render(<AvatarSvg spec={{ shape: "hex", color: "lavender", picked: { shape: false, color: false } }} letter="R" />);
  expectSame(container.firstElementChild, avSvg({ shape: "hex", color: "lavender" }, "R", 24));
});
