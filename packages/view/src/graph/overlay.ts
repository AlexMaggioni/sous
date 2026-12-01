// A run's graph: its steps laid over the graph of the text it started with. Each node of the text
// takes the run's step of the same label, else of the same kind and run-time name, such as
// "sh: pnpm test" for a sh() with no label, else the next step of its kind in order. A loop shows
// its latest round, a pipeline its items, a nested run its own box, a room a lane per member. When
// a step finds no node, the graph shows the steps as they ran instead, so it is never wrong.
import type { Flow, FlowLoop, FlowNode, FlowPipeline, FlowStep, NestedRun, Question, Room, RoomEnded, Status, Step } from "../api/contract.ts";
import { formatDuration, plural } from "../format.ts";
import { isEnded } from "../status.ts";
import { helpersByCall, itemLabel, kindFits, madePart, namesRoom, namesScope, namesStep, runScopes, turnsOf, type Entry, type RoomEntry, type RunScope, type StepEntry } from "./match.ts";
import { roomBody, roomMembers, seqOf, withMarks, type RunHooks, type Walk } from "./model.ts";
import type { Box, Leaf, Part, Seq } from "./tree.ts";
import { kidsOf } from "./tree.ts";

export interface RunInput {
  flow?: Flow;
  steps: Step[];
  flows?: Record<string, Flow>;
  nested?: NestedRun[];
  questions?: Question[];
  /** The run's rooms, for their members and how far they got. */
  rooms?: Room[];
  /**
   * The questions the person answered on the page with an answer that lets the run go on. Their
   * gate reads done at once, as the answer lands, without waiting for the next step to start.
   */
  answered?: Question[];
  /** The run's status: a node that never ran is queued while the run goes on, skipped once it ended. */
  status?: Status;
  args?: Record<string, unknown>;
  now?: number;
}

export interface RunGraph {
  graph: Seq;
  /** Some steps found no node, so the graph shows the steps as they ran. */
  asRan: boolean;
}

interface Ctx {
  flows: Record<string, Flow>;
  args: Record<string, unknown>;
  questions: Question[];
  answered: Question[];
  now: number;
  ended: boolean;
  rooms: Room[];
  /** The steps behind each leaf, for the time a box took. */
  times: Map<Leaf, Step[]>;
  /**
   * Each talk's box and whether it still talks: between two rounds every turn has ended but the
   * talk has not. A talk that ended reads done, even one that ran no turn.
   */
  talks: Map<Box, "talking" | "ended">;
}

interface Slot {
  node: FlowStep;
  leaf: Leaf;
  entry?: StepEntry;
  /** The steps of the round or the item it sits in. Null: any step of its run. */
  allowed: Set<Entry> | null;
  /** The pipeline item it sits in, such as "zod", which names it before it runs. */
  item?: string;
}

const ran = (s: Status) => s !== "queued" && s !== "skipped";
const firstLine = (s: string) => s.split("\n")[0].trim();

/** The steps a node of a loop, a pipeline or a breakpoint may take: every step inside it, with where it sits. */
function stepNodes(nodes: FlowNode[], out: Array<{ node: FlowStep; pos: number }> = [], pos: number | null = null): Array<{ node: FlowStep; pos: number }> {
  for (const n of nodes) {
    // The branches of a parallel and the stages of a pipeline run at once, so they share a place.
    const at = pos ?? out.length;
    if (n.t === "step") {
      if (n.body) stepNodes(n.body, out, pos);
      out.push({ node: n, pos: pos ?? out.length });
    } else if (n.t === "loop") stepNodes(n.body, out, pos);
    else if (n.t === "if") stepNodes([...n.then, ...(n.else ?? [])], out, pos);
    else if (n.t === "parallel") for (const b of n.branches) stepNodes(b, out, at);
    else if (n.t === "pipeline") for (const s of n.stages) stepNodes(s, out, at);
  }
  return out;
}

const nodeFor = (nodes: Array<{ node: FlowStep; pos: number }>, e: Entry) =>
  nodes.find(({ node }) => {
    if (e.t === "room") return namesRoom(node, e.room.name);
    return e.t === "step" ? node.kind !== "room" && namesStep(node, e.step.label) : node.kind === "workflow" && namesScope(node, e.scope);
  });

