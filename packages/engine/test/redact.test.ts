// The redaction of the text the catalog sends: a workflow's source, an agent's instructions and a
// skill's body. These are the old engine's cases from a3294b40^:test/contracts/redact.test.ts,
// ported to redactKnownCredentials, as sous 0.2.0's packages/cli/test/redact.test.ts has them. It hides only the credentials of
// a known shape, so an opaque token with no such shape stays, as other people's text does.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { redactKnownCredentials } from "../src/redact.js";

const OPAQUE = "abcdefghijklmnopqrstuvwxyz0123456789ABCD"; // 40 chars, letters + digits

describe("redactKnownCredentials", () => {
  it("hides a secret assigned to any name that holds a secret word, and leaves other names alone", () => {
    assert.equal(redactKnownCredentials("x.api_key = v1 and -my-token:abc"), "x.api_key=[REDACTED] and -my-token:[REDACTED]");
    assert.equal(redactKnownCredentials("see -https://user:pw@host.example/path"), "see -https://[REDACTED]@host.example/path");
    assert.equal(redactKnownCredentials("version=2 retries: 3"), "version=2 retries: 3");
  });

  it("hides a secret in a URL's query, which the name before the URL's colon would swallow", () => {
    const text = "see https://api.example.test/items?token=s3cr3t0123&page=2 and http://h.test/?a=1&access_token=s3cr3t0123#top";
    const shown = "see https://api.example.test/items?token=[REDACTED]&page=2 and http://h.test/?a=1&access_token=[REDACTED]#top";
    assert.equal(redactKnownCredentials(text), shown);
    assert.equal(redactKnownCredentials("https://h.test/search?q=token&page=2"), "https://h.test/search?q=token&page=2");
  });

  it("redacts every credential form of a known shape", () => {
    const cases: Array<{ input: string; forbidden: string; expected?: string }> = [
      {
        input: "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----",
        forbidden: "MIIEow",
        expected: "[REDACTED]",
      },
      { input: "Authorization: Bearer abc.def-ghi", forbidden: "abc.def-ghi" },
      {
        input: "curl https://user:pw@host.example/path",
        forbidden: "user:pw",
        expected: "curl https://[REDACTED]@host.example/path",
      },
      {
        input: "jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
        forbidden: "eyJhbGci",
      },
      { input: "api_key=supersecretvalue", forbidden: "supersecretvalue", expected: "api_key=[REDACTED]" },
      { input: "token: 'quoted-secret'", forbidden: "quoted-secret", expected: "token:[REDACTED]" },
      { input: "gh token ghp_abcdefghijklmnop123456", forbidden: "ghp_", expected: "gh token [REDACTED]" },
    ];
    for (const { input, forbidden, expected } of cases) {
      const value = redactKnownCredentials(input);
      assert.ok(!value.includes(forbidden), `${input} -> ${value}`);
      assert.ok(value.includes("[REDACTED]"), value);
      if (expected !== undefined) assert.equal(value, expected);
    }
  });

  it("keeps an opaque token, a version, a file name, a domain and a commit hash, which have no known shape", () => {
    for (const input of [`opaque ${OPAQUE} tail`, "v1.2.3 in src/redact.ts on api.example.test at 3f9a2c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39"]) {
      assert.equal(redactKnownCredentials(input), input);
    }
  });

  it("passes plain text through untouched", () => {
    for (const input of ["", "hello world", "the quick brown fox 123", "see the docs for details"]) {
      assert.equal(redactKnownCredentials(input), input);
    }
  });
});

describe("a private key whose END line is gone", () => {
  it("is hidden to the end of the text", () => {
    const text = "config: -----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nAAAAB";
    assert.equal(redactKnownCredentials(text), "config: [REDACTED]");
  });

  it("leaves the text after a whole key alone", () => {
    assert.equal(redactKnownCredentials("a -----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY----- b"), "a [REDACTED] b");
  });
});
