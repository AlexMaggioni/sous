// A connector that declares its secrets per verb, and whose receive reads the address's query. The
// per-verb test runs it as `node per-verb.mjs <verb>`.

import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "per-verb",
  version: "1.0.0",
  secrets: { poll: ["FIXTURE_TOKEN"], receive: ["FIXTURE_HOOK_SECRET"], report: ["FIXTURE_TOKEN", "FIXTURE_REPORT_TOKEN"] },
  poll({ secrets }) {
    const at = "2026-12-13T10:00:00Z";
    return { deliveries: [{ id: "1", source: "per-verb", kind: "opened", at, fields: { secrets: Object.keys(secrets).join(",") }, raw: null }], cursor: "1" };
  },
  receive({ query, secrets }) {
    if (query.secret !== secrets.FIXTURE_HOOK_SECRET) return { accept: false, why: "The address's secret does not match." };
    return { accept: true, deliveries: [{ id: query.id, source: "per-verb", kind: "opened", at: "2026-12-13T10:00:00Z", raw: { query } }] };
  },
  report() {},
});
