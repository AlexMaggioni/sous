// The sous connector for Jira issues. docs/features/triggers/DESIGN.md section 6.5 describes it. It
// imports only @sous-run/connector, so it never learns sous's internals.

/** The connector's name, as its deliveries give it in `source`. */
export const name = "jira";

export { jira, PAGE_SIZE, PAGE_CAP, MARGIN_MS } from "./connector.js";
export { issueDeliveries, webhookDeliveries, textOf, jiraTime } from "./map.js";
export type { Context } from "./map.js";
