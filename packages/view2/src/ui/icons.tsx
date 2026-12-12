import type { ReactNode } from "react";
import type { MemberWord, RunStatus } from "../api/contract.ts";

// The icons of E's app.js, as inline SVG. Each is decorative, so the text beside it names the
// thing. The shared icons come first. Each part of the run page and the Build pages adds its own
// icons under its comment at the end of the file.

/** E's svg(): a 14 by 14 stroke icon in the current color. */
function Stroke({ children, className = "ico" }: { children: ReactNode; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function MenuIcon() {
  return (
    <Stroke className="ico16">
      <path d="M2.5 4h9M2.5 7h9M2.5 10h9" />
    </Stroke>
  );
}

export function HomeIcon() {
  return (
    <Stroke>
      <path d="M2.5 6.5L7 2.75l4.5 3.75V11.5a.75.75 0 0 1-.75.75H3.25a.75.75 0 0 1-.75-.75z" />
      <path d="M5.75 12.25V9h2.5v3.25" />
    </Stroke>
  );
}

export function PlusIcon() {
  return (
    <Stroke>
      <path d="M7 2.75v8.5M2.75 7h8.5" />
    </Stroke>
  );
}

/** The copper dot of a run that needs the person. */
export function WaitingIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" fill="var(--needs)" />
    </svg>
  );
}

function RunningIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" aria-hidden="true" style={{ color: "var(--run)" }}>
      <circle cx="7" cy="7" r="5.25" stroke="currentColor" strokeOpacity=".28" strokeWidth="1.5" />
      <path className="spin" d="M7 1.75a5.25 5.25 0 0 1 5.25 5.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function DoneIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.75 7.4l2.9 2.85 5.6-6.1" />
    </svg>
  );
}

/** E's failed x: a failed run or member, and a workflow's sous check line with a warning or a problem. */
export function FailedIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" stroke="var(--fail)" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
    </svg>
  );
}

/** The stopped square, also on the run head's Stop. */
export function StoppedIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" strokeWidth="1.5" aria-hidden="true">
      <rect x="3.75" y="3.75" width="6.5" height="6.5" rx="1" />
    </svg>
  );
}

function InterruptedIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="M5 3.5v7M9 3.5v7" />
    </svg>
  );
}

const RUN_ICONS: Record<RunStatus, () => ReactNode> = {
  running: RunningIcon,
  waiting: WaitingIcon,
  done: DoneIcon,
  failed: FailedIcon,
  stopped: StoppedIcon,
  interrupted: InterruptedIcon,
};

/** E's runIcon: the icon of a run's status. */
export function RunIcon({ status }: { status: RunStatus }) {
  const Icon = RUN_ICONS[status];
  return <Icon />;
}

function IdleIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" strokeWidth="1.5" aria-hidden="true">
      <circle cx="7" cy="7" r="4" />
    </svg>
  );
}

function NotStartedIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" stroke="var(--icon-muted)" strokeWidth="1.3" strokeDasharray="2 2.2" aria-hidden="true">
      <circle cx="7" cy="7" r="4.6" />
    </svg>
  );
}

function JoinedIcon() {
  return (
    <Stroke>
      <rect x="1.75" y="2.75" width="10.5" height="8.5" rx="1.5" />
      <path d="M4.25 6l1.75 1.5-1.75 1.5M7.5 9h2.25" />
    </Stroke>
  );
}

const MEMBER_ICONS: Record<MemberWord, () => ReactNode> = {
  working: RunningIcon,
  asking: WaitingIcon,
  done: DoneIcon,
  idle: IdleIcon,
  "not started": NotStartedIcon,
  failed: FailedIcon,
  stopped: StoppedIcon,
  joined: JoinedIcon,
};

/** E's memberIconKey: the icon of a member's state. Working spins, and asking is the copper dot. */
export function MemberIcon({ state }: { state: MemberWord }) {
  const Icon = MEMBER_ICONS[state];
  return <Icon />;
}

export function CopyIcon() {
  return (
    <Stroke>
      <rect x="4.75" y="4.75" width="7" height="7" rx="1.25" />
      <path d="M9.25 4.75V3a.75.75 0 0 0-.75-.75H3a.75.75 0 0 0-.75.75v5.5c0 .41.34.75.75.75h1.75" />
    </Stroke>
  );
}

/** A check: a gate that passed, an approved draft and the last used Join app. */
export function CheckIcon() {
  return (
    <Stroke>
      <path d="M2.75 7.4l2.9 2.85 5.6-6.1" />
    </Stroke>
  );
}

/** E's x: removes a chip in the box or on Start, and closes a card. */
export function XIcon() {
  return (
    <Stroke>
      <path d="M3.75 3.75l6.5 6.5M10.25 3.75l-6.5 6.5" />
    </Stroke>
  );
}

/** E's chev, pointing down: the Join split button's arrow, a select's arrow and a project's fold. */
export function ChevronIcon() {
  return (
    <Stroke>
      <path d="M3.75 5.5L7 8.75l3.25-3.25" />
    </Stroke>
  );
}

