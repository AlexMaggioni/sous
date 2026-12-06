import type { Missing } from "./contract.ts";

// The one way the page reads from `sous serve --new-page`.

/** A read that sous serve refused, with its words for it, such as a Missing body's error. */
export class SousError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SousError";
  }
}

const NO_BODY = Symbol("no JSON body");

/**
 * The JSON body at `path`, such as /api/home. Any answer but a 2xx throws a SousError, and so does
 * a 2xx whose body is not JSON, such as an HTML page.
 */
export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { accept: "application/json" } });
  const body = (await response.json().catch(() => NO_BODY)) as unknown;
  if (!response.ok) {
    const missing = body === NO_BODY ? undefined : (body as Partial<Missing> | null);
    throw new SousError(missing?.error ?? `sous serve answered ${response.status}.`);
  }
  if (body === NO_BODY) throw new SousError("The server answered without JSON.");
  return body as T;
}
