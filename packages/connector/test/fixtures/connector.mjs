// A small connector written with the helper, as an author writes one. The program test runs it as
// `node connector.mjs <verb>`. It takes the package by its name, so it runs the built package.

import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "fixture",
  version: "1.0.0",
  secrets: ["FIXTURE_TOKEN"],
  async poll({ settings, cursor, secrets }) {
    console.log("polling", settings.prefix);
    const next = Number(cursor ?? 0) + 1;
    return {
      deliveries: [
        {
          id: `${settings.prefix}-${next}`,
          source: "fixture",
          kind: "opened",
          at: "2026-12-13T10:00:00Z",
          fields: { token: secrets.FIXTURE_TOKEN },
          raw: { next },
        },
      ],
      cursor: String(next),
    };
  },
});
