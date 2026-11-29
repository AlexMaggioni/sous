// Rooms. room() reads its options, makes the room and starts nothing. <room>.talk() runs rounds of
// turns until the room ends, or until it has run the rounds it was given and pauses. A later talk
// goes on from the transcript as it stands: its rounds go on from the room's count, maxRounds
// counts the rounds of every talk, and a new goal wakes every member. A send with `in` gives a
// member text of its own between talks: the prompt goes as written, the room's text goes in its
// note, it may take a schema of its own, and the messages it says join the transcript at the last
// round run.
//
// Each room turn is one send() on a member's handle, with until "turn", so each member goes on in
// its own session and every turn is an ordinary agent step: the journal, a resume, retries, --set,
// sous tell and sous join hold for it. The room's text goes in the turn's note, apart from its
// prompt. A member speaks with mcp__sous__say, to a member or to all, and ends its turn with
// mcp__sous__report, done or working. A say to the room's members goes to the transcript only,
// never to the run's message store (steps/say.ts). Only the decider's report carries a result,
// `{ decision, next }`, which must fit the decider's schema, and the note gives that schema, as
// for any step with one. room/order.ts names who speaks and when the room ends, and room/prompt.ts
// writes each turn's note, prompt and the decider's schema.
//
// The room hears what a turn said from the say calls its rows record (room/turn-mark.ts), so a
// resume rebuilds the transcript from the replayed rows and calls no program or stand-in. The
// messages of a round join the transcript in member order, never in the order the turns finished,
// so a resumed room sends the same notes and replays its turns. A turn runs inside the script's
// parallel(), so a failure that ends the run ends it here too, and any other failure, or a turn
// that ends with no done or working report, counts as a member that said nothing and is done.
//
// A member whose turn waits for the person, because its agent asked or the person stepped in,
// gives way: in "together" and "in order" the other members go on, and its answer joins the
// transcript at the first round boundary after its turn ends. In "moderated" one member speaks at
// a time, so the room waits for it. A talk ends once every such turn has ended. The turn's row
// records how many boundaries the room had passed when it ended, and the room takes the answer
// by that count, live and in a replay alike, so a resumed room keeps the order of the run
// (room/turn-mark.ts).
//
// The room's text is sous's words (RoomDeps.words), so it stays out of each turn's hash: the
// rules, the opening prompt and the prompt of a later turn. What the script wrote for the room
// counts there instead: the room's goal, the last goal a talk gave, each member's role and the
// opening text. A resume after the script changed one of them runs the room's turns again.

import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import type { RecordedCall } from "../protocol/calls.js";
import type { RoomTag } from "../run-events.js";
import type { InRoom, RoomDoor, RoomEntry, RoomGate, RoomTurn } from "../turns/session.js";
import type { Ended, MemberState, RoomMessage, Turns } from "./order.js";
import { atTable, ending, lastTurn, together } from "./order.js";
import { readRoomOptions, readTalkOptions, TALK_SAYS, type Describe, type RoomMember, type RoomSetup, type TalkOptions } from "./options.js";
import { decideNow, deciderSchema, firstNote, laterNote, NEW_MESSAGES, newGoal, OPENS, type Hears, type RoomWords } from "./prompt.js";
import type { TurnMark } from "./turn-mark.js";

/** Today's words for a room's prompts and notes. */
const ROOM_WORDS: RoomWords = { opens: OPENS, newMessages: NEW_MESSAGES, firstNote, laterNote, newGoal, decideNow };

export interface RoomDeps {
  /** Runs turns as the script's parallel() does. */
  parallel: (thunks: Array<() => Promise<unknown>>) => Promise<unknown[]>;
  /** The run's log. Each message gets a line. */
  log: (message: string) => void;
  /** The label and model of a handle of this workflow. */
  describe: Describe;
  /** Calls `fn` each time a turn of the session `label` waits for the person. Gives the call that stops it. */
  watch: (label: string, fn: () => void) => () => void;
  /** Runs `fn` as the room turn `turn`: its step records the room's tag and its note, and hashes what the script wrote. */
  inRoom: <T>(turn: RoomTurn, fn: () => T) => T;
  /** Gets the room as it stands: at room(), at each talk's start, after each answer and at each talk's end. */
  note?: (room: RoomNote) => void;
  /** Wraps a function the script calls, as the script's globals are wrapped. */
  track?: <F extends (...args: never[]) => unknown>(fn: F) => F;
  /** Other words for the room's prompts and notes, over today's. */
  words?: Partial<RoomWords>;
}

