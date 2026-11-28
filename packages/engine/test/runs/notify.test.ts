// notify() hands osascript one AppleScript line with the title and the message as quoted strings.
// A fake osascript on PATH keeps the line it gets, so the test reads what would run. macOS only,
// as notify itself.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { notify } from "../../src/runs/notify.js";

/** The AppleScript line notify passes to osascript for a title and a message. */
async function scriptFor(title: string, message: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "sous-notify-"));
  const out = join(dir, "script.txt");
  writeFileSync(join(dir, "osascript"), `#!/bin/sh\nprintf '%s' "$2" > "${out}.part" && mv "${out}.part" "${out}"\n`);
  chmodSync(join(dir, "osascript"), 0o755);
  const path = process.env.PATH;
  const quiet = process.env.SOUS_NOTIFY;
  process.env.PATH = `${dir}:${path}`;
  delete process.env.SOUS_NOTIFY;
  try {
    notify(title, message);
  } finally {
    process.env.PATH = path;
    if (quiet !== undefined) process.env.SOUS_NOTIFY = quiet;
  }
  for (let waited = 0; !existsSync(out); waited += 20) {
    assert.ok(waited < 5000, "osascript ran");
    await new Promise((done) => setTimeout(done, 20));
  }
  return readFileSync(out, "utf8");
}

const STRING = String.raw`"((?:[^"\\]|\\.)*)"`;

it("cuts a long message before it escapes it, so the line stays two whole strings", { skip: process.platform !== "darwin" }, async () => {
  // The 240th character is a quote. Escaped first and cut after, it left a lone backslash that
  // ended the message string late and ran the title as AppleScript.
  const message = `${"a".repeat(239)}"tail`;
  const script = await scriptFor("fix did not start", message);
  const match = new RegExp(`^display notification ${STRING} with title ${STRING}$`).exec(script);
  assert.ok(match, `two whole strings: ${script}`);
  assert.equal(match[1], `${"a".repeat(239)}\\"`);
  assert.equal(match[2], "fix did not start");
});

it("removes hidden characters before the cut, so none reorders or hides the words", { skip: process.platform !== "darwin" }, async () => {
  // A mark that turns the text around, a zero-width space and an escape, then a long tail. The
  // hidden characters do not count toward the 240 shown.
  const message = `ok‮​\u001b[8m${"b".repeat(300)}`;
  const script = await scriptFor("fix⁦ held", message);
  const match = new RegExp(`^display notification ${STRING} with title ${STRING}$`).exec(script);
  assert.ok(match, `two whole strings: ${script}`);
  assert.equal(match[1], `ok[8m${"b".repeat(240 - 5)}`);
  assert.equal(match[2], "fix held");
});

it("turns a line or paragraph separator into a space, so an agent's answer cannot break the banner into lines", { skip: process.platform !== "darwin" }, async () => {
  const script = await scriptFor("sous: an agent decided", "Claude Code answered no\u2028\u2028\u2029 to Deploy? in run r-1.");
  const match = new RegExp(`^display notification ${STRING} with title ${STRING}$`).exec(script);
  assert.ok(match, `two whole strings: ${script}`);
  assert.equal(match[1], "Claude Code answered no    to Deploy? in run r-1.");
});
