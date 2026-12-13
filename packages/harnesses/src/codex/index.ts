// The Codex adapter. It speaks to `codex app-server` over JSON-RPC.

import { StepFailure } from "../failure.js";
import { Held } from "../held.js";
import { findProgram } from "../lookup.js";
import { Late, MODELS_MS, SAID_MS, seconds, within, withTimeout } from "../timeout.js";
import type { Account, FindOptions, Found, Harness, Step, StepEvents } from "../types.js";
import type { ModelListResponse } from "./generated/v2/ModelListResponse.js";
import { CODEX, codexEnv, codexLogin, codexPlaces, codexVersion } from "./program.js";
import { codexJoinArgs, codexJoinNotes } from "./join.js";
import { AppServer } from "./rpc.js";
import { handshake, runCodex, type CodexProgram } from "./run.js";
import { dropsNote, readSlash } from "./slash.js";

export function createCodexHarness(lookup: FindOptions = {}): Harness {
  const find = (): Found => findProgram(CODEX, lookup);
  // The servers turns with hold kept open, by thread.
  const held = new Held<CodexProgram>();

  /** The program's path, or the failure that says why the step cannot run. */
  async function ready(): Promise<string> {
    const found = find();
    if ("problem" in found) throw new StepFailure(found.problem, { kind: "program", problem: found.problem });
    const { problem } = await codexVersion(found.path);
    if (problem) throw new StepFailure(problem, { kind: "program", problem });
    return found.path;
  }

  return {
    id: "codex",
    find,
    async version(path?: string) {
      const where = path ?? find();
      if (typeof where !== "string" && "problem" in where) return { problem: where.problem };
      return codexVersion(typeof where === "string" ? where : where.path);
    },
    async models(account?: Account, limitMs = MODELS_MS) {
      const server = new AppServer(await ready(), codexEnv(account));
      const list = async () => {
        await handshake(server);
        const models: string[] = [];
        let cursor: string | null = null;
        do {
          const page: ModelListResponse = await server.request("model/list", { cursor, includeHidden: false });
          models.push(...page.data.map((row) => row.model));
          cursor = page.nextCursor;
        } while (cursor);
        return models;
      };
      try {
        return await within(list(), limitMs, `Codex gave no list of its models in ${seconds(limitMs)}.`);
      } catch (error) {
        if (error instanceof Late) throw error;
        const answer = error instanceof Error ? error.message : String(error);
        // A server that still runs answered with an error, and that answer is the problem. What it
        // printed on stderr is its log.
        if (server.running) throw new Error(`Codex could not list its models: ${answer}`);
        // The program ended first. Its streams close after it exits, with the rest of what it said.
        await withTimeout(server.closed, SAID_MS);
        throw new Error(`Codex could not list its models: ${server.stderr.trim() || answer}`);
      } finally {
        await server.close();
      }
    },
    async run(step: Step, events?: StepEvents) {
      return runCodex(await ready(), step, events ?? {}, held);
    },
    takesNote: (prompt: string) => !dropsNote(readSlash(prompt)),
    release: (sessionId?: string) => held.release(sessionId),
    joinArgs: codexJoinArgs,
    joinNotes: async (join, env) => codexJoinNotes(await ready(), join, env),
    login: codexLogin,
    places: codexPlaces,
    env: codexEnv,
  };
}
