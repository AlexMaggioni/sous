import type { ArtifactView, Avatar, EntryView, EventView, ExitView, FrameView, RunView, ScriptView, StepView, TranscriptLine } from "@sous-run/sdk";

// The runs the run view's tests read from GET /api/v1/runs/<id>, as the engine's views.ts builds
// them: a run at work, one waiting on a question, one on an approval with two exits, one blocked,
// one stopped, one done with artifacts, one with a nested workflow and a helper, and one with a parallel step.
// The events, the transcripts and the refused texts are the real lines of the QA runs of slices 1
// and 2 (docs/proof/steps), with their folders made short. The nested and parallel runs come from
// the contract's types, written before the engine ran helpers and parallel steps.
// helpers/nested-run.ts holds a real run of a workflow step, which run-nested.test.tsx checks the
// page against.

/** An ISO time, `s` seconds after 09:00 on 2026-12-11. */
const at = (s: number) => new Date(Date.UTC(2026, 11, 11, 9, 0, s)).toISOString();

const exit = (name: string, to: string, taken = 0, when?: string): ExitView => ({ name, to, taken, ...(when ? { when } : {}) });

/** An entry of `path`, such as review.1 or wrap-up.1/summary.1. */
function entry(path: string, state: EntryView["state"], more: Partial<EntryView> = {}): EntryView {
  const n = Number(/\.(\d+)$/.exec(path)?.[1] ?? 1);
  return { path, entry: n, state, startedAt: at(n), turns: 1, artifacts: [], scripts: [], frames: [], ...more };
}

/** A step whose state is its last entry's, or idle. */
function step(id: string, kind: StepView["kind"], exits: ExitView[], entries: EntryView[], more: Partial<StepView> = {}): StepView {
  return { id, kind, exits, state: entries.at(-1)?.state ?? "idle", entries, ...more };
}

const agent = (id: string, name: string, avatar: Avatar, exits: ExitView[], entries: EntryView[], more: Partial<StepView> = {}) =>
  step(id, "agent", exits, entries, { agent: name, avatar, harness: "claude", ...more });

const frame = (path: string, kind: FrameView["kind"], workflow: string, steps: StepView[], ended = false): FrameView => ({ path, kind, workflow, ended, steps });

/** An artifact of `entry`, in its step's out folder. */
const artifact = (path: string, file: string, bytes: number, s = 30): ArtifactView => ({
  entry: path,
  file,
  path: `steps/${path.replace(/\.(\d+)$/, "/$1")}/out/${file}`,
  bytes,
  at: at(s),
});

/** An event's body, with no seq or at, and its frame left out when it is the root. */
type Body<E = EventView> = E extends EventView ? Omit<E, "seq" | "at" | "frame"> & { frame?: string } : never;

/** The events, numbered from 1, three seconds apart, in the root frame unless they name one. */
const events = (...bodies: Body[]): EventView[] => bodies.map((body, i) => ({ frame: "", ...body, seq: i + 1, at: at(i * 3) }) as EventView);

const ALL_OFF = { tell: false, approve: false, stop: false, resume: false, discard: false };

/** A run of `id`, in a worktree of its own. */
function run(id: string, title: string, status: RunView["status"], root: FrameView, list: EventView[], more: Partial<RunView> = {}): RunView {
  return {
    id,
    status,
    title,
    project: "/work/web",
    workflow: root.workflow,
    createdAt: at(0),
    waits: [],
    at: [],
    folder: `/home/me/.sous/worktrees/${id}`,
    place: "worktree",
    branch: `sous/${id}`,
    inputs: {},
    handsOff: false,
    frame: root,
    events: list,
    artifacts: [],
    scripts: [],
    can: ALL_OFF,
    ...more,
  };
}

const IMPLEMENTER: Avatar = { shape: "hex", color: "sage" };
const REVIEWER: Avatar = { shape: "circle", color: "lavender" };

// ── At work: implement handed off to review, which runs. ────────────────────────────────────────

const setupScript: ScriptView = { entry: "", phase: "setup", command: ".sous/scripts/setup.sh", code: 0, ms: 116 };
const checkScript: ScriptView = { entry: "implement.1", phase: "handoff", command: ".sous/scripts/check.sh", code: 0, ms: 812 };
const notes = artifact("implement.1", "notes.md", 412);

export const HANDOFF_MESSAGE = "## Done\n\nThe export writes **CSV** with a header row.";