/** A room as it stands, for the run's page. */
export interface RoomNote {
  name: string;
  /** Which room() call of its run it is, from 1. Its turns carry the same number. */
  call: number;
  /** The goal the last talk gave, else room()'s. */
  goal: string;
  /** The members' labels, in order. */
  members: string[];
  turns: Turns;
  hears: Hears;
  decider?: string;
  /** The rounds of every talk so far. */
  rounds: number;
  /** Every message so far, the opening first with round 0. */
  transcript: RoomMessage[];
  /** How the last talk ended, once it has. */
  ended?: Ended;
  /** The decision of the last talk, once the decider gave one. */
  decision?: unknown;
  /** Each talk so far, in order. A turn's room tag names its talk by its place here, from 1. */
  talks: TalkNote[];
}

/** One talk of a room, for the run's page. */
export interface TalkNote {
  /** The rounds it ran. */
  rounds: number;
  /** How it ended, once it has. */
  ended?: Ended;
  /** Its decision, once the decider gave one. */
  decision?: unknown;
  /** The goal it ran with: the room's, or the last goal a talk gave. */
  goal: string;
}

/** What talk() returns. The rounds, transcript and members are the room's, over every talk. */
export interface RoomResult {
  ended: Ended;
  /** This talk's decision, or null. */
  decision: unknown;
  rounds: number;
  /** Every message, the opening first with round 0. */
  transcript: RoomMessage[];
  members: Record<string, { turns: number; done: boolean }>;
}

/** What room() returns. */
export interface RoomHandle {
  talk(options?: unknown): Promise<RoomResult>;
}

interface Member extends MemberState, RoomMember {
  turns: number;
  /** It had a room turn. A send with `in` is no room turn. */
  spoke?: boolean;
  /** The goal its last note held, so a talk's new goal reaches its next note once. */
  goal?: string;
}

/** A turn that waits for the person. Its answer joins the transcript once it ends. */
interface Waiting {
  sent: Promise<unknown>;
  settled: boolean;
  ended: Promise<void>;
  way: Way;
}

/** How a turn that may give way stands: it gave way, the boundaries the room had passed when it ended, and what to call when a replay says it gave way. */
interface Way {
  gave: boolean;
  at?: number;
  onWay?: () => void;
}

/** What a turn that may give way gave: its answer, or its turn that waits for the person. */
type Outcome = { answer: unknown } | { waits: Waiting };

/** What a room turn gave: the send's value, and the say calls of its rows, in the order it made them. */
interface Heard {
  end: unknown;
  said: RecordedCall[];
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function fail(message: string): never {
  throw new WorkflowError(message, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, { recoverable: false });
}

/** A message's first line, as the log shows it. */
function firstLine(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 120 ? `${line.slice(0, 120)}...` : line;
}

/**
 * Makes room(), which reads its options and gives a room with talk(), and the gate a send reads:
 * a send with `in` enters a room, and any other send to a member waits for no talk.
 */
export function createRoom(deps: RoomDeps): { room: (given: unknown) => RoomHandle; gate: RoomGate } {
  const track = deps.track ?? (<F>(fn: F) => fn);
  const made = new WeakMap<object, Room>();
  const rooms: Room[] = [];
  const room = (given: unknown): RoomHandle => {
    const one = new Room(readRoomOptions(given, deps.describe), rooms.length + 1, deps);
    rooms.push(one);
    const handle = Object.freeze({ talk: track((options?: unknown) => one.talk(options)) });
    made.set(handle, one);
    return handle;
  };
  const gate: RoomGate = {
    enter: (value, label, where) => {
      const one = isObject(value) ? made.get(value) : undefined;
      if (!one) fail(`${where}: ${TALK_SAYS.room}`);
      return one.enter(label, where);
    },
    outside: (label, where) => {
      const talking = rooms.find((one) => one.talking && one.has(label));
      if (talking) fail(`${where}: a send() outside the room "${talking.name}" is refused while the room talks. Send it once talk() returns.`);
    },
  };
  return { room, gate };
}

class Room {
  readonly name: string;
  /** A talk runs. */
  talking = false;
  private readonly room: RoomSetup;
  private readonly tag: RoomTag;
  private readonly transcript: RoomMessage[];
  private readonly members: Member[];
  private readonly byLabel: Map<string, Member>;
  private readonly waiting = new Map<string, Waiting>();
  private rounds = 0;
  private talks = 0;
  /** The round boundaries passed: each collect() is one. */
  private boundaries = 0;
  /** Sends with `in` that run. */
  private sending = 0;
  /** How the last talk ended. */
  private ended: Ended | undefined;
  /** Each talk so far, for the page. */
  private readonly talkNotes: TalkNote[] = [];
  // The talk that runs: the room's rounds at its start, the rounds it was given, and its decision.
  private start = 0;
  private limit: number | undefined;
  private decided = false;
  private decision: unknown = null;
  /** The member the decider named to speak next, in "moderated". */
  private next: string | null = null;
  /** sous's words for the room's prompts and notes. */
  private readonly words: RoomWords;
  /** What the script wrote for the room, which each turn's hash takes: room()'s goal, each member's role and the opening. */
  private readonly written: { goal: string; roles: Record<string, string | null>; opening: Array<{ from: string; to: string; text: string }> };
  /** The last goal a talk gave. */
  private talkGoal: string | null = null;

