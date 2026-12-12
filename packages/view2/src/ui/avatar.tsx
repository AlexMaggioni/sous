import type { ReactNode } from "react";
import type { Avatar, Shape } from "../api/contract.ts";

// E's avSvg: an agent's avatar is its shape in its color, on a 24 by 24 box. The person, done, setup,
// a helper and @everyone have E's own drawings. Each is decorative, so the name beside it says who.

/** The drawings that are not an agent's shape and color. all is @everyone. */
export type AvatarKind = "you" | "done" | "setup" | "helper" | "all";

const SHAPES: Record<Shape, ReactNode> = {
  circle: <circle cx="12" cy="12" r="11" />,
  square: <rect x="1.5" y="1.5" width="21" height="21" rx="6" />,
  hex: <path d="M12 1.9l8.8 5.05v10.1L12 22.1l-8.8-5.05V6.95z" strokeWidth="2.6" strokeLinejoin="round" />,
  blob: (
    <path d="M12 1.4c2.7 0 4.5 1.6 5.3 3.5 2.2 0 4.4 1.3 5 3.9.6 2.6-.6 4.5-2.1 5.6.6 2.2 0 4.6-2.2 6-2.2 1.4-4.6 1-6 0-1.4 1-3.8 1.4-6 0-2.2-1.4-2.8-3.8-2.2-6C1.3 13.3.1 11.4.7 8.8 1.3 6.2 3.5 4.9 5.7 4.9 6.5 3 8.3 1.4 12 1.4z" />
  ),
  drop: <path d="M12 1c3.3 3.5 10 9.1 10 14.1a10 10 0 0 1-20 0C2 10.1 8.7 4.5 12 1z" />,
};

/** E's letter: it shows at size 18 or more, centered at y, which is lower in a drop. */
function Letter({ size, letter, className, y = 12.4 }: { size: number; letter?: string; className?: string; y?: number }) {
  if (size < 18 || !letter) return null;
  return (
    <text x="12" y={y} textAnchor="middle" dominantBaseline="central" className={className ? `av-l ${className}` : "av-l"}>
      {letter}
    </text>
  );
}

/** The inside of E's svg for a kind. */
function kindOf(kind: AvatarKind, size: number, letter?: string): ReactNode {
  switch (kind) {
    case "you":
      return (
        <>
          <circle cx="12" cy="12" r="11" fill="var(--ink)" />
          <g transform="translate(5 5)" fill="none" stroke="var(--on-ink)" strokeWidth="1.5" strokeLinecap="round">
            <circle cx="7" cy="4.9" r="2.2" />
            <path d="M3 11.6c.4-2.1 2-3.4 4-3.4s3.6 1.3 4 3.4" />
          </g>
        </>
      );
    case "done":
      return (
        <>
          <circle cx="12" cy="12" r="10.5" fill="none" stroke="var(--icon-muted)" strokeWidth="1.5" />
          <path d="M7.4 12.3l3.1 3 6.1-6.6" fill="none" stroke="var(--icon-muted)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case "setup":
      return (
        <>
          <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="var(--av-stone)" />
          <g transform="translate(5 5)" fill="none" stroke="var(--av-fg)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8.5 2.5a3 3 0 0 0-3.7 3.9L2.5 8.7v2.8h2.8l2.3-2.3a3 3 0 0 0 3.9-3.7L9.6 7.4 7.6 7.1 7.3 5.1z" />
          </g>
        </>
      );
    case "helper":
      return (
        <>
          <circle cx="12" cy="12" r="10.4" fill="none" stroke="var(--icon-muted)" strokeWidth="1.4" strokeDasharray="2.6 2.2" />
          <Letter size={size} letter={letter} className="mut" />
        </>
      );
    case "all":
      return (
        <>
          <circle cx="12" cy="12" r="11" fill="var(--bg-selected)" />
          <Letter size={size} letter="@" className="ink" y={11.6} />
        </>
      );
  }
}

/**
 * E's avSvg. `spec` is an agent's avatar, or one of E's kinds. `letter`, the first letter of the
 * name, shows at size 18 or more. A shape the page does not know draws a circle.
 */
export function AvatarSvg({ spec, letter, size = 24 }: { spec: Avatar | { kind: AvatarKind }; letter?: string; size?: number }) {
  let inside: ReactNode;
  if ("kind" in spec) inside = kindOf(spec.kind, size, letter);
  else {
    const shape = spec.shape in SHAPES ? spec.shape : "circle";
    const color = `var(--av-${spec.color})`;
    inside = (
      <>
        <g fill={color} stroke={color} strokeWidth="0">
          {SHAPES[shape]}
        </g>
        <Letter size={size} letter={letter} y={shape === "drop" ? 14.4 : 12.4} />
      </>
    );
  }
  return (
    <svg className="av" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {inside}
    </svg>
  );
}