/** The name an entry ran under, for the part of it a template made. */
const ranAs = (e: Entry) => (e.t === "step" ? e.step.label : e.t === "room" ? e.room.name : (e.scope.label ?? ""));

/** The steps of one run, root or nested, laid over its graph. */
class ScopeRun implements RunHooks {
  used = new Set<Entry>();
  slots: Slot[] = [];
  allowed: Set<Entry> | null = null;
  item: string | undefined;
  /** For each nested run or room claimed, how many slots came before it, so a question before it reads as passed. */
  scopesAt: number[] = [];
  /** The steps each node took in the rounds before the one the graph shows. */
  earlier = new Map<FlowStep, StepEntry[]>();

  constructor(
    readonly scope: RunScope,
    readonly ctx: Ctx,
  ) {}

  private free(): Entry[] {
    return this.scope.entries.filter((e) => !this.used.has(e) && (!this.allowed || this.allowed.has(e)));
  }

  private within<T>(allowed: Set<Entry>, walk: () => T): T {
    const was = this.allowed;
    this.allowed = allowed;
    try {
      return walk();
    } finally {
      this.allowed = was;
    }
  }

  step(node: FlowStep, leaf: Leaf, w: Walk): Part {
    if (node.kind === "workflow") {
      const free = this.free().filter((e): e is Extract<Entry, { t: "scope" }> => e.t === "scope");
      const hit = free.find((e) => namesScope(node, e.scope)) ?? free[0];
      if (hit) {
        this.used.add(hit);
        this.scopesAt.push(this.slots.length);
        return nestedBox(hit.scope, node, leaf, w, this.ctx);
      }
    }
    if (node.kind === "room") {
      const free = this.free().filter((e): e is RoomEntry => e.t === "room");
      const hit = free.find((e) => namesRoom(node, e.room.name)) ?? free[0];
      if (hit) {
        this.used.add(hit);
        this.scopesAt.push(this.slots.length);
        return roomBox(hit, this.scope.id, node, leaf, this.ctx);
      }
      // A room that has not talked yet shows its members waiting, or one node when the text makes them at run time.
      if (node.members?.length) return roomBox(null, this.scope.id, node, leaf, this.ctx);
      this.slots.push({ node, leaf, allowed: this.allowed });
      return leaf;
    }
    const slot: Slot = { node, leaf, allowed: this.allowed, ...(this.item ? { item: this.item } : {}) };
    const hit = this.free().find((e): e is StepEntry => e.t === "step" && namesStep(node, e.step.label));
    if (hit) {
      this.used.add(hit);
      slot.entry = hit;
    }
    this.slots.push(slot);
    return leaf;
  }

  rounds(node: FlowLoop | FlowStep, limit: number | null, body: () => Seq): { body: Seq; sub?: string } {
    const nodes = stepNodes(node.t === "loop" ? node.body : (node.body ?? []));
    const rounds: Array<{ entries: Set<Entry>; seen: Set<FlowStep>; last: number; hits: Array<[FlowStep, Entry]> }> = [];
    for (const e of this.free()) {
      const hit = nodeFor(nodes, e);
      if (!hit) continue;
      let cur = rounds[rounds.length - 1];
      // A step at or before the last one of this round starts the next round.
      if (!cur || cur.seen.has(hit.node) || hit.pos < cur.last) {
        if (limit !== null && rounds.length >= limit) break;
        cur = { entries: new Set(), seen: new Set(), last: 0, hits: [] };
        rounds.push(cur);
      }
      cur.entries.add(e);
      cur.hits.push([hit.node, e]);
      cur.seen.add(hit.node);
      cur.last = hit.pos;
    }
    // The earlier rounds show only as the round count, and as the earlier calls of each step.
    for (const r of rounds.slice(0, -1))
      for (const [n, e] of r.hits) {
        this.used.add(e);
        if (e.t === "step") this.earlier.set(n, [...(this.earlier.get(n) ?? []), e]);
      }
    const latest = rounds[rounds.length - 1]?.entries ?? new Set<Entry>();
    const seq = this.within(latest, body);
    if (node.t !== "loop" || !rounds.length) return { body: seq };
    return { body: seq, sub: `round ${rounds.length}${limit !== null ? ` of ${limit}` : ""}` };
  }

