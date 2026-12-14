// The dispatcher of sous: which run begins when, under the caps of its groups. It knows runs only
// as ids with groups, and touches nothing on the machine. docs/features/triggers/DESIGN.md section
// 9 describes it. Only the engine's dispatch.ts creates one.

/** A group of runs, and how many of them may work at once. A cap below 1 counts as 1. */
export interface Group {
  name: string;
  cap: number;
}

/** A run waiting in the queue, with its groups and the time it was asked for. */
export interface Entry {
  id: string;
  groups: Group[];
  at: string;
}

/** Where the waiting entries are kept, in order. dispatch.ts keeps it in a file. */
export interface Queue {
  /** Adds the entry, at the front when `front` is true. */
  add(entry: Entry, front: boolean): void;
  /** The entries in order. */
  list(): Entry[];
  /** Takes the entry out. False when it was not there. */
  remove(id: string): boolean;
}

/** What dispatch.ts gives the dispatcher. */
export interface DispatcherOptions {
  queue: Queue;
  /** How many runs of the group work now, besides the ones this dispatcher is beginning. */
  working(group: string): number;
  /** Begins the run. A rejection is the run's failure, which dispatch.ts records. */
  begin(id: string): Promise<void>;
  /** Hears a begin that rejected or threw, after its slots are free. An error it throws is dropped. */
  onFailure?(id: string, error: unknown): void;
}

/** Slots held by a claim, until `release` frees them. */
export interface Claim {
  /** Frees the slots. A second call does nothing. */
  release(): void;
}

export interface Dispatcher {
  /**
   * Holds a slot in each group when the request would begin if it were put at the back of the
   * queue and a look walked it now. Given or refused, a claim notes the caps of its groups as the
   * latest, so a claim released at once sets the caps a look uses and holds nothing.
   */
  claim(groups: Group[]): Claim | undefined;
  /**
   * Queues the entry, at the front when `front` is true. An id already queued or being begun is not
   * added again, though its groups' caps still change.
   */
  enqueue(entry: Entry, front: boolean): void;
  /** Takes the entry out of the queue. False when it was not there. */
  remove(id: string): boolean;
  /** Begins each queued entry whose groups all have a free slot, in order. */
  look(): Promise<void>;
  /** The queued entries in order. */
  queued(): Entry[];
}

/**
 * Creates a dispatcher over the queue, the working counts and the begin of `options`.
 *
 * A group has a free slot while its working count plus the slots this dispatcher holds is under its
 * cap. The dispatcher holds slots for each claim until its release, and for each entry a look began
 * until its begin settles, since from then on `working` counts the run.
 *
 * A look walks the queue in order and begins each entry whose groups all have a free slot. An entry
 * that waits holds back the later entries of the groups it waits for, so first in, first out holds
 * within a group, and holds back nothing in its other groups. A look asked for while one runs, even
 * from inside a begin, runs once more after it. A claim walks the queue the same way, with its
 * request at the back. A begin that fails frees a slot, so a look follows it.
 */
export function createDispatcher(options: DispatcherOptions): Dispatcher {
  const { queue, working, begin, onFailure } = options;
  /** The cap the latest entry or claim gave each group. */
  const caps = new Map<string, number>();
  /** The slots this dispatcher holds in each group. */
  const held = new Map<string, number>();
  /** The ids whose begin has not settled. */
  const beginning = new Set<string>();
  /** The look that walks now. A look asked for meanwhile, from inside a begin, waits on it. */
  let running: Promise<void> | undefined;
  /** Whether a look was asked for during the walk, so the walk runs once more. */
  let again = false;

  const capOf = (group: Group) => atLeastOne(caps.get(group.name) ?? group.cap);
  const note = (groups: Group[]) => groups.forEach((group) => caps.set(group.name, group.cap));

  /**
   * Walks `entries` in order as a look does, on a copy of the slots held, and gives the ones that
   * would begin. An entry begins when each of its groups has a free slot, counting the entries
   * before it that would begin, and no earlier entry waits for one of its groups.
   */
  function walk(entries: Entry[]): Entry[] {
    const taken = new Map(held);
    const waitedFor = new Set<string>();
    const ready: Entry[] = [];
    for (const entry of entries) {
      const free = (group: Group) => working(group.name) + (taken.get(group.name) ?? 0) < capOf(group);
      const blocked = entry.groups.filter((group) => waitedFor.has(group.name) || !free(group));
      if (blocked.length) {
        for (const group of blocked) waitedFor.add(group.name);
        continue;
      }
      for (const name of unique(entry.groups)) taken.set(name, (taken.get(name) ?? 0) + 1);
      ready.push(entry);
    }
    return ready;
  }

  /** Holds one slot in each group, and gives the function that frees them, once. */
  function hold(groups: Group[]): () => void {
    const names = unique(groups);
    for (const name of names) held.set(name, (held.get(name) ?? 0) + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      for (const name of names) held.set(name, (held.get(name) ?? 1) - 1);
    };
  }

  /** Begins the entry on slots already held, and frees them when the begin settles. */
  function start(id: string, groups: Group[]): void {
    const release = hold(groups);
    beginning.add(id);
    const done = () => {
      release();
      beginning.delete(id);
    };
    const fail = (error: unknown) => {
      done();
      try {
        onFailure?.(id, error);
      } catch {
        // The callback's own error must not stop the look below or escape unhandled.
      }
      // A queue that fails rejects this look. The timer's next look meets the same error.
      dispatcher.look().catch(() => {});
    };
    let begun: Promise<void>;
    try {
      begun = begin(id);
    } catch (error) {
      fail(error);
      return;
    }
    Promise.resolve(begun).then(done, fail);
  }

  /** The queued entries a walk sees. An entry still being begun stays queued and is passed over. */
  const waiting = () => queue.list().filter((queued) => !beginning.has(queued.id));

  /** Begins each queued entry a walk finds ready. An id the queue holds twice begins once. */
  function begins(): void {
    for (const entry of walk(waiting())) {
      if (beginning.has(entry.id) || !queue.remove(entry.id)) continue;
      start(entry.id, entry.groups);
    }
  }

  const dispatcher: Dispatcher = {
    claim(groups) {
      note(groups);
      const request: Entry = { id: "", groups, at: "" };
      if (!walk([...waiting(), request]).includes(request)) return undefined;
      return { release: hold(groups) };
    },
    enqueue(entry, front) {
      note(entry.groups);
      if (beginning.has(entry.id) || queue.list().some((queued) => queued.id === entry.id)) return;
      queue.add(entry, front);
    },
    remove: (id) => queue.remove(id),
    look() {
      if (running) {
        again = true;
        return running;
      }
      let resolve!: () => void;
      let reject!: (error: unknown) => void;
      const current = new Promise<void>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      running = current;
      try {
        do {
          again = false;
          begins();
        } while (again);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        running = undefined;
      }
      return current;
    },
    queued: () => queue.list(),
  };
  return dispatcher;
}

/** A cap below 1 counts as 1. */
function atLeastOne(cap: number): number {
  return cap >= 1 ? cap : 1;
}

/** The names of the groups, each once. */
function unique(groups: Group[]): string[] {
  return [...new Set(groups.map((group) => group.name))];
}
