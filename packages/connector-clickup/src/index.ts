// The sous connector for ClickUp tasks. docs/features/triggers/DESIGN.md section 6.5 describes it. It
// imports only @sous-run/connector, so it never learns sous's internals.

/** The connector's name, as its deliveries give it in `source`. */
export const name = "clickup";

export { clickup, DEFAULT_API, MAX_COMMENT_READS, MAX_PAGES, PAGE_SIZE } from "./connector.js";
export { deliveriesOfWebhook, deliveryOfTask } from "./map.js";