  items(node: FlowPipeline, lane: (i: number) => Seq): Seq[] | null {
    const nodes = stepNodes(node.stages.flat());
    const items = new Map<string, Set<Entry>>();
    const counts = new Map<FlowStep, number>();
    for (const e of this.free()) {
      const hit = nodeFor(nodes, e);
      if (!hit) continue;
      const k = counts.get(hit.node) ?? 0;
      counts.set(hit.node, k + 1);
      const made = madePart(hit.node, ranAs(e));
      const id = made ?? `#${k}`;
      if (!items.has(id)) items.set(id, new Set());
      items.get(id)?.add(e);
    }
    if (!items.size) return null;
    return [...items].map(([id, entries], i) => {
      this.item = id.startsWith("#") ? undefined : id;
      try {
        return this.within(entries, () => lane(i));
      } finally {
        this.item = undefined;
      }
    });
  }

  /** The nodes no step named take the next step of their kind, between the steps of the nodes around them. */
  byOrder() {
    const at = (s: Slot | undefined) => s?.entry?.at;
    this.slots.forEach((slot, i) => {
      if (slot.entry) return;
      const before = this.slots.slice(0, i).reverse().find((s) => s.entry);
      const after = this.slots.slice(i + 1).find((s) => s.entry);
      // With no node placed by its name, the text doesn't describe this run.
      if (!before && !after) return;
      const lo = at(before) ?? -Infinity;
      const hi = at(after) ?? Infinity;
      const hit = this.scope.entries.find(
        (e): e is StepEntry =>
          e.t === "step" && !this.used.has(e) && (!slot.allowed || slot.allowed.has(e)) && e.at > lo && e.at < hi && kindFits(slot.node, e.step),
      );
      if (hit) {
        this.used.add(hit);
        slot.entry = hit;
      }
    });
  }

  /** Each node's status, time and step, once every step has its place. */
  finish() {
    const miss: Status = this.ctx.ended ? "skipped" : "queued";
    const open = this.ctx.questions.filter((q) => q.scope === this.scope.id);
    const given = this.ctx.answered.filter((q) => q.scope === this.scope.id);
    const taken = new Set<Question>();
    const later = (i: number) => this.slots.slice(i + 1).some((s) => s.entry && ran(s.entry.step.status)) || this.scopesAt.some((n) => n > i);
    this.slots.forEach((slot, i) => {
      const { leaf, node, entry } = slot;
      // In a run the agent moves to the tooltip, and a name made at run time shows as it ran.
      const extra = leaf.sub ? `${node.kind === "workflow" ? "workflow" : "agent"} ${leaf.sub}` : "";
      if (entry && node.dynamic) leaf.label = entry.step.label;
      // A step placed by its order, under another name, says the name it ran under.
      const as = entry && !node.dynamic && !namesStep(node, entry.step.label) ? `ran as ${entry.step.label}` : "";
      if (extra || as) leaf.tip = [leaf.label, extra, as].filter(Boolean).join(", ");
      else if (entry && node.dynamic) delete leaf.tip;
      delete leaf.sub;
      delete leaf.retries;
      if (entry) {
        // The calls of the rounds before, then the turns of the send this round ran.
        const before = (this.earlier.get(node) ?? []).sort((a, b) => a.at - b.at);
        const steps = [...before, entry].flatMap(turnsOf);
        if (steps.length > 1) leaf.calls = steps.map((s) => s.key);
        this.ctx.times.set(leaf, steps);
        leaf.status = entry.step.status;
        leaf.step = entry.step.key;
        const tries = entry.step.tries ?? 1;
        if (tries > 1) leaf.retries = `↻ ${tries - 1}${node.retries ? ` of ${node.retries}` : ""}`;
        const ms = durationOf(turnsOf(entry), this.ctx.now);
        if (ms !== null && ran(leaf.status)) leaf.duration = formatDuration(ms);
        const q = open.find((q) => q.step && (q.step === entry.step.name || q.step === entry.step.key));
        if (q) {
          leaf.status = "needs";
          leaf.ask = q.id;
        }
      } else if (node.kind === "ask" || node.kind === "breakpoint") {
        const q = open.find((q) => !q.step && !taken.has(q) && asks(node, q.prompt)) ?? (later(i) ? undefined : open.find((q) => !q.step && !taken.has(q)));
        if (q) {
          taken.add(q);
          leaf.ask = q.id;
          if (node.dynamic) leaf.label = firstLine(q.prompt).replace(/^Breakpoint: /, "").slice(0, 60);
        }
        // Answered on the page, so done, even before the next step starts.
        const was = q ? undefined : given.find((a) => !a.step && !taken.has(a) && asks(node, a.prompt));
        if (was) taken.add(was);
        leaf.status = q ? "needs" : later(i) || was ? "done" : miss;
      } else {
        leaf.status = miss;
        const named = slot.item ? itemLabel(node, slot.item) : null;
        if (named) leaf.label = named;
      }
      if (leaf.status === "needs") leaf.needs = true;
    });
  }
}

