// Waiting for an answer a program may never give.

/** How long models() waits for a program's list, unless its caller says otherwise. */
export const MODELS_MS = 10_000;

/** The promise's value, or undefined after ms or on a failure. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)));
  return Promise.race([promise.catch(() => undefined), late]).finally(() => clearTimeout(timer));
}

/** The rejection of within() once its time is up. */
export class Late extends Error {}

/** The promise's value, or its own failure, or a Late with the text `late` once ms pass first. */
export function within<T>(promise: Promise<T>, ms: number, late: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Late(late)), ms)));
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** A limit in milliseconds as a person reads it: "1 second", "10 seconds" or "2.5 seconds". */
export function seconds(ms: number): string {
  const count = Math.round(ms / 100) / 10;
  return `${count} ${count === 1 ? "second" : "seconds"}`;
}

/** How long models() waits, once a program has failed, for the rest of what it printed. */
export const SAID_MS = 1000;