/** The sidebar's hide button and the main area's show button: a frame with the sidebar's column on its left. */
export function SidebarIcon() {
  return (
    <Stroke>
      <rect x="1.75" y="2.25" width="10.5" height="9.5" rx="1.5" />
      <path d="M5.25 2.25v9.5" />
    </Stroke>
  );
}

/** A magnifier: the sidebar's Search row and the phone topbar's search button. */
export function SearchIcon({ className }: { className?: string }) {
  return (
    <Stroke className={className}>
      <circle cx="6.25" cy="6.25" r="3.75" />
      <path d="M9 9l2.75 2.75" />
    </Stroke>
  );
}

// ── graph ───────────────────────────────────────────────────────────────────────────────────────

// ── chat ────────────────────────────────────────────────────────────────────────────────────────

/** The pane's fold and open button. */
export function PanelIcon() {
  return (
    <Stroke>
      <rect x="1.75" y="2.25" width="10.5" height="9.5" rx="1.5" />
      <path d="M8.25 2.25v9.5" />
    </Stroke>
  );
}

/** The chevron of a gate line, which turns while its output shows. */
export function ChevRightIcon() {
  return (
    <Stroke>
      <path d="M5.5 3.75L8.75 7 5.5 10.25" />
    </Stroke>
  );
}

/** The arrow between a route filter's two chips. */
export function ArrowIcon() {
  return (
    <Stroke>
      <path d="M2.5 7h9M8.5 4l3 3-3 3" />
    </Stroke>
  );
}

/** The rail's message count. */
export function ChatIcon() {
  return (
    <Stroke>
      <path d="M2.25 3.5c0-.69.56-1.25 1.25-1.25h7c.69 0 1.25.56 1.25 1.25v5c0 .69-.56 1.25-1.25 1.25H6.25L3.5 11.75V9.75h0c-.69 0-1.25-.56-1.25-1.25z" />
    </Stroke>
  );
}

// ── member ──────────────────────────────────────────────────────────────────────────────────────

// ── pages ───────────────────────────────────────────────────────────────────────────────────────

// ── build ───────────────────────────────────────────────────────────────────────────────────────

/** A workflow's row in the Build sidebar. */
export function FlowIcon() {
  return (
    <Stroke>
      <rect x="1.75" y="2" width="4" height="3.5" rx=".75" />
      <rect x="8.25" y="8.5" width="4" height="3.5" rx=".75" />
      <path d="M3.75 5.5v2.25c0 1 .75 1.75 1.75 1.75h2.75" />
    </Stroke>
  );
}

/** A skill's row in the Build sidebar, and a skill's chip. */
export function SkillIcon() {
  return (
    <Stroke>
      <path d="M2.75 2.75h3.5c.7 0 .75.5.75 1.25v7.25c0-.6-.4-1-1-1H2.75z" />
      <path d="M11.25 2.75h-3.5c-.7 0-.75.5-.75 1.25v7.25c0-.6.4-1 1-1h3.25z" />
    </Stroke>
  );
}

/** An MCP server's row in the Build sidebar, and a server's chip. */
export function PlugIcon() {
  return (
    <Stroke>
      <path d="M5 2v2.5M9 2v2.5M3.75 4.5h6.5v2.25a3.25 3.25 0 0 1-6.5 0zM7 10v2.25" />
    </Stroke>
  );
}

// ── build: workflow ─────────────────────────────────────────────────────────────────────────────
// The workflow page's sous check line uses CheckIcon and FailedIcon, above.

// ── the run view ────────────────────────────────────────────────────────────────────────────────

/** A state the run view shows: a run's status, or a step's or an entry's state. */
export type StateWord = "running" | "waiting" | "blocked" | "done" | "failed" | "stopped" | "interrupted" | "idle";

/** A run blocked at a cap or a failed script step: a bar in a red ring, red as the word blocked is. */
function BlockedIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" stroke="var(--fail)" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <circle cx="7" cy="7" r="5" />
      <path d="M4.75 7h4.5" />
    </svg>
  );
}

const STATE_ICONS: Record<StateWord, () => ReactNode> = {
  running: RunningIcon,
  waiting: WaitingIcon,
  blocked: BlockedIcon,
  done: DoneIcon,
  failed: FailedIcon,
  stopped: StoppedIcon,
  interrupted: InterruptedIcon,
  idle: IdleIcon,
};

/** The icon of a state of the run view. Running spins, waiting is the copper dot, and blocked a red bar in a red ring, red as failed is. */
export function StateIcon({ state }: { state: StateWord }) {
  const Icon = STATE_ICONS[state];
  return <Icon />;
}

/** A file an entry saved, on the run head's Artifacts link and in the lists. */
export function FileIcon() {
  return (
    <Stroke>
      <path d="M3.25 1.75h4.5l3 3v7.5H3.25z" />
      <path d="M7.75 1.75v3h3" />
    </Stroke>
  );
}
