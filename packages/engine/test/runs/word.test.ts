import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { word } from "../../src/runs/refusal.js";

// sous gives commands for a person to copy, such as the one a trigger request shows on the page.
// A name in them can hold characters a reader cannot see, and pasted raw into a shell's line
// editor, Ctrl-U clears what came before it and a carriage return runs what came after it.

// A person pastes into bash or zsh, which read $'...' (bash since 2.0, so also macOS bash 3.2).
const shells = ["/bin/bash", "/bin/zsh"].filter((shell) => spawnSync(shell, ["-c", "true"]).status === 0);

/** What the shell reads the quoted word as. */
const read = (shell: string, quoted: string) => spawnSync(shell, ["-c", `printf %s ${quoted}`], { encoding: "utf8" }).stdout;

describe("a word in a command sous gives", () => {
  it("stays bare or in single quotes when it holds no hidden character", () => {
    assert.equal(word("fix.js"), "fix.js");
    assert.equal(word("my fix's.js"), "'my fix'\\''s.js'");
  });

  it("holds no raw hidden character, so a pasted command cannot edit or end its own line", () => {
    for (const name of ["fix\u0015touch PWNED\r.js", "a\nb", "‮evil", "zero​width", "line sep"]) {
      const quoted = word(name);
      assert.doesNotMatch(quoted, /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/u, `${JSON.stringify(quoted)} keeps one`);
      assert.match(quoted, /^\$'.*'$/);
    }
  });

  it("is read back by the shell as the name it quotes", { skip: shells.length === 0 }, () => {
    for (const shell of shells) {
      for (const name of ["fix\u0015touch PWNED\r.js", "it's a \\ name\n", "‮evil​", "plain name"]) {
        assert.equal(read(shell, word(name)), name, `${shell} reads ${JSON.stringify(word(name))}`);
      }
    }
  });
});
