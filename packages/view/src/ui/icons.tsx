import type { ReactNode } from "react";
import type { RunStatus } from "../api/contract.ts";

// The icons of E's app.js that the shell draws, as inline SVG. Each is decorative, so the text
// beside it names the thing.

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

function FailedIcon() {
  return (
    <svg className="ico" viewBox="0 0 14 14" fill="none" stroke="var(--fail)" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
    </svg>
  );
}

function StoppedIcon() {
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
