// Checking a value against a step's schema, and a step's images before it runs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Type } from "typebox";
import { isWorkflowError, WorkflowErrorCode } from "../src/errors.js";
import { checkImages, fitSchema } from "../src/steps/answer.js";

const SCHEMA = Type.Object({ city: Type.String(), hot: Type.Boolean() });

describe("a schema answer", () => {
  it("fitSchema converts toward the schema, then checks", () => {
    assert.deepEqual(fitSchema({ city: "NYC", hot: "true" }, SCHEMA), { ok: true, value: { city: "NYC", hot: true } });
    // A wrong shape gives no value. It never makes a value up.
    assert.equal(fitSchema({ city: "NYC" }, SCHEMA).ok, false);
    assert.equal(fitSchema("not an object", SCHEMA).ok, false);
  });
});

describe("a step's images", () => {
  const refused = (images: unknown, label: string | undefined, pattern: RegExp) =>
    assert.throws(
      () => checkImages(images as never, label),
      (error: unknown) => {
        assert.ok(isWorkflowError(error));
        assert.equal(error.code, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR);
        assert.equal(error.recoverable, false);
        assert.equal(error.agentLabel, label);
        assert.match(error.message, pattern);
        return true;
      },
    );

  it("refuses a missing data string and names the bad index", () => {
    refused([{ data: "", mimeType: "image/png" }], "image-agent", /images\[0\]\.data/);
  });

  it("refuses a missing mimeType string and names the bad index", () => {
    refused([{ data: "ZmFrZQ==", mimeType: "image/png" }, { data: "ZmFrZQ==", mimeType: " " }], undefined, /images\[1\]\.mimeType/);
  });

  it("refuses a blank uri and names the bad index", () => {
    refused([{ data: "ZmFrZQ==", mimeType: "image/png" }, { data: "ZmFrZQ==", mimeType: "image/png", uri: "" }], "image-agent", /images\[1\]\.uri/);
  });

  it("passes good images on as mimeType and data", () => {
    assert.deepEqual(checkImages([{ data: "ZmFrZQ==", mimeType: "image/png", uri: "file:///a.png" }]), [{ mimeType: "image/png", data: "ZmFrZQ==" }]);
    assert.deepEqual(checkImages(undefined), []);
  });
});
