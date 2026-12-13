// The team's layout: a port of E's graph() in mocks/e-graph-chat/app.js, top to bottom. The numbers
// are E's (DESIGN section 11, graph/layout.ts). The run view lays out the steps of each frame with
// it too, with a size for each step that opens in place and a loop for an exit to its own step.

/** A box on the graph, in E's coordinates: the column's left edge is 0, the first member's top is 0. */
export interface LayoutNode {
  /** The member's name, "done", "person", or "helper:" and the helper's id. */
  id: string;
  kind: "member" | "done" | "person" | "helper";
  /** The member's or the helper's name, or "done" or "person". */
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An arrow on the graph. */
export interface LayoutEdge {
  /** from>to. A helper's edge is member>helper:<id>. */
  key: string;
  from: string;
  /** A member, "done", "person", or "helper:" and the helper's id. */
  to: string;
  /**
   * near joins two neighbors in the column, back curves out on the left to an earlier member,
   * ahead on the right to a later one, person runs to "you", and helper to a helper.
   */
  kind: "near" | "back" | "ahead" | "person" | "helper";
  /** The edge to the person of a member in team.asked with no route there. */
  ask: boolean;
  /** The SVG path, E's d. */
  path: string;
  /** Where the label's middle sits, and its width from labels. A helper's edge has none. */
  label?: { x: number; y: number; w: number };
  /** The x of the lane a back or ahead edge takes. */
  lane?: number;
}

export interface TeamLayout {
  /** The members top to bottom, setup first, then done. */
  columns: string[];
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  /** The graph's size in pixels, with E's padding of 28 on each side. */
  width: number;
  height: number;
  /** Where E's coordinate 0, 0 sits inside the graph's box. */
  origin: { x: number; y: number };
}

/** The helpers the graph draws: those of depth 1, beside the member that started them. */
export interface LayoutHelper {
  id: string;
  name: string;
  /** The member that started it. */
  member: string;
  depth: number;
}

/** What the layout reads of a team: its members in order, setup first, its routes, and who asked the person. */
export interface LayoutTeamInput {
  members: string[];
  asked: string[];
  routes: ReadonlyArray<{ from: string; to: string }>;
}

/** The size of a member's box, for a member that is not E's 212 by 70. */
export type LayoutSizes = Readonly<Record<string, { w: number; h: number }>>;

/**
 * E's graph(): the team's members in a column, setup first and done last. A forward and back pair
 * between neighbors sits 14 each side of the middle. A route that skips back takes a lane on the
 * left, one that skips ahead a lane on the right, 30 apart, or further out when the label on the
 * lane needs the room to keep clear of the boxes and the labels nearer in. Helpers of depth 1 and
 * "you" sit in a column on the right, beside their member. A member in team.asked with no route to
 * the person gets an ask edge there. labels gives each route's label width by its key, from>to,
 * since the width sets the lanes; a key it lacks has no label width. sizes gives a member a box of
 * its own size, centered on the column, and the lanes keep clear of it. A route from a member to
 * itself loops out on the right.
 */
export function layoutTeam(team: LayoutTeamInput, labels: Readonly<Record<string, number>>, helpers: readonly LayoutHelper[], sizes: LayoutSizes = {}): TeamLayout {
  const order = team.members.includes(SETUP) ? [SETUP, ...team.members.filter((n) => n !== SETUP)] : [...team.members];
  const columns = [...order, DONE];
  const idx = (n: string) => columns.indexOf(n);
  const width = (key: string) => labels[key] ?? 0;

  interface Edge {
    from: string;
    to: string;
    key: string;
    ask: boolean;
    lw: number;
    kind?: LayoutEdge["kind"];
    d?: string;
    lx?: number;
    ly?: number;
    lane?: number;
  }
  const edges: Edge[] = team.routes.map((r) => ({ from: r.from, to: r.to, key: routeKey(r.from, r.to), ask: false, lw: width(routeKey(r.from, r.to)) }));
  for (const name of team.asked) {
    const key = routeKey(name, PERSON);
    if (!edges.some((e) => e.key === key)) edges.push({ from: name, to: PERSON, key, ask: true, lw: width(key) });
  }

  interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
    cy: number;
    kind: LayoutNode["kind"];
    name: string;
  }
  const nodes = new Map<string, Box>();
  let y = 0;
  columns.forEach((n, i) => {
    const w = sizes[n]?.w ?? (n === SETUP ? 180 : n === DONE ? 88 : NW);
    const h = sizes[n]?.h ?? (n === SETUP ? 52 : n === DONE ? 34 : 70);
    nodes.set(n, { x: (NW - w) / 2, y, w, h, cy: y + h / 2, kind: n === DONE ? "done" : "member", name: n });
    y += h + (i < columns.length - 1 ? GAP : 0);
  });
  let bottom = y;
  const cx = NW / 2;
  let minX = Math.min(0, ...[...nodes.values()].map((n) => n.x));
  let maxX = Math.max(NW, ...[...nodes.values()].map((n) => n.x + n.w));
  let gapMaxX = maxX;
  const drawn: Edge[] = [];
  const lefts: Edge[] = [];
  const rights: Edge[] = [];
  const toPerson: Edge[] = [];
  const pairOf = (e: Edge) => edges.some((o) => o.from === e.to && o.to === e.from);
  for (const e of edges) {
    if (e.to === PERSON) {
      toPerson.push(e);
      continue;
    }
    const a = nodes.get(e.from);
    const b = nodes.get(e.to);
    if (!a || !b) continue;
    const ia = idx(e.from);
    const ib = idx(e.to);
    if (Math.abs(ia - ib) === 1) {
      const fwd = ib > ia;
      const pair = pairOf(e);
      const x = cx + (pair ? (fwd ? -14 : 14) : 0);
      const y1 = fwd ? a.y + a.h : a.y;
      const y2 = fwd ? b.y - 2 : b.y + b.h + 2;
      e.kind = "near";
      e.d = `M${x} ${y1} L${x} ${y2}`;
      e.ly = (y1 + y2) / 2;
      if (pair && fwd) {
        e.lx = x - 10 - e.lw / 2;
        minX = Math.min(minX, x - 10 - e.lw);
      } else {
        e.lx = x + 10 + e.lw / 2;
        gapMaxX = Math.max(gapMaxX, x + 10 + e.lw);
      }
      drawn.push(e);
    } else (ib < ia ? lefts : rights).push(e);
  }
  // A route that skips back a member curves out on the left; one that skips ahead, on the right.
  // Its label sits on its lane, so the lane goes out far enough that the label keeps ROOM clear
  // of the column, of the near labels and of the lanes and labels before it.
  let edge = Math.min(0, minX);
  let lane = edge - 26;
  for (const e of lefts) {
    const a = nodes.get(e.from)!;
    const b = nodes.get(e.to)!;
    lane = Math.min(lane, edge - ROOM - e.lw / 2);
    const c = (lane - 0.125 * (a.x + b.x)) / 0.75;
    e.kind = "back";
    e.d = `M${a.x} ${a.cy} C${c} ${a.cy} ${c} ${b.cy} ${b.x - 2} ${b.cy}`;
    e.lx = lane;
    e.ly = (a.cy + b.cy) / 2;
    e.lane = lane;
    edge = lane - e.lw / 2;
    minX = Math.min(minX, lane - (e.lw ? e.lw / 2 + 4 : 0) - 6);
    drawn.push(e);
    lane -= 30;
  }
  let redge = gapMaxX;
  let rlane = redge + 26;
  let laneMaxX = maxX;
  for (const e of rights) {
    const a = nodes.get(e.from)!;
    const b = nodes.get(e.to)!;
    const xa = a.x + a.w;
    const xb = b.x + b.w;
    rlane = Math.max(rlane, redge + ROOM + e.lw / 2);
    const c = (rlane - 0.125 * (xa + xb)) / 0.75;
    // A loop leaves the box a little above its middle and comes back a little below.
    const ya = e.from === e.to ? a.cy - 12 : a.cy;
    const yb = e.from === e.to ? b.cy + 12 : b.cy;
    e.kind = "ahead";
    e.d = `M${xa} ${ya} C${c} ${ya} ${c} ${yb} ${xb + 2} ${yb}`;
    e.lx = rlane;
    e.ly = (a.cy + b.cy) / 2;
    e.lane = rlane;
    redge = rlane + e.lw / 2;
    laneMaxX = Math.max(laneMaxX, rlane + (e.lw ? e.lw / 2 : 0) + 6);
    drawn.push(e);
    rlane += 30;
  }
  // Helpers and you sit in a column on the right, beside the member they belong to.
  const shown = helpers.filter((h) => h.depth === 1);
  const personLw = toPerson.reduce((w, e) => Math.max(w, e.lw), 0);
  const colX = Math.max(NW + 64, laneMaxX + 32, NW + personLw + 44);
  const side = new Map<string, Array<LayoutHelper | null>>();
  const besides = (member: string) => side.get(member) ?? side.set(member, []).get(member)!;
  for (const h of shown) besides(h.member).push(h);
  if (toPerson.length) besides(toPerson[0]!.from).push(null);
  for (const [member, list] of side) {
    const base = nodes.get(member);
    if (!base) continue;
    let yy = base.cy - (list.length * IH + (list.length - 1) * SP) / 2;
    for (const h of list) {
      const w = h ? 148 : 92;
      nodes.set(h ? helperId(h) : PERSON, { x: colX, y: yy, w, h: IH, cy: yy + IH / 2, kind: h ? "helper" : "person", name: h ? h.name : PERSON });
      maxX = Math.max(maxX, colX + w);
      yy += IH + SP;
      bottom = Math.max(bottom, yy);
    }
  }
  for (const e of toPerson) {
    const a = nodes.get(e.from);
    const b = nodes.get(PERSON);
    if (!a || !b) continue;
    e.kind = "person";
    e.d = curve(a.x + a.w, a.cy, b.x - 2, b.cy);
    e.lx = (a.x + a.w + b.x) / 2;
    e.ly = Math.min(a.cy, b.cy) - 15;
    drawn.push(e);
  }
  maxX = Math.max(maxX, gapMaxX, laneMaxX);

