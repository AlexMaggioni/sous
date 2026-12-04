// The team as a picture, in inline SVG: one box per member in the order of the workflow file, then
// the person and done when a route names them, and one arrow per route. An arrow to the next box
// goes straight down. One that skips boxes bends out on the right, and one that goes back bends out
// on the left. A route with a command, or one that needs the person's approval, has a dot in its
// middle. Any member may ask the person, so a member that waits for the person has an arrow to the
// person's box even when its routes do not name the person. The boxes the page names in `lit`
// hold the work, and the page colors them.

import { escapeHtml } from "./markdown.js";
import { DONE, PERSON, type Team } from "./workflow.js";

const BOX_HEIGHT = 32;
const GAP = 30;
/** About the width of one character of the labels, in pixels. */
const CHAR = 7.6;
const PAD = 16;
const TOP = 6;

interface Edge {
  from: string;
  to: string;
  run?: string;
  approval?: boolean;
  /** An arrow the routes do not have: the member asked the person. */
  asked?: boolean;
}

/** One arrow: its path, and the middle of it, where a dot marks a command or an approval. */
function arrow(from: number, to: number, left: number, width: number, top: (at: number) => number): { d: string; mid: [number, number] } {
  const middle = left + width / 2;
  if (to === from + 1) {
    const [y1, y2] = [top(from) + BOX_HEIGHT, top(to) - 2];
    return { d: `M${middle},${y1} L${middle},${y2}`, mid: [middle, (y1 + y2) / 2] };
  }
  // The further the arrow goes, the further it bends out, so arrows over the same boxes part.
  const back = to < from;
  const side = back ? left : left + width;
  const bend = (back ? -1 : 1) * (22 + 14 * (Math.abs(to - from) - 1));
  const [y1, y2] = [top(from) + BOX_HEIGHT / 2 + (back ? -5 : 5), top(to) + BOX_HEIGHT / 2 + (back ? 5 : -5)];
  const end = side + (back ? -2 : 2);
  return { d: `M${side},${y1} C${side + bend},${y1} ${side + bend},${y2} ${end},${y2}`, mid: [side + 0.75 * bend, (y1 + y2) / 2] };
}

/**
 * The SVG of the team. lit: the boxes that hold the work. asking: the members that wait for the
 * person. href gives the link of a member's box.
 */
export function teamGraph(team: Team, options: { lit: Set<string>; asking: string[]; href: (member: string) => string }): string {
  const members = Object.keys(team.members);
  const edges: Edge[] = members.flatMap((from) =>
    Object.entries(team.members[from]!.to).map(([to, route]) => ({ from, to, ...(route.run ? { run: route.run } : {}), ...(route.approval ? { approval: true } : {}) })),
  );
  for (const from of options.asking) if (!edges.some((edge) => edge.from === from && edge.to === PERSON)) edges.push({ from, to: PERSON, asked: true });
  const names = [...members];
  if (edges.some((edge) => edge.to === PERSON)) names.push(PERSON);
  if (edges.some((edge) => edge.to === DONE)) names.push(DONE);
  const index = new Map(names.map((name, at) => [name, at]));
  const drawn = edges.filter((edge) => index.has(edge.to) && edge.to !== edge.from);

  const width = Math.max(110, Math.ceil(Math.max(...names.map((name) => name.length)) * CHAR) + 2 * PAD);
  const span = (back: boolean) => Math.max(0, ...drawn.filter((edge) => index.get(edge.to)! < index.get(edge.from)! === back).map((edge) => Math.abs(index.get(edge.to)! - index.get(edge.from)!)));
  const room = (far: number) => (far > 1 ? 22 + 14 * (far - 2) + 8 : 10);
  const left = room(span(true));
  const top = (at: number) => TOP + at * (BOX_HEIGHT + GAP);
  const total = { width: left + width + room(span(false)), height: top(names.length - 1) + BOX_HEIGHT + TOP };

  const parts: string[] = [];
  parts.push('<defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path class="tip" d="M0,0.5 L8,4 L0,7.5 z"/></marker></defs>');
  for (const edge of drawn) {
    const { d, mid } = arrow(index.get(edge.from)!, index.get(edge.to)!, left, width, top);
    const how = edge.run ? `, once \`${edge.run}\` passes` : edge.approval ? ", for your approval" : "";
    const title = `<title>${escapeHtml(edge.asked ? `${edge.from} asks you` : `${edge.from} to ${edge.to}${how}`)}</title>`;
    parts.push(`<path class="${edge.asked ? "route asked" : "route"}" data-from="${escapeHtml(edge.from)}" data-to="${escapeHtml(edge.to)}" d="${d}" marker-end="url(#arrow)">${title}</path>`);
    if (edge.run || edge.approval) parts.push(`<circle class="${edge.run ? "gate" : "gate approval"}" cx="${mid[0]}" cy="${mid[1]}" r="3.5">${title}</circle>`);
  }
  for (const [at, name] of names.entries()) {
    const kind = name === PERSON || name === DONE ? ` ${name}` : "";
    const lit = options.lit.has(name) ? " lit" : "";
    const box = `<g class="node${kind}${lit}" id="node-${escapeHtml(name)}"><rect x="${left}" y="${top(at)}" width="${width}" height="${BOX_HEIGHT}" rx="7"/><text x="${left + width / 2}" y="${top(at) + BOX_HEIGHT / 2}" text-anchor="middle" dominant-baseline="central">${escapeHtml(name)}</text></g>`;
    parts.push(kind ? box : `<a href="${escapeHtml(options.href(name))}">${box}</a>`);
  }
  return `<svg id="graph" class="graph" viewBox="0 0 ${total.width} ${total.height}" width="${total.width}" height="${total.height}" role="img" aria-label="The team">${parts.join("")}</svg>`;
}