  constructor(
    setup: RoomSetup,
    call: number,
    private readonly deps: RoomDeps,
  ) {
    this.room = { ...setup };
    this.words = { ...ROOM_WORDS, ...deps.words };
    this.name = setup.name;
    this.tag = { name: setup.name, call };
    this.transcript = [...setup.opening];
    const roles = Object.fromEntries(setup.members.map((member) => [member.label, member.role ?? null]));
    this.written = { goal: setup.goal, roles, opening: setup.opening.map(({ from, to, text }) => ({ from, to, text })) };
    this.members = setup.members.map((member) => ({ ...member, done: false, busy: false, turns: 0 }));
    this.byLabel = new Map(this.members.map((member) => [member.label, member]));
    for (const message of this.transcript) this.say(`${message.from} to ${message.to}: ${firstLine(message.text)}`);
    this.note();
  }

  has(label: string): boolean {
    return this.byLabel.has(label);
  }

  /** Starts a talk. A wrong option, or a talk or a send with `in` that runs, fails it before any turn. */
  talk(given: unknown): Promise<RoomResult> {
    const options = readTalkOptions(given);
    if (this.talking) fail(`room "${this.name}": talk() runs while another talk() of the room runs. Wait for it to return first.`);
    if (this.sending > 0) fail(`room "${this.name}": talk() runs while a send() in the room runs. Wait for the send() first.`);
    this.talking = true;
    return this.run(options).finally(() => {
      this.talking = false;
    });
  }

  /** Checks a send with `in` from the member `label`. Its call gives the note of its turn, and hears what it says. */
  enter(label: string, where: string): RoomDoor {
    const member = this.byLabel.get(label);
    if (!member) fail(`${where}: ${TALK_SAYS.member(label, this.name)}`);
    if (this.talking) fail(`${where}: a send() in the room "${this.name}" is refused while the room talks. Send it once talk() returns.`);
    return { open: () => this.open(member) };
  }

  /** The room a turn's grant holds: `talk` for a turn of the room's talk. */
  private grant(talk: boolean): InRoom {
    const { decider } = this.room;
    return { name: this.name, members: this.members.map((member) => member.label), ...(decider === undefined ? {} : { decider }), ...(talk ? { talk: true as const } : {}) };
  }

  /** A send with `in`: its say calls join the transcript at the last round run, once the send ends well. */
  private open(member: Member): RoomEntry {
    member.turns++;
    this.sending++;
    const note = this.noteFor(member);
    const said: RecordedCall[] = [];
    let open = true;
    return {
      note,
      hashed: this.hashed(),
      grant: this.grant(false),
      mark: { ended: () => undefined, replayed: () => {}, heard: (calls) => void said.push(...calls) },
      end: (ok) => {
        if (!open) return;
        open = false;
        this.sending--;
        if (ok) this.hear(member, said, this.rounds);
        this.note();
      },
    };
  }

