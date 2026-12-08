// Waiting for an answer a program may never give.

/** How long models() waits for a program's list, unless its caller says otherwise. */
export const MODELS_MS = 10_000;

/** The promise's value, or undefined after ms or on a failure. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)));
  return Promise.race([promise.catch(() => undefined), late]).finally(() => clearTimeout(timer));
}