const working = run(
  "r-7k2m",
  "TK-142 Add CSV export to the invoices page",
  "running",
  frame("", "root", "implement-ticket", [
    agent("implement", "implementer", IMPLEMENTER, [exit("review", "review", 1, "The tests pass.")], [
      entry("implement.1", "done", {
        endedAt: at(20),
        exit: "review",
        message: HANDOFF_MESSAGE,
        sessionId: "3c28bd59-592d-44e5-9d39-2e4b0fb6f15f",
        turns: 2,
        artifacts: [notes],
        scripts: [checkScript],
      }),
    ], { model: "opus", effort: "high" }),
    agent(
      "review",
      "reviewer",
      REVIEWER,
      [exit("changes", "implement", 0, "The change needs more work."), exit("ship", "verify")],
      [entry("review.1", "running", { from: "implement.1", now: "Reading src/export.ts", sessionId: "9a1f0c2e-1111-4c7e-8f00-5b2d6a7c0d11" })],
      { maxEntries: 3 },
    ),
    step("verify", "script", [exit("pass", "done"), exit("fail", "implement", 0, "The checks fail.")], []),
  ]),
  events(
    { kind: "script", phase: "setup", command: ".sous/scripts/setup.sh", code: 0, ms: 116 },
    { kind: "entered", entry: "implement.1", step: "implement", stepKind: "agent" },
    { kind: "script", entry: "implement.1", phase: "handoff", command: ".sous/scripts/check.sh", code: 0, ms: 812 },
    { kind: "handoff", entry: "implement.1", exit: "review", to: "review", message: HANDOFF_MESSAGE, artifacts: ["notes.md"] },
    { kind: "entered", entry: "review.1", step: "review", stepKind: "agent", from: "implement.1", exit: "review" },
    { kind: "tell", entry: "review.1", text: "Check the header row too.", by: "person" },
    { kind: "note", text: "The run's worktree is on the branch sous/r-7k2m." },
  ),
  { at: ["review.1"], artifacts: [notes], scripts: [setupScript, checkScript], can: { ...ALL_OFF, tell: true, stop: true } },
);

// ── Waiting on a question: slice 1, gate 9, part 1. ─────────────────────────────────────────────

export const QUESTION = "What is the code word?";

const question = run(
  "r-3f9a",
  "TK-139 Retry failed webhooks with backoff",
  "waiting",
  frame("", "root", "code-word", [
    agent("decide", "decider", { shape: "square", color: "teal" }, [exit("done", "done")], [
      entry("decide.1", "waiting", { sessionId: "5d0c2a4e-7d1b-4a55-9c3e-0f6b2a1d9e42" }),
    ]),
  ]),
  events(
    { kind: "entered", entry: "decide.1", step: "decide", stepKind: "agent" },
    { kind: "question", entry: "decide.1", text: QUESTION, to: "person" },
    { kind: "status", status: "waiting" },
  ),
  { waits: [{ kind: "question", entry: "decide.1", text: QUESTION, since: at(3), avatar: { shape: "square", color: "teal" } }], can: { ...ALL_OFF, tell: true, stop: true, discard: true } },
);

// ── Waiting on an approval with two exits: slice 2, the approval gate. ──────────────────────────

export const APPROVAL_TEXT = "Read the draft. Ship it, or send it back with a note.";
const draft = artifact("draft.1", "draft.md", 96);
const checkExits = [exit("ship", "publish"), exit("revise", "draft", 0, "The draft needs changes. The note says which.")];

const approval = run(
  "r-2b7e",
  "Draft the release post",
  "waiting",
  frame("", "root", "release-post", [
    agent("draft", "writer", { shape: "drop", color: "rose" }, [exit("ready", "check", 1)], [
      entry("draft.1", "done", { endedAt: at(9), exit: "ready", message: "The draft is in draft.md.", artifacts: [draft] }),
    ]),
    step("check", "approval", checkExits, [entry("check.1", "waiting", { from: "draft.1" })]),
    agent("publish", "publisher", { shape: "square", color: "olive" }, [exit("done", "done")], []),
  ]),
  events(
    { kind: "entered", entry: "draft.1", step: "draft", stepKind: "agent" },
    { kind: "handoff", entry: "draft.1", exit: "ready", to: "check", message: "The draft is in draft.md.", artifacts: ["draft.md"] },
    { kind: "entered", entry: "check.1", step: "check", stepKind: "approval", from: "draft.1", exit: "ready" },
    { kind: "approval", entry: "check.1", text: APPROVAL_TEXT, exits: ["ship", "revise"], inputs: ["draft/draft.md"] },
    { kind: "status", status: "waiting" },
  ),
  {
    waits: [{ kind: "approval", entry: "check.1", text: APPROVAL_TEXT, since: at(6), exits: checkExits, artifacts: [draft] }],
    artifacts: [draft],
    can: { ...ALL_OFF, approve: true, stop: true, discard: true },
  },
);

