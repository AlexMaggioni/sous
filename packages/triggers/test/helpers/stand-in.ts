// Runs the stand-in's ticket service (test/connectors/stand-in/service.mjs) as a child process,
// calls its API, and catches the webhooks it sends. Each test makes its own temporary folder.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The stand-in connector's folder, at the root of the repository. */
export const STAND_IN = fileURLToPath(new URL("../../../../test/connectors/stand-in/", import.meta.url));

/** A new empty folder in the temp folder the test runner gives. */
export function tempFolder(): string {
  return mkdtempSync(join(tmpdir(), "sous-triggers-"));
}

export interface Service {
  url: string;
  child: ChildProcess;
  stop(): Promise<void>;
}

/** Starts the service with its arguments and resolves once it prints its address. */
export function startService(args: string[]): Promise<Service> {
  const child = spawn(process.execPath, [join(STAND_IN, "service.mjs"), ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr!.on("data", (chunk) => (stderr += chunk));
  return new Promise((resolve, reject) => {
    let stdout = "";
    const onData = (chunk: Buffer) => {
      stdout += chunk;
      const line = stdout.split("\n")[0];
      if (stdout.includes("\n")) {
        child.stdout!.off("data", onData);
        resolve({ url: line.trim(), child, stop: () => stopChild(child) });
      }
    };
    child.stdout!.on("data", onData);
    child.once("exit", (code) => reject(new Error(`The service exited with ${code} before it listened. ${stderr}`)));
  });
}

/** Kills a child by its process id and waits for it to exit. */
function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    process.kill(child.pid!, "SIGTERM");
  });
}

/** Calls the service's API and gives the status and the JSON answer. */
export async function api(service: { url: string }, token: string | undefined, method: string, path: string, body?: unknown) {
  const answer = await fetch(`${service.url}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: answer.status, json: (await answer.json()) as any };
}

export interface Hook {
  headers: Record<string, string>;
  body: Buffer;
}

/** A local server that keeps each request it gets, as a service's webhook target. */
export async function hookCatcher(): Promise<{ url: string; hooks: Hook[]; close(): Promise<void> }> {
  const hooks: Hook[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      hooks.push({ headers: request.headers as Record<string, string>, body: Buffer.concat(chunks) });
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/hook`,
    hooks,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
