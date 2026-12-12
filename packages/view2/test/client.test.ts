import { afterEach, expect, test, vi } from "vitest";
import type { Missing } from "../src/api/contract.ts";
import { getJson, SousError } from "../src/api/client.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Makes fetch answer each request with this status and JSON body. */
function answer(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test("getJson asks for the path and returns the body of a 200", async () => {
  const body = { version: "0.9.0", runs: [] };
  const fetch = answer(200, body);
  await expect(getJson("/api/home")).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]).toEqual(expect.arrayContaining(["/api/home"]));
});

test("a 404 with a Missing body throws a SousError with the body's error text", async () => {
  const missing: Missing = { error: "No run is called r-zzzz." };
  answer(404, missing);
  const error: unknown = await getJson("/api/runs/r-zzzz").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(SousError);
  expect((error as SousError).message).toBe("No run is called r-zzzz.");
});

test("a 200 whose body is not JSON throws a SousError", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("<!doctype html><title>sous</title>", { status: 200, headers: { "content-type": "text/html" } })));
  const error: unknown = await getJson("/api/home").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(SousError);
  expect((error as SousError).message).toBe("The server answered without JSON.");
});