// ── Blocked at a step's cap: slice 1, gate 7. ───────────────────────────────────────────────────

export const BLOCKED_REASON = "The step work was entered once, its cap.";

const blocked = run(
  "r-6e0b",
  "Upgrade to Node 24",
  "blocked",
  frame("", "root", "loop-cap", [
    agent("work", "worker", { shape: "blob", color: "sand" }, [exit("review", "review", 1)], [
      entry("work.1", "done", { endedAt: at(6), exit: "review", message: "Done: work, entry 1." }),
    ], { maxEntries: 1 }),
    agent("review", "reviewer", REVIEWER, [exit("work", "work", 0, "Another pass is needed."), exit("done", "done")], [
      entry("review.1", "blocked", { from: "work.1", message: "Do one more pass." }),
    ]),
  ]),
  events(
    { kind: "entered", entry: "work.1", step: "work", stepKind: "agent" },
    { kind: "handoff", entry: "work.1", exit: "review", to: "review", message: "Done: work, entry 1.", artifacts: [] },
    { kind: "entered", entry: "review.1", step: "review", stepKind: "agent", from: "work.1", exit: "review" },
    { kind: "handoff", entry: "review.1", exit: "work", to: "work", message: "Do one more pass.", artifacts: [] },
    { kind: "blocked", entry: "review.1", reason: BLOCKED_REASON },
    { kind: "status", status: "blocked", reason: BLOCKED_REASON },
  ),
  { reason: BLOCKED_REASON, can: { ...ALL_OFF, tell: true, resume: true, discard: true } },
);

// ── Stopped by the person while its one step ran. ───────────────────────────────────────────────

const stopped = run(
  "r-5s0p",
  "Rename the export",
  "stopped",
  frame("", "root", "rename", [agent("rename", "implementer", IMPLEMENTER, [exit("done", "done")], [entry("rename.1", "stopped")])]),
  events({ kind: "entered", entry: "rename.1", step: "rename", stepKind: "agent" }, { kind: "status", status: "stopped" }),
  { can: { ...ALL_OFF, tell: true, resume: true, discard: true } },
);

// ── Done, with artifacts: slice 2, gate 1, with three more files of other kinds. ────────────────

export const REFUSED_TEXT = "The handoff did not go through. This step must save report.md and words.txt in .sous/out/r-8c1d/build.1 first. Save them and call handoff again.";
const builtFiles = [
  artifact("build.1", "report.md", 18),
  artifact("build.1", "words.txt", 17),
  artifact("build.1", "data.json", 31),
  artifact("build.1", "chart.png", 70),
  artifact("build.1", "bundle.zip", 4),
];

const done = run(
  "r-8c1d",
  "Build the report",
  "done",
  frame("", "root", "report", [
    agent("build", "builder", { shape: "blob", color: "olive" }, [exit("done", "done", 1)], [
      entry("build.1", "done", {
        startedAt: "2026-12-12T04:15:44.941Z",
        endedAt: "2026-12-12T04:15:53.899Z",
        exit: "done",
        message: "second try",
        sessionId: "3c28bd59-592d-44e5-9d39-2e4b0fb6f15f",
        artifacts: builtFiles,
      }),
    ], { model: "claude-haiku-5-5" }),
  ], true),
  events(
    { kind: "entered", entry: "build.1", step: "build", stepKind: "agent" },
    { kind: "refused", entry: "build.1", why: "outputs", text: REFUSED_TEXT },
    { kind: "handoff", entry: "build.1", exit: "done", to: "done", message: "second try", artifacts: builtFiles.map((file) => file.file) },
    { kind: "status", status: "done" },
  ),
  { endedAt: at(60), result: "second try", artifacts: builtFiles, can: { ...ALL_OFF, discard: true } },
);

// ── A nested workflow and a helper, from the contract's types. ──────────────────────────────────

