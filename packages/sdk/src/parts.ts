// Parts of the server (triggers design 2.1). A part adds calls under /api/v1/<prefix>/, takes
// requests under /hooks/, gets a tick of the parts' timer every second and adds checks to
// GET /doctor. Its type lives here, so a package can make a part without importing the engine.
// `sous serve` hands the server a factory of each part, and the server calls it once it listens.

import type { DoctorCheck } from "./contract.js";

/** A part of the server. */
export interface Part {
  /** Calls under /api/v1/<prefix>/ go to answer, after the token and Origin checks. */
  prefix: string;
  answer(call: { method: string; parts: string[]; query: URLSearchParams; body: unknown }): Promise<{ status: number; json: unknown }>;
  /** Requests under /hooks/ go here with their raw body. */
  hook?(call: { method: string; path: string[]; query: URLSearchParams; headers: Record<string, string>; body: Buffer }): Promise<{ status: number; json: unknown }>;
  /** Called every second by the parts' timer. A tick that has not returned is not called again. */
  tick?(): Promise<void>;
  /** Added to the checks of GET /doctor. */
  checks?(): Promise<DoctorCheck[]>;
  stop(): Promise<void>;
}

/** What the server gives each part's factory. */
export interface PartContext {
  /** The server's address, such as http://127.0.0.1:4318, with no slash at the end. */
  url: string;
  /** The server's token, as server.json holds it. */
  token: string;
  /** The path of the sous home folder. */
  home: string;
}

/** Makes a part, once the server listens. A factory that throws stops the server's start. */
export type PartFactory = (context: PartContext) => Part | Promise<Part>;