/** Whether a question's prompt is this ask or breakpoint, by its title. */
function asks(node: FlowStep, prompt: string): boolean {
  const line = firstLine(prompt).replace(/^Breakpoint: /, "");
  if (node.dynamic) return namesStep({ ...node, kind: "agent" }, line);
  return line === node.label || line.startsWith(node.label);
}

/** How long the steps took, or have run so far. */
function durationOf(steps: Step[], now: number): number | null {
  let total = 0;
  let any = false;
  for (const s of steps) {
    const start = s.startedAt ? Date.parse(s.startedAt) : NaN;
    const ms = s.durationMs ?? (Number.isFinite(start) ? (s.endedAt ? Date.parse(s.endedAt) : now) - start : NaN);
    if (Number.isFinite(ms)) {
      total += Math.max(0, ms);
      any = true;
    }
  }
  return any ? total : null;
}

/** The parts of one run over the nodes of its text, or null when a step finds no node. */
function overlayScope(nodes: FlowNode[], scope: RunScope, ctx: Ctx, w: Omit<Walk, "hooks">, key: string): Seq | null {
  const run = new ScopeRun(scope, ctx);
  const seq = seqOf(nodes, { ...w, hooks: run }, key);
  run.byOrder();
  if (scope.entries.some((e) => !run.used.has(e))) return null;
  run.finish();
  return seq;
}

/** A nested run: a box with its name, and its steps over its own workflow's graph, or as they ran. */
function nestedBox(scope: RunScope, node: FlowStep | null, leaf: Leaf | null, w: Walk, ctx: Ctx): Box {
  const key = leaf ? leaf.key : `${w.path}/${scope.id}`;
  const name = scope.workflow ?? node?.workflow;
  const flow = name ? ctx.flows[name] : undefined;
  const inner = { flows: ctx.flows, args: {}, path: `${key}>`, inside: name ? [...w.inside, name] : w.inside };
  const deep = !!name && (w.inside.includes(name) || w.inside.length >= 3);
  const body = (flow && !deep ? overlayScope(flow.nodes, scope, ctx, inner, `${key}>`) : null) ?? asRan(scope, ctx, inner);
  const title = scope.label ?? leaf?.label ?? name ?? "workflow";
  const sub = name && name !== title ? name : undefined;
  return {
    t: "box",
    key,
    kind: "workflow",
    title,
    ...(sub ? { sub, foldSub: sub } : {}),
    tip: name ? `Workflow ${name}` : title,
    body,
    foldable: true,
    auto: true,
    ...(node ? { node: node.id } : {}),
  };
}

/** How a talk of a room ended, after its name. */
const ENDED: Record<RoomEnded, string> = { decided: "decided", agreed: "agreed", quiet: "went quiet", limit: "at its round limit", paused: "paused" };

/** How a talk of a room stands: its own part of the room's record, else the record of a room saved before talks were. */
export function talkOf(record: Room | undefined, talk: number | undefined): Pick<Room, "rounds" | "ended" | "decision"> | undefined {
  return (talk === undefined ? undefined : record?.talks?.[talk - 1]) ?? record;
}

/**
 * A talk of a room: a box with one lane per member, in the order the room names them, each lane its
 * member's latest turn of the talk with the earlier ones as its calls. The run's record of the room
 * names the members and says how far the talk got. Without one, the text's members and the turns' labels stand in. Without
 * an entry, the room has not talked yet, and its members wait under the names the text gives them.
 */
