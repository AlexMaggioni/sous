// A poll that asks for its events with a POST, as a GraphQL service such as Linear takes them.
// Its request has a body, so its recordings must give that body, design 6.4 check 7.

import { defineConnector } from "../tracker.mjs";

defineConnector({
  name: "graphql",
  version: "1.0.0",
  async poll({ settings }) {
    const answer = await fetch(`${settings.api}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "{ events { id } }" }),
    });
    const { events } = await answer.json();
    const deliveries = events.map(({ id }) => ({ id: String(id), source: "graphql", kind: "opened", at: "2026-12-13T10:00:00Z", raw: null }));
    return { deliveries, cursor: String(events.at(-1)?.id ?? 0) };
  },
});