  private say(text: string) {
    this.deps.log(`room ${this.name}  ${text}`);
  }

  /** Tells the run how the room stands. */
  private note() {
    const room = this.room;
    this.deps.note?.({
      name: room.name,
      call: this.tag.call,
      goal: room.goal,
      members: this.members.map((member) => member.label),
      turns: room.turns,
      hears: room.hears,
      ...(room.decider === undefined ? {} : { decider: room.decider }),
      rounds: this.rounds,
      transcript: this.transcript.map((message) => ({ ...message })),
      ...(this.ended ? { ended: this.ended } : {}),
      ...(this.decided ? { decision: this.decision } : {}),
      talks: this.talkNotes.map((talk, index) =>
        index < this.talkNotes.length - 1
          ? { ...talk }
          : { rounds: this.rounds - this.start, ...(this.ended ? { ended: this.ended } : {}), ...(this.decided ? { decision: this.decision } : {}), goal: this.room.goal },
      ),
    });
  }

  /** A member's note: the room's text it has not read, in round `round`, and the new goal once. */
  private noteFor(member: Member, round?: number): string {
    const { firstNote, laterNote, newGoal } = this.words;
    const text = member.read === undefined ? firstNote(this.room, member.label, this.transcript, round) : laterNote(this.room, member.label, this.transcript, member.read, round);
    const goal = member.read !== undefined && member.goal !== this.room.goal ? `\n\n${newGoal(this.room.goal)}` : "";
    member.read = this.transcript.length;
    member.goal = this.room.goal;
    return `${text}${goal}`;
  }

  /**
   * Sends the member its room turn, with the room's text in its note and `extra` after it. Its
   * steps carry a mark that hears the say calls of each row, and `way` decides where a turn that
   * gave way joins the transcript. Only the decider's turn has a schema, the decider's.
   */
  private async send(member: Member, extra?: string, way?: Way): Promise<Heard> {
    const prompt = this.talks === 1 && this.rounds === 1 && !member.spoke ? this.words.opens : this.words.newMessages;
    const note = this.noteFor(member, this.rounds);
    member.spoke = true;
    member.wake = false;
    member.turns++;
    const said: RecordedCall[] = [];
    const mark: TurnMark = {
      ended: () => (way?.gave ? (way.at ??= this.boundaries) : undefined),
      replayed: (at) => {
        if (!way) return;
        way.at ??= at;
        way.gave = true;
        way.onWay?.();
      },
      heard: (calls) => void said.push(...calls),
    };
    const schema = member.label === this.room.decider ? { schema: deciderSchema(this.room) } : {};
    const turn = { tag: { ...this.tag, talk: this.talks }, note: extra ? `${note}\n\n${extra}` : note, hashed: this.hashed(), mark, grant: this.grant(true) };
    const end = await this.deps.inRoom(turn, () => member.handle.send(prompt, { until: "turn", ...schema }));
    return { end, said };
  }

  /** What the script wrote for the room as it stands, as each turn's hash takes it. */
  private hashed(): string {
    return JSON.stringify({ ...this.written, talkGoal: this.talkGoal });
  }

  /** A whole turn, run as parallel() runs one: null when it failed and the run goes on. */
  private async whole(member: Member, extra?: string): Promise<unknown> {
    return (await this.deps.parallel([() => this.send(member, extra)]))[0];
  }

  /**
   * A turn that gives way once it waits for the person, or once a replay says it gave way. Its
   * row records the boundaries passed when it ended, and a replay hands them back.
   */
  private mayWait(member: Member): Promise<Outcome> {
    let stop = () => {};
    const way: Way = { gave: false };
    const waits = new Promise<void>((resolve) => {
      way.onWay = resolve;
      stop = this.deps.watch(member.label, () => {
        way.gave = true;
        resolve();
      });
    });
    const sent = this.send(member, undefined, way);
    const turn: Waiting = { sent, settled: false, ended: Promise.resolve(), way };
    turn.ended = sent.then(
      () => void (turn.settled = true),
      () => void (turn.settled = true),
    );
    return Promise.race([sent.then((answer): Outcome => ({ answer })), waits.then((): Outcome => ({ waits: turn }))]).finally(stop);
  }

