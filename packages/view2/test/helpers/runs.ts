import type { Avatar, Color, MemberView, MemberWord, Run, RunStatus, Shape, TeamGraph } from "../../src/api/contract.ts";

// E's four runs of shared/data.js and data-extra.js, as GET /api/runs/<id> answers them.

const billing = { name: "billing-api", dir: "/work/billing-api" };
const web = { name: "web", dir: "/work/web" };

const avatar = (shape: Shape, color: Color): Avatar => ({ shape, color, picked: { shape: false, color: false } });

/** A member of `run`. Join is open in every state but not started, as decision 31 says. */
function member(run: string, name: string, state: MemberWord, more: Partial<MemberView> = {}): MemberView {
  const avatars: Record<string, Avatar> = {
    setup: avatar("square", "stone"),
    implementer: avatar("blob", "sage"),
    reviewer: avatar("hex", "lavender"),
    verifier: avatar("square", "teal"),
  };
  return {
    name,
    agent: name,
    agentFile: name !== "agent",
    program: "claude",
    fresh: false,
    avatar: avatars[name] ?? { shape: "circle", color: "slate", picked: { shape: true, color: true } },
    state,
    lit: state === "working" || state === "asking",
    turns: state === "not started" ? 0 : 1,
    folder: `/work/${run}`,
    setup: name === "setup",
    join: { run, member: name, can: state !== "not started", command: `sous join ${run} ${name}` },
    ...more,
  };
}

/** E's implement-ticket team: setup, then implementer, reviewer and verifier. */
const ticketTeam: TeamGraph = {
  start: "implementer",
  members: ["setup", "implementer", "reviewer", "verifier"],
  routes: [
    ["setup", "implementer"],
    ["implementer", "reviewer", "pnpm test"],
    ["reviewer", "implementer"],
    ["reviewer", "verifier"],
    ["verifier", "implementer"],
    ["verifier", "done", "scripts/commit.sh"],
  ].map(([from, to, run]) => ({ from, to, run, approval: false, next: true, taken: 0, failed: 0, last: false, failLast: false })),
  asked: ["reviewer"],
};

/** A run with E's fields and the actions api.ts actionsOf allows for its status. */
function run(id: string, title: string, status: RunStatus, more: Partial<Run>): Run {
  const live = status === "running" || status === "waiting";
  return {
    id,
    createdAt: "2026-12-05T09:00:00.000Z",
    title,
    what: "a team",
    status,
    size: "workflow",
    project: billing,
    needsYou: status === "waiting",
    needs: [],
    avatars: [],
    helpers: [],
    folder: `~/code/billing-api/.sous/worktrees/${id}`,
    place: "worktree",
    branch: `sous/${id}`,
    brief: title,
    handsOff: false,
    inputs: {},
    members: [],
    thread: [],
    can: { tell: live, stop: live, resume: !live && status !== "done", discard: !live },
    ...more,
  };
}

export const runs: Record<string, Run> = {
  "r-3f9a": run("r-3f9a", "TK-139 Retry failed webhooks with backoff", "running", {
    workflow: { name: "implement-ticket", file: "/work/billing-api/.sous/workflows/implement-ticket.md" },
    inputs: { ticket: "TK-139" },
    team: ticketTeam,
    members: [
      member("r-3f9a", "setup", "done"),
      member("r-3f9a", "implementer", "working", { now: "running pnpm test -- webhooks", last: "The retry queue is in src/webhooks/retry.ts. Now writing the test for the dead state." }),
      member("r-3f9a", "reviewer", "not started"),
      member("r-3f9a", "verifier", "not started"),
    ],
  }),
  "r-6e0b": run("r-6e0b", "Upgrade to Node 24", "stopped", {
    endedAt: "2026-12-05T09:20:00.000Z",
    reason: "Stopped by you.",
    what: "a session",
    size: "session",
    project: web,
    folder: "~/code/web/.sous/worktrees/r-6e0b",
    members: [member("r-6e0b", "agent", "stopped", { last: "Node 24 drops the punycode module. Two dependencies still import it." })],
  }),
  "r-8c1d": run("r-8c1d", "Fix the failing date test", "running", {
    what: "a session",
    size: "session",
    project: web,
    folder: "~/code/web/.sous/worktrees/r-8c1d",
    members: [member("r-8c1d", "agent", "working", { now: "reading src/lib/date.test.ts", last: "The test fails only after 23:00 UTC. formatDay uses the local time zone." })],
  }),
  "r-7k2m": run("r-7k2m", "TK-142 Add CSV export to the invoices page", "waiting", {
    workflow: { name: "implement-ticket", file: "/work/billing-api/.sous/workflows/implement-ticket.md" },
    inputs: { ticket: "TK-142" },
    team: ticketTeam,
    members: [
      member("r-7k2m", "setup", "done"),
      member("r-7k2m", "implementer", "idle"),
      member("r-7k2m", "reviewer", "asking"),
      member("r-7k2m", "verifier", "not started"),
    ],
  }),
};
