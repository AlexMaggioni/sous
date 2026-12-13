// A connector whose receive checks the proof the way settings.proof names: an HMAC SHA-1 of the
// body in x-sig with no prefix, the secret itself in x-token, or the secret itself in the token
// query parameter. The kit fills each from the case's prove.

import { createHmac } from "node:crypto";
import { defineConnector } from "../tracker.mjs";

const proven = {
  sha1: ({ headers, body, secret }) => headers["x-sig"] === createHmac("sha1", secret).update(body).digest("hex"),
  header: ({ headers, secret }) => headers["x-token"] === secret,
  query: ({ query, secret }) => query.token === secret,
};

defineConnector({
  name: "prove",
  version: "1.0.0",
  secrets: { receive: ["PROVE_SECRET"] },
  async receive({ settings, headers, query, body, secrets }) {
    if (!proven[settings.proof]({ headers, query, body, secret: secrets.PROVE_SECRET })) return { accept: false, why: "The proof does not match." };
    const event = JSON.parse(body.toString("utf8"));
    return { accept: true, deliveries: [{ id: event.id, source: "prove", kind: "updated", at: "2026-12-13T12:00:00Z", raw: event }] };
  },
});
