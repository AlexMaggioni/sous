// The endpoint the worker hands to the steps module before it opens. A session asked for before it
// opens or after it closes throws, so no step gets the address of a server that is not there.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRef, SessionTools } from "../../src/protocol/calls.js";
import { laterEndpoint, openEndpoint } from "../../src/protocol/endpoint.js";

const REF: SessionRef = { scope: "run-1", key: "agent", label: "writer" };
const TOOLS: SessionTools = { tools: [], reach: [], onCall: () => ({ accepted: true, text: "Recorded." }) };

describe("laterEndpoint", () => {
  it("throws on a session asked for before it opens", () => {
    assert.throws(() => laterEndpoint(openEndpoint).session(REF, TOOLS), /not open yet/);
  });

  it("gives sessions while open, and throws on a session asked for after it closes", async () => {
    const endpoint = laterEndpoint(openEndpoint);
    await endpoint.open();
    const session = endpoint.session(REF, TOOLS);
    assert.match(session.url, /^http:\/\/127\.0\.0\.1:/);
    await endpoint.close();
    assert.throws(() => endpoint.session(REF, TOOLS), /closed/);
  });
});