  const out: LayoutEdge[] = drawn.map((e) => ({
    key: e.key,
    from: e.from,
    to: e.to,
    kind: e.kind!,
    ask: e.ask,
    path: e.d!,
    label: { x: e.lx!, y: e.ly!, w: e.lw },
    ...(e.lane === undefined ? {} : { lane: e.lane }),
  }));
  for (const h of shown) {
    const a = nodes.get(h.member);
    const b = nodes.get(helperId(h));
    if (a && b) out.push({ key: routeKey(h.member, helperId(h)), from: h.member, to: helperId(h), kind: "helper", ask: false, path: curve(a.x + a.w, a.cy, b.x, b.cy) });
  }
  return {
    columns,
    nodes: [...nodes].map(([id, { x, y, w, h, kind, name }]) => ({ id, kind, name, x, y, w, h })),
    edges: out,
    width: Math.ceil(maxX - minX + PAD * 2),
    height: Math.ceil(bottom + PAD * 2),
    origin: { x: PAD - minX, y: PAD },
  };
}

const SETUP = "setup";
const DONE = "done";
const PERSON = "person";
/** A member's width, and the gap between two members of the column. */
const NW = 212;
const GAP = 60;
/** The height of a helper or "you", and the space between two of them. */
const IH = 36;
const SP = 12;
const PAD = 28;
/** The space between a lane's label and the boxes, labels and lanes nearer the column. */
const ROOM = 8;

const routeKey = (a: string, b: string) => `${a}>${b}`;
const helperId = (h: LayoutHelper) => `helper:${h.id}`;
const curve = (x1: number, y1: number, x2: number, y2: number) =>
  Math.abs(y1 - y2) < 1 ? `M${x1} ${y1} L${x2} ${y2}` : `M${x1} ${y1} C${x1 + 32} ${y1} ${x2 - 32} ${y2} ${x2} ${y2}`;
