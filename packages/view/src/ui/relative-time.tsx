import { useSyncExternalStore } from "react";
import { formatAgo, formatFull } from "../format.ts";
import { Hint } from "./hint.tsx";

// A time in words, such as "3m ago", with the full date and time in a hint.

// One timer for every time on the page. The snapshot moves in 15 second steps, so a render
// between two steps reads the same value.
const STEP = 15_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => listeners.forEach((l) => l()), STEP);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

const snapshot = () => Math.floor(Date.now() / STEP) * STEP;

/**
 * `at` is an ISO string, such as a run's createdAt. The time sits in a button, so the keyboard
 * reaches its hint with the full date too. A time it can't read shows nothing.
 */
export function RelativeTime({ at }: { at: string }) {
  const tick = useSyncExternalStore(subscribe, snapshot, snapshot);
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <Hint text={formatFull(date)}>
      <button type="button" style={{ cursor: "default", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
        <time dateTime={date.toISOString()}>{formatAgo(date, tick)}</time>
      </button>
    </Hint>
  );
}
