// The refusal of arguments that do not fit a tool's input schema ends with a whole sentence that
// names the argument, even when the text comes from the schema validator: "The argument "to" must
// not have fewer than 1 items.", never "to must not have fewer than 1 items.".

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { refusalOf } from "../../src/protocol/check.js";
import { WORDS } from "../../src/protocol/words.js";

/** The sentence the refusal adds after the code's refusal text. */
function misfitOf(tool: string, args: object): string {
  const refusal = refusalOf(["report", "say"], tool, args);
  assert.equal(refusal?.code, "bad_arguments");
  return (refusal?.text ?? "").slice(WORDS.refusals.bad_arguments.length).trim();
}

describe("the sentence that names a misfit argument", () => {
  it("starts with the argument, in quotes, when the validator's text names the field", () => {
    assert.match(misfitOf("say", { to: [], text: "hi" }), /^The argument "to" must not have fewer than 1 items\.$/);
  });

  it("starts with the argument, in quotes, when it names the values the field takes", () => {
    assert.equal(misfitOf("report", { status: "finished" }), 'The argument "status" must be "done", "working" or "question".');
  });
});
