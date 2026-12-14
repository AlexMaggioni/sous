// The sous connector for GitHub issues. docs/features/triggers/DESIGN.md section 6.5 describes it. It
// imports only @sous-run/connector, so it never learns sous's internals. main.ts is the program sous
// runs; this entry gives the definition and the functions that map GitHub's payloads.

export { name, MARK, eventDelivery, hookDeliveries } from "./map.js";
export type { IssueEvent, Unnamed } from "./map.js";
export { connector } from "./connector.js";
export { GITHUB_API } from "./settings.js";
