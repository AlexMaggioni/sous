// Scenario 9, a kill while a ticket's worktree closes. Removing a worktree takes several steps: the
// folder's files go one by one, then the folder, then git's own note of the worktree
// (.git/worktrees/<name>). A stand-in for git cuts the removal of ticket 1's worktree short, then
// waits to be killed with the worker. It cuts it at the first git call that removes the folder or
// prunes git's notes after the folder moved aside. In one case the folder is gone and git's note is
// left, in the other one tracked file is gone and the rest is left. The resume makes ticket 1's
// worktree again from its branch, replays its turns from the journal, and the result holds ticket
// 1's result, not null. The branch keeps ticket 1's commit alone: a half-removed folder is never
// committed as the ticket's work.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, it } from "node:test";
import { logFile } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { fakeWorld, type FakeLine, type FakeRule } from "../helpers/fake-world.js";
import { killWorker } from "../helpers/worker.js";

const RULES: FakeRule[] = [
  { match: "^Implement ticket 1:", run: "printf 'value = 1\\n' > store.txt && git commit -qam 'Ticket 1'", answer: "Implemented." },
  { match: "^Write the tests", answer: "Tested." },
];

const ticket = (model: string) => `export const meta = { name: 'ticket', description: 'One ticket', inputs: { n: 'The ticket number' } }
const impl = session({ label: 'implementer', model: '${model}' })
await impl.send(\`Implement ticket \${args.n}: set the value in store.txt to \${args.n}, and commit it.\`)
return { n: args.n, said: await impl.send(\`Write the tests for ticket \${args.n}.\`, { label: 'tests' }) }`;

const EPIC = `export const meta = { name: 'epic', description: 'One ticket in a worktree' }
return await parallel([() => workflow('ticket', { n: '1' }, { place: 'worktree', label: 'ticket 1' })])`;

const turns = (lines: FakeLine[]) => lines.filter((line) => line.prompt !== undefined);

/** How far the removal got at the kill: the whole folder gone, or only its store.txt. */
type Cut = "folder" | "file";

/**
 * A git on PATH that runs the real one, except once: at a `worktree remove` of a nested run's
 * worktree, or at a `worktree prune` while that worktree's folder sits aside as
 * `<folder>.closing-<pid>`, it does what `cut` says to the folder, writes `marker`, and waits to be
 * killed.
 */
function tornGit(dir: string, worktrees: string, marker: string, cut: Cut): string {
  const bin = join(dir, "torn-git");
  mkdirSync(bin, { recursive: true });
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const shim = join(bin, "git");
  const action = cut === "folder" ? 'rm -rf "$target"' : 'rm -f "$target/store.txt"';
  writeFileSync(
    shim,
    `#!/bin/sh
if [ ! -e '${marker}' ]; then
  target=
  if [ "$1" = worktree ] && [ "$2" = remove ]; then
    case "$4" in *-nested1) target="$4" ;; esac
  fi
  if [ "$1" = worktree ] && [ "$2" = prune ]; then
    for aside in '${worktrees}'/*-nested1.closing-*; do [ -d "$aside" ] && target="$aside"; done
  fi
  if [ -n "$target" ]; then
    ${action}
    : > '${marker}'
    exec sleep 600
  fi
fi
exec '${real}' "$@"
`,
  );
  chmodSync(shim, 0o755);
  return bin;
}

const CASES: Array<[Cut, string]> = [
  ["folder", "the folder was gone and git's note of it was left"],
  ["file", "one tracked file was gone and the rest of the folder was left"],
];

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  for (const [cut, what] of CASES) {
    describe(`an epic whose ticket's worktree was half removed at a kill, on the fake ${program}`, () => {
      it(`when ${what}, the resume makes the worktree again from its branch, the ticket's result comes back, and its branch keeps only its commit`, async (t) => {
        const world = fakeWorld(t, { rules: RULES });
        world.write("store.txt", "value = 0\n");
        world.git("add", "store.txt");
        world.git("commit", "-qm", "Add the store");
        world.workflow("ticket", ticket(model));
        world.workflow("epic", EPIC);

        const marker = join(world.dir, "torn");
        const bin = tornGit(world.dir, world.paths.worktrees, marker, cut);
        const started = await world.sousWith({ env: { PATH: `${bin}:${process.env.PATH ?? ""}` } }, "run", "epic", "--json");
        assert.equal(started.code, 0, `${started.stdout}\n${started.stderr}`);
        const runId = (JSON.parse(started.stdout) as { runId: string }).runId;
        for (let i = 0; i < 600 && !existsSync(marker); i++) await new Promise((r) => setTimeout(r, 50));
        assert.ok(existsSync(marker), `ticket 1's worktree never started to close:\n${JSON.stringify(readState(world.paths, runId), null, 2)}`);

        const tree = turns(world.log()).find((line) => line.prompt === "Write the tests for ticket 1.")?.cwd;
        assert.ok(tree, "ticket 1's tests turn ran");
        assert.match(world.git("worktree", "list", "--porcelain"), new RegExp(`${runId}-nested1`), "git still names the worktree");
        if (cut === "folder") {
          assert.equal(existsSync(tree), false, "the folder is gone");
          assert.match(world.git("worktree", "list", "--porcelain"), /prunable/, "git names a worktree whose folder is gone");
        }
        await killWorker(world, runId);
        const before = turns(world.log()).length;

        const resumed = await world.sous("resume", runId, "--wait", "--json");
        assert.equal(resumed.code, 0, `${resumed.stdout}\n${resumed.stderr}`);
        assert.equal(readState(world.paths, runId)?.status, "completed");
        // A null shows why the ticket's branch failed, in the run's log.
        const failed = readFileSync(logFile(world.paths, runId), "utf8").split("\n").filter((line) => line.includes("failed"));
        assert.deepEqual((JSON.parse(resumed.stdout) as { result?: unknown }).result, [{ n: "1", said: "Tested." }], failed.join("\n"));
        assert.deepEqual(turns(world.log()).slice(before), [], "ticket 1's turns replay from the journal");

        const branch = `sous/${runId}-nested1`;
        assert.deepEqual(world.git("log", "--format=%s", `main..${branch}`).split("\n"), ["Ticket 1"], "the branch keeps ticket 1's commit alone");
        assert.equal(world.git("show", `${branch}:store.txt`), "value = 1");
        assert.equal(existsSync(tree), false, "ticket 1's worktree is gone once its workflow returns");
        assert.deepEqual(readdirSync(world.paths.worktrees).filter((name) => name.includes("nested1")), [], "no folder of ticket 1's worktree is left");
        assert.doesNotMatch(world.git("worktree", "list", "--porcelain"), /prunable/, "git names no worktree whose folder is gone");
      });
    });
  }
}
