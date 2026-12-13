// The sous connector for GitLab issues. docs/features/triggers/DESIGN.md section 6.5 describes it. It
// imports only @sous-run/connector, so it never learns sous's internals. main.ts is the program.

/** The connector's name, as its deliveries give it in `source`. */
export const name = "gitlab";

export { connector, DEFAULT_API, PAGES } from "./connector.js";
export { eventDelivery, labelDelivery, hookDeliveries, isBot, isoTime } from "./map.js";
export type { Context, GitLabEvent, GitLabIssue, GitLabLabelEvent, GitLabNote, GitLabUser } from "./map.js";