function roomBox(entry: RoomEntry | null, scope: string, node: FlowStep | null, leaf: Leaf | null, ctx: Ctx, path = ""): Box {
  const turnsOf = entry?.turns ?? [];
  const name = entry?.room.name ?? leaf?.label ?? "room";
  const key = leaf ? leaf.key : `${path}/${turnsOf[0]?.step.key ?? `${name}#${entry?.room.call}.${entry?.room.talk}`}`;
  const flow = leaf?.flow ? { flow: leaf.flow } : {};
  const record = entry ? ctx.rooms.find((r) => r.scope === scope && r.name === entry.room.name && r.call === entry.room.call) : undefined;
  const text = node ? roomMembers(node) : [];
  const members = entry ? [...new Set([...(record?.members ?? text.filter((m) => m !== "…")), ...turnsOf.map((t) => t.step.label)])] : text;
  const open = ctx.questions.filter((q) => q.scope === scope);
  const talk = talkOf(record, entry?.room.talk);
  // A member that never spoke in a talk that ended was skipped.
  const miss: Status = ctx.ended || talk?.ended ? "skipped" : "queued";
  const lanes = members.map((label, i) => turnsLeaf(`${key}/@${i}`, label, turnsOf.filter((t) => t.step.label === label).map((t) => t.step), { open, miss, ctx }, flow));
  const sub = talk?.ended ? `${ENDED[talk.ended]}, ${plural(talk.rounds, "round")}` : record?.rounds ? `round ${record.rounds}` : undefined;
  // The record keeps each talk's goal. A record saved before it did leaves it to the text, whose goal for a talk follows text order.
  const goal = (entry?.room.talk === undefined ? undefined : record?.talks?.[entry.room.talk - 1]?.goal) ?? node?.prompt ?? record?.goal;
  const box: Box = {
    t: "box",
    key,
    kind: "room",
    title: name,
    ...(sub ? { sub, foldSub: sub } : {}),
    tip: goal ? `Room ${name}: ${firstLine(goal)}` : `Room ${name}`,
    body: roomBody(key, lanes),
    foldable: true,
    auto: true,
    ...(entry ? { room: { scope, ...entry.room } } : {}),
    ...(node ? { node: node.id } : {}),
    ...flow,
  };
  if (entry && talk?.ended) ctx.talks.set(box, "ended");
  else if (entry && !ctx.ended) ctx.talks.set(box, "talking");
  return box;
}

/**
 * One session's turns as one leaf: its latest turn, with the earlier ones as its calls. With no
 * turn yet, it shows `miss`. An open question on its latest turn makes it need the person.
 */
function turnsLeaf(key: string, label: string, turns: Step[], at: { open: Question[]; miss: Status; ctx: Ctx }, more: Partial<Leaf> = {}): Leaf {
  const last = turns[turns.length - 1];
  const q = last && at.open.find((q) => q.step === last.name || q.step === last.key);
  const status: Status = q ? "needs" : (last?.status ?? at.miss);
  const ms = durationOf(turns, at.ctx.now);
  const leaf: Leaf = {
    t: "leaf",
    key,
    label,
    kind: "agent",
    status,
    ...(last ? { step: last.key } : {}),
    ...(turns.length > 1 ? { calls: turns.map((t) => t.key) } : {}),
    ...(ms !== null && ran(status) ? { duration: formatDuration(ms) } : {}),
    ...(status === "needs" ? { needs: true } : {}),
    ...(q ? { ask: q.id } : {}),
    ...more,
  };
  at.ctx.times.set(leaf, turns);
  return leaf;
}

/** The helpers' turns, by the call that started them, and the turns already in the graph. */
interface Helpers {
  byCall: Map<string, Step[]>;
  placed: Set<Step>;
}

/**
 * A session's call that started helpers, as a box that stands for the call, with one lane per
 * helper in the order they started, each its turns as one leaf. A helper that started helpers of
 * its own is such a box in turn. A call that started none stays as it was.
 */