  /**
   * Puts the messages a member said in the transcript, in round `round`, in the order it said them:
   * each accepted say to all as one message to all, and each accepted say to labels as one message
   * to each member it names, each once. A label outside the room is none of the room's, and its
   * message went to the run's message store instead.
   */
  private hear(member: Member, calls: readonly RecordedCall[], round: number) {
    for (const call of calls) {
      if (call.tool !== "say" || !call.reply.accepted || !isObject(call.args) || typeof call.args.text !== "string") continue;
      const { to, text } = call.args as { to: unknown; text: string };
      const named = to === "all" ? ["all"] : Array.isArray(to) ? [...new Set(to)].filter((label): label is string => typeof label === "string" && label !== member.label && this.byLabel.has(label)) : [];
      for (const label of named) {
        this.transcript.push({ round, from: member.label, to: label, text });
        this.say(`${member.label} to ${label}: ${firstLine(text)}`);
      }
    }
  }

  /**
   * Takes what a member's room turn gave, in round `round`, and tells the run how the room stands.
   * A turn that failed, or ended with no done or working report, gave no answer, and its member is
   * done. Otherwise its say calls join the transcript, a done report makes it done, and the
   * decider's result gives the decision and who speaks next.
   */
  private take(member: Member, answer: unknown, round: number) {
    try {
      member.busy = false;
      this.waiting.delete(member.label);
      const { end, said } = (isObject(answer) ? answer : {}) as Partial<Heard>;
      const status = isObject(end) ? end.status : undefined;
      if (status !== "done" && status !== "working") {
        member.done = true;
        this.say(`${member.label} gave no answer`);
        return;
      }
      this.hear(member, said ?? [], round);
      member.done = status === "done";
      if (member.label !== this.room.decider) return;
      const result = (isObject(end) && isObject(end.result) ? end.result : {}) as { decision?: unknown; next?: unknown };
      if (result.decision !== null && result.decision !== undefined) {
        this.decided = true;
        this.decision = result.decision;
      }
      this.next = typeof result.next === "string" && result.next !== member.label && this.byLabel.has(result.next) ? result.next : null;
    } finally {
      this.note();
    }
  }

  /** Takes each turn's outcome, in the order the members spoke: an answer, or a turn that waits. */
  private settle(labels: readonly string[], outcomes: readonly unknown[]) {
    labels.forEach((label, index) => {
      const member = this.byLabel.get(label)!;
      const outcome = outcomes[index] as Outcome | null | undefined;
      if (outcome && "waits" in outcome) {
        member.busy = true;
        this.waiting.set(label, outcome.waits);
        this.say(`${label} waits for the person. The room goes on without it.`);
      } else this.take(member, outcome?.answer ?? null, this.rounds);
    });
  }

  /**
   * Takes the answers of the turns that waited for the person, in member order: those that ended
   * before this boundary, or with `all` every one. A turn whose row recorded the boundaries it
   * ended after is read by that count, and one with no row, which failed, by whether it settled.
   */
  private async collect(all: boolean) {
    const boundary = ++this.boundaries;
    for (const member of this.members) {
      const turn = this.waiting.get(member.label);
      if (!turn || (!all && !(turn.way.at === undefined ? turn.settled : turn.way.at < boundary))) continue;
      const [answer] = await this.deps.parallel([() => turn.sent]);
      this.take(member, answer, this.rounds);
    }
  }

  /** Waits for any turn that waits for the person to end. */
  private anyEnds() {
    return Promise.race([...this.waiting.values()].map((turn) => turn.ended));
  }

  private check(silent: boolean) {
    const { decider, maxRounds } = this.room;
    return ending({
      members: this.members,
      ...(decider === undefined ? {} : { decider }),
      decided: this.decided,
      rounds: this.rounds,
      ...(maxRounds === undefined ? {} : { maxRounds }),
      silent,
      paused: this.limit !== undefined && this.rounds - this.start >= this.limit,
    });
  }