export const SCOUT_WHY = "To find the pages first.";
const scout: FrameView = {
  ...frame(
    "implement.1/~scout",
    "helper",
    "scout",
    [agent("main", "scout", { shape: "circle", color: "stone" }, [exit("done", "done", 1)], [entry("implement.1/~scout/main.1", "done", { exit: "done", message: "Found 3 pages." })])],
    true,
  ),
  why: SCOUT_WHY,
};
const summarize = frame("wrap-up.1", "workflow", "summarize", [
  agent("summary", "writer", { shape: "drop", color: "rose" }, [exit("check", "check")], [entry("wrap-up.1/summary.1", "running", { now: "Writing the summary" })]),
  step("check", "script", [exit("pass", "done"), exit("fail", "summary", 0, "The check fails.")], []),
]);

const nested = run(
  "r-n3st",
  "Ship the docs",
  "running",
  frame("", "root", "docs", [
    agent("implement", "implementer", IMPLEMENTER, [exit("wrap", "wrap-up", 1)], [
      entry("implement.1", "done", { exit: "wrap", message: "The docs are written.", frames: [scout] }),
    ]),
    step("wrap-up", "workflow", [exit("done", "done")], [entry("wrap-up.1", "running", { from: "implement.1", frames: [summarize] })]),
  ]),
  events(
    { kind: "entered", entry: "implement.1", step: "implement", stepKind: "agent" },
    { kind: "helper", entry: "implement.1", name: "scout", what: "started" },
    { kind: "entered", frame: "implement.1/~scout", entry: "implement.1/~scout/main.1", step: "main", stepKind: "agent" },
    { kind: "handoff", frame: "implement.1/~scout", entry: "implement.1/~scout/main.1", exit: "done", to: "done", message: "Found 3 pages.", artifacts: [] },
    { kind: "helper", entry: "implement.1", name: "scout", what: "ended" },
    { kind: "handoff", entry: "implement.1", exit: "wrap", to: "wrap-up", message: "The docs are written.", artifacts: [] },
    { kind: "entered", entry: "wrap-up.1", step: "wrap-up", stepKind: "workflow", from: "implement.1", exit: "wrap" },
    { kind: "entered", frame: "wrap-up.1", entry: "wrap-up.1/summary.1", step: "summary", stepKind: "agent" },
  ),
  { at: ["wrap-up.1/summary.1"], can: { ...ALL_OFF, tell: true, stop: true } },
);

// ── A parallel step whose two branches both ask, from the contract's types. ─────────────────────

export const ASK_CORRECTNESS = "Is the null check in parse() on purpose?";
export const ASK_STYLE = "Tabs or spaces in the new file?";

const branch = (name: string, ask: EntryView["state"]) =>
  frame(`review.1/${name}`, "branch", "check", [
    agent(name, `${name}-checker`, { shape: "hex", color: "teal" }, [exit("done", "done")], [entry(`review.1/${name}/${name}.1`, ask)]),
  ]);

const parallel = run(
  "r-p4r1",
  "Review PR 88",
  "waiting",
  frame("", "root", "review", [
    step("review", "parallel", [exit("done", "merge")], [entry("review.1", "waiting", { frames: [branch("correctness", "waiting"), branch("style", "waiting")] })]),
    agent("merge", "merger", { shape: "square", color: "slate" }, [exit("done", "done")], []),
  ]),
  events(
    { kind: "entered", entry: "review.1", step: "review", stepKind: "parallel" },
    { kind: "entered", frame: "review.1/correctness", entry: "review.1/correctness/correctness.1", step: "correctness", stepKind: "agent" },
    { kind: "entered", frame: "review.1/style", entry: "review.1/style/style.1", step: "style", stepKind: "agent" },
    { kind: "question", frame: "review.1/correctness", entry: "review.1/correctness/correctness.1", text: ASK_CORRECTNESS, to: "person" },
    { kind: "question", frame: "review.1/style", entry: "review.1/style/style.1", text: ASK_STYLE, to: "person" },
    { kind: "status", status: "waiting" },
  ),
  {
    waits: [
      { kind: "question", entry: "review.1/correctness/correctness.1", text: ASK_CORRECTNESS, since: at(9) },
      { kind: "question", entry: "review.1/style/style.1", text: ASK_STYLE, since: at(12) },
    ],
    can: { ...ALL_OFF, tell: true, stop: true, discard: true },
  },
);

/** The run views by id. */
export const runViews: Record<string, RunView> = Object.fromEntries([working, question, approval, blocked, stopped, done, nested, parallel].map((view) => [view.id, view]));

/** The terminal apps GET /api/v1/join-apps answers. */
export const JOIN_APPS = { apps: [{ id: "terminal", name: "Terminal" }, { id: "ghostty", name: "Ghostty" }] };