function withHelpers(leaf: Leaf, helpers: Helpers, ctx: Ctx): Leaf | Box {
  const started = (leaf.calls ?? (leaf.step ? [leaf.step] : [])).flatMap((call) => helpers.byCall.get(call) ?? []).filter((s) => !helpers.placed.has(s));
  if (!started.length) return leaf;
  for (const s of started) helpers.placed.add(s);
  const at = { open: ctx.questions.filter((q) => q.scope === started[0]!.scope), miss: (ctx.ended ? "skipped" : "queued") as Status, ctx };
  const labels = [...new Set(started.map((s) => s.label))];
  const lanes = labels.map((label, i) => withHelpers(turnsLeaf(`${leaf.key}/^${i}`, label, started.filter((s) => s.label === label), at), helpers, ctx));
  return {
    t: "box",
    key: leaf.key,
    kind: "session",
    title: leaf.label,
    ...(leaf.retries ? { sub: leaf.retries, foldSub: leaf.retries } : {}),
    ...(leaf.tip ? { tip: leaf.tip } : {}),
    body: roomBody(leaf.key, lanes),
    foldable: true,
    auto: true,
    head: leaf,
    ...(leaf.step ? { step: leaf.step } : {}),
    ...(leaf.node ? { node: leaf.node } : {}),
    ...(leaf.flow ? { flow: leaf.flow } : {}),
  };
}

/** Puts each helper's turns under the call that started them, at any depth of the graph. */
function nestHelpers(part: Part, helpers: Helpers, ctx: Ctx): void {
  if (part.t === "seq") part.items = part.items.map((item) => (item.t === "leaf" ? withHelpers(item, helpers, ctx) : item));
  for (const kid of kidsOf(part)) nestHelpers(kid, helpers, ctx);
}

/**
 * Each helper whose call sits in no leaf of the graph, after the steps, so no turn goes missing. A
 * call of a loop's earlier round is in its leaf's calls, so only steps the engine never writes
 * should get here, such as two helpers that each name the other as the session that started it.
 */
function lostHelpers(seq: Seq, helpers: Helpers, ctx: Ctx): void {
  const lost = [...helpers.byCall.values()].flat().filter((s) => !helpers.placed.has(s));
  for (const s of lost) {
    if (helpers.placed.has(s)) continue;
    const turns = lost.filter((t) => t.label === s.label && t.scope === s.scope && !helpers.placed.has(t));
    for (const t of turns) helpers.placed.add(t);
    const at = { open: ctx.questions.filter((q) => q.scope === s.scope), miss: (ctx.ended ? "skipped" : "queued") as Status, ctx };
    seq.items.push(withHelpers(turnsLeaf(`${seq.key}/^${s.key}`, s.label, turns, at), helpers, ctx));
  }
}

/** A run's own steps in the order they ran, each nested run and each room in its box. */
function asRan(scope: RunScope, ctx: Ctx, w: Omit<Walk, "hooks">): Seq {
  const items: Part[] = scope.entries.map((e) => {
    if (e.t === "scope") return nestedBox(e.scope, null, null, w, ctx);
    if (e.t === "room") return roomBox(e, scope.id, null, null, ctx, w.path);
    const status = e.step.status;
    // A send's turns are one node, keyed by its first turn, so the key holds as later turns come.
    const turns = turnsOf(e);
    const ms = durationOf(turns, ctx.now);
    const tries = e.step.tries ?? 1;
    const leaf: Leaf = {
      t: "leaf",
      key: `${w.path}/${turns[0]!.key}`,
      label: e.step.label,
      kind: e.step.kind === "agent" ? "agent" : "sh",
      status,
      step: e.step.key,
      ...(turns.length > 1 ? { calls: turns.map((s) => s.key) } : {}),
      ...(ms !== null && ran(status) ? { duration: formatDuration(ms) } : {}),
      ...(tries > 1 ? { retries: `↻ ${tries - 1}` } : {}),
      ...(status === "needs" ? { needs: true } : {}),
    };
    ctx.times.set(leaf, turns);
    return leaf;
  });
  return { t: "seq", key: `${w.path}/ran`, items };
}

