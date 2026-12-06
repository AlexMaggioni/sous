import type { Answer, Missing } from "./contract.ts";

// The one way the page reads from and posts to `sous serve --new-page`.

/**
 * A read or post that sous serve refused, with its words for it, such as a Missing body's error,
 * and the HTTP status of the answer, such as 404. A non-2xx answer has its status, JSON or not. A
 * 2xx answer that is not JSON has none.
 */
export class SousError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "SousError";
    if (status !== undefined) this.status = status;
  }
}

const NO_BODY = Symbol("no JSON body");

/**
 * The JSON body at `path`, such as /api/home. Any answer but a 2xx throws a SousError with its
 * status, and a 2xx whose body is not JSON, such as an HTML page, throws one with none.
 */
export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { accept: "application/json" } });
  const body = (await response.json().catch(() => NO_BODY)) as unknown;
  if (!response.ok) {
    const missing = body === NO_BODY ? undefined : (body as Partial<Missing> | null);
    throw new SousError(missing?.error ?? `sous serve answered ${response.status}.`, response.status);
  }
  if (body === NO_BODY) throw new SousError("The server answered without JSON.");
  return body as T;
}

/**
 * POSTs `body` as JSON to `path`, such as /runs/<id>/stop, and returns sous serve's Answer. serve.ts
 * refuses a POST whose content-type is not application/json. Any answer but a 2xx throws a
 * SousError with the Answer's err, else with the status in words, and the status.
 */
export async function postJson(path: string, body: unknown): Promise<Answer> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await response.json().catch(() => NO_BODY)) as unknown;
  const sent = answer === NO_BODY ? undefined : (answer as Partial<Answer> | null);
  if (!response.ok) throw new SousError(sent?.err?.trim() || `sous serve answered ${response.status}.`, response.status);
  if (answer === NO_BODY) throw new SousError("The server answered without JSON.");
  return answer as Answer;
}
