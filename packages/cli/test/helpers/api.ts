// Reads and posts as the page of packages/view does: GET of the JSON under /api, and a post of JSON
// to a run's action. The tests that start the real `sous serve` share these.

import assert from "node:assert/strict";
import type { Answer } from "@sous-run/view";

/** GETs `path` from the server, and gives the status and the body as JSON. A body that is no JSON fails the test. */
export async function get<T>(url: string, path: string): Promise<{ status: number; json: T }> {
  const response = await fetch(new URL(path, url));
  const text = await response.text();
  try {
    return { status: response.status, json: JSON.parse(text) as T };
  } catch {
    assert.fail(`GET ${path} gave ${response.status} with a body that is no JSON:\n${text}`);
  }
}

/** GETs JSON from the server, as the page reads it, and fails the test unless the status is 200. */
export async function api<T>(url: string, path: string): Promise<T> {
  const { status, json } = await get<T>(url, path);
  assert.equal(status, 200, `GET ${path} gave ${status}: ${JSON.stringify(json)}`);
  return json;
}

/** Reads `path` again, as the page does, until `check` passes, and gives that JSON. It fails the test after `timeoutMs`. */
export async function apiWhen<T>(url: string, path: string, what: string, check: (json: T) => boolean, timeoutMs = 30_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  let json = await api<T>(url, path);
  while (!check(json)) {
    if (Date.now() > end) assert.fail(`Waited ${timeoutMs} ms for ${what}. GET ${path} gave:\n${JSON.stringify(json, null, 2)}`);
    await new Promise((r) => setTimeout(r, 100));
    json = await api<T>(url, path);
  }
  return json;
}

/** Posts JSON to the server, as a button or the box does, and gives the status and the answer. */
export async function post(url: string, path: string, body: Record<string, unknown> = {}): Promise<{ status: number; json: Answer }> {
  const response = await fetch(new URL(path, url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, json: (await response.json()) as Answer };
}