/** A status for a box from the statuses inside it: what needs the person first, then a failure, then what runs. */
function rollup(list: Status[], ctx: Ctx): Status {
  const miss: Status = ctx.ended ? "skipped" : "queued";
  if (!list.length) return miss;
  for (const s of ["needs", "failed", "running", "paused", "stopped"] as const) if (list.includes(s)) return s;
  if (list.every((s) => !ran(s))) return list.includes("queued") ? "queued" : "skipped";
  if (list.every((s) => s === "done" || s === "skipped")) return "done";
  // A silent call no later call of its step followed never makes the box done.
  if (list.includes("silent")) return ctx.ended ? "stopped" : "running";
  return ctx.ended ? "done" : "running";
}

/** The leaves' statuses for rollup. A silent call counts as done once a later call of its step, by label and run, follows it. */
function boxStatuses(leaves: Leaf[]): Status[] {
  const scope = (l: Leaf) => l.step?.slice(0, l.step.lastIndexOf(":"));
  const followed = (l: Leaf, i: number) => leaves.slice(i + 1).some((k) => k.label === l.label && scope(k) === scope(l));
  return leaves.map((l, i) => (l.status === "silent" && followed(l, i) ? "done" : (l.status ?? "queued")));
}

/** Fills each workflow and pipeline box from what is inside it: its status, its time, and whether it waits on the person. */
function fillBoxes(part: Part, ctx: Ctx): Leaf[] {
  if (part.t === "leaf") return [part];
  const leaves = kidsOf(part).flatMap((k) => fillBoxes(k, ctx));
  if (part.t !== "box" || part.kind === "loop") return leaves;
  const statuses = boxStatuses(leaves);
  // A session box is its call, with what its helpers need or failed on its border.
  if (part.head) {
    const { head } = part;
    part.status = head.status;
    if (head.duration) part.duration = head.duration;
    part.needs = head.needs || statuses.includes("needs") || undefined;
    part.bad = (!part.needs && statuses.includes("failed")) || undefined;
    return [head, ...leaves];
  }
  part.status = part.body ? rollup(statuses, ctx) : ctx.ended ? "skipped" : "queued";
  const talk = ctx.talks.get(part);
  if (part.status === "done" && talk === "talking") part.status = "running";
  else if (!ran(part.status) && talk === "ended") part.status = "done";
  part.needs = statuses.includes("needs") || undefined;
  part.bad = (!part.needs && statuses.includes("failed")) || undefined;
  if (part.kind === "pipeline") part.folded = !part.needs;
  const steps = leaves.flatMap((l) => ctx.times.get(l) ?? []);
  const starts = steps.map((s) => (s.startedAt ? Date.parse(s.startedAt) : NaN)).filter(Number.isFinite);
  if (starts.length && ran(part.status)) {
    const ends = steps.map((s) => {
      const start = s.startedAt ? Date.parse(s.startedAt) : NaN;
      if (s.endedAt) return Date.parse(s.endedAt);
      return s.durationMs !== undefined && Number.isFinite(start) ? start + s.durationMs : ctx.now;
    });
    part.duration = formatDuration(Math.max(...ends) - Math.min(...starts));
  }
  return leaves;
}

/** The graph of a run: over its text when every step finds its node, else as the steps ran. */
export function runGraph(input: RunInput): RunGraph {
  const ctx: Ctx = {
    flows: input.flows ?? {},
    args: input.args ?? {},
    // A question answered on the page is no longer open, even while the server still lists it.
    questions: (input.questions ?? []).filter((q) => !input.answered?.some((a) => a.id === q.id)),
    answered: input.answered ?? [],
    now: input.now ?? Date.now(),
    ended: !!input.status && isEnded(input.status),
    rooms: input.rooms ?? [],
    times: new Map(),
    talks: new Map(),
  };
  const root = runScopes(input.steps, input.nested, ctx.rooms);
  // A run with no step yet takes its id from a question it asks.
  if (!root.id) root.id = ctx.questions[0]?.runId ?? "";
  const w = { flows: ctx.flows, args: ctx.args, path: "", inside: [] };
  const over = input.flow ? overlayScope(input.flow.nodes, root, ctx, w, "graph") : null;
  const seq = over ?? { ...asRan(root, ctx, w), key: "graph" };
  const helpers: Helpers = { byCall: helpersByCall(input.steps), placed: new Set() };
  nestHelpers(seq, helpers, ctx);
  lostHelpers(seq, helpers, ctx);
  fillBoxes(seq, ctx);
  return { graph: withMarks(seq), asRan: !over };
}