  /** "together": each round, every free member with something new speaks at once. */
  private async inRounds(): Promise<Ended> {
    for (;;) {
      await this.collect(false);
      const speakers = together(this.members, this.transcript);
      const ended = this.check(speakers.length === 0);
      if (ended) return ended;
      if (speakers.length === 0) {
        await this.anyEnds();
        continue;
      }
      this.rounds++;
      this.settle(speakers, await this.deps.parallel(speakers.map((label) => () => this.mayWait(this.byLabel.get(label)!))));
    }
  }

  /** "in order": one member at a time around the table. The talk ends at once on a decision. */
  private async aroundTable(): Promise<Ended> {
    const { members, transcript, byLabel } = this;
    for (;;) {
      await this.collect(false);
      const first = atTable(members, transcript, -1);
      const ended = this.check(first === undefined);
      if (ended) return ended;
      if (first === undefined) {
        await this.anyEnds();
        continue;
      }
      this.rounds++;
      for (let label: string | undefined = first; label !== undefined; label = atTable(members, transcript, members.indexOf(byLabel.get(label)!))) {
        const member = byLabel.get(label)!;
        this.settle([label], await this.deps.parallel([() => this.mayWait(member)]));
        if (this.decided) return "decided";
      }
    }
  }

  /** "moderated": the decider speaks, then the member it names. A round is one pick. */
  private async moderated(): Promise<Ended> {
    const decider = this.byLabel.get(this.room.decider!)!;
    for (;;) {
      const ended = this.check(false);
      if (ended) return ended;
      this.rounds++;
      this.take(decider, await this.whole(decider), this.rounds);
      if (this.decided) return "decided";
      const picked = this.next === null ? undefined : this.byLabel.get(this.next);
      if (!picked) return this.check(true) ?? "quiet";
      this.take(picked, await this.whole(picked), this.rounds);
    }
  }

  /**
   * One talk. The room's first talk, or a talk with a new goal, wakes every member. A room whose
   * maxRounds are spent ends "limit" at once, and a talk where nobody has a message it has not
   * read ends "quiet" at once. Neither runs a turn. A member with a message it has not read is
   * no longer done, so a later talk runs it even when every member was done.
   */
  private async run(options: TalkOptions): Promise<RoomResult> {
    this.talks++;
    this.start = this.rounds;
    this.limit = options.rounds;
    this.decided = false;
    this.decision = null;
    this.next = null;
    this.ended = undefined;
    if (options.goal !== undefined) this.room.goal = this.talkGoal = options.goal;
    this.talkNotes.push({ rounds: 0, goal: this.room.goal });
    const wakes = this.talks === 1 || options.goal !== undefined;
    for (const member of this.members) member.wake = wakes;
    // A member with something new is not done until it speaks, so a talk where every member
    // was done still runs the members a message since reached.
    for (const label of together(this.members, this.transcript)) this.byLabel.get(label)!.done = false;
    this.note();
    const { decider, maxRounds, turns } = this.room;
    let ended: Ended;
    try {
      if (maxRounds !== undefined && this.rounds >= maxRounds) ended = "limit";
      else if (!wakes && together(this.members, this.transcript).length === 0) ended = "quiet";
      else ended = await (turns === "moderated" ? this.moderated() : turns === "in order" ? this.aroundTable() : this.inRounds());
      // A talk that ends while a member is with the person returns once that member's turn ends.
      await this.collect(true);
      if (this.decided) ended = "decided";
      if (lastTurn(ended, decider, this.decided, this.rounds - this.start)) {
        const last = this.byLabel.get(decider!)!;
        this.take(last, await this.whole(last, this.words.decideNow(ended as Exclude<Ended, "decided" | "paused">, maxRounds)), this.rounds);
        if (this.decided) ended = "decided";
      }
    } finally {
      for (const member of this.members) member.wake = false;
    }
    this.say(`ended ${ended} after ${this.rounds} round${this.rounds === 1 ? "" : "s"}`);
    this.ended = ended;
    this.talkNotes[this.talkNotes.length - 1] = { rounds: this.rounds - this.start, ended, ...(this.decided ? { decision: this.decision } : {}), goal: this.room.goal };
    this.note();
    return {
      ended,
      decision: this.decided ? this.decision : null,
      rounds: this.rounds,
      transcript: this.transcript.map((message) => ({ ...message })),
      members: Object.fromEntries(this.members.map((member) => [member.label, { turns: member.turns, done: member.done }])),
    };
  }
}