// ── Transcripts: the real lines of Claude Code, with a `turn` the contract leaves out. ──────────

/** The lines of a transcript, as the server sends them. */
export const transcripts: Record<string, TranscriptLine[]> = {
  // Slice 2, gate 1: the build step's refused handoff, its files, and its second try.
  "r-8c1d build.1": [
    {
      role: "user",
      kind: "text",
      text: 'This is a test of sous\'s handoff check. Do these in order, all in this one turn, without ending your turn in between:\n1. Before you save any file, call the tool handoff with the message "first try". It is refused.',
      at: 1797048944961,
    },
    { role: "assistant", kind: "toolCall", text: '{"message":"first try"}', toolName: "mcp__sous__handoff", at: 1797048948947 },
    { role: "tool", kind: "toolResult", text: REFUSED_TEXT, isError: true, at: 1797048949045 },
    {
      role: "assistant",
      kind: "toolCall",
      text: "{\"command\":\"mkdir -p .sous/out/r-8c1d/build.1 && printf '%s\\\\n' 'REPORT-2421120570' > .sous/out/r-8c1d/build.1/report.md\",\"description\":\"Create build.1 folder and save both files\"}",
      toolName: "Bash",
      at: 1797048951828,
    },
    { role: "assistant", kind: "toolCall", text: '{"message":"second try"}', toolName: "mcp__sous__handoff", at: 1797048951902 },
    { role: "tool", kind: "toolResult", text: "REPORT-2421120570\nWORDS-2643113570", at: 1797048952776 },
    { role: "tool", kind: "toolResult", text: "Handed off. This was the last step, so the run ends with your message as its result. End your turn now.", at: 1797048952858 },
    {
      role: "assistant",
      kind: "text",
      text: 'The handoff check worked as the task described. I saved `report.md` (`REPORT-2421120570`) and `words.txt` (`WORDS-2643113570`) there, then called handoff with "second try", which went through.',
      at: 1797048953799,
    },
  ],
  // Slice 1, gate 9, part 1: the question, before its answer. The two lines of a subagent are
  // made up, since no QA run used one.
  "r-3f9a decide.1": [
    { role: "assistant", kind: "toolCall", text: '{"question":"What is the code word?"}', toolName: "mcp__sous__ask", at: 1797041268869 },
    { role: "tool", kind: "toolResult", text: "Asked the person. End your turn now. The answer comes as your next message.", at: 1797041268980 },
    { role: "assistant", kind: "text", text: "Looking for notes first.", subagent: "Explore", at: 1797041269000 },
    { role: "assistant", kind: "toolCall", text: '{"pattern":"code word"}', toolName: "Grep", subagent: "Explore", at: 1797041269100 },
    { role: "assistant", kind: "text", text: "I've asked for the code word and am waiting for the answer.", at: 1797041270089 },
  ],
  // The Codex line of a usage limit, from slice 2's codex check, after a line of text.
  "r-7k2m review.1": [
    { role: "assistant", kind: "text", text: "Reading the change.", at: 1797048670000 },
    {
      role: "assistant",
      kind: "error",
      text: "You've hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again at Dec 28th, 2026 1:16 PM.",
      isError: true,
      at: 1797048671208,
    },
  ],
};

/** A file of an artifact, with the content type the server sends. */
export interface Served {
  type: string;
  body: string | Uint8Array<ArrayBuffer>;
}

/** A real PNG of one pixel, 70 bytes. */
export const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG = Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0));

/** The files of the artifacts, by `<run> <entry>/<file>`. */
export const files: Record<string, Served> = {
  "r-8c1d build.1/report.md": { type: "text/markdown", body: "# Report\n\nREPORT-2421120570\n" },
  "r-8c1d build.1/words.txt": { type: "text/plain", body: "WORDS-2643113570\n" },
  "r-8c1d build.1/data.json": { type: "application/json", body: '{"files":1,"words":["a","b"]}' },
  "r-8c1d build.1/chart.png": { type: "image/png", body: PNG },
  "r-8c1d build.1/bundle.zip": { type: "application/zip", body: new Uint8Array([0x50, 0x4b, 0x03, 0x04]) },
  "r-2b7e draft.1/draft.md": { type: "text/markdown", body: "# Release 0.9\n\nThe draft.\n" },
  "r-7k2m implement.1/notes.md": { type: "text/markdown", body: "Notes.\n" },
};
