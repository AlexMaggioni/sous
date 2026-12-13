// The sous connector for GitHub issues. docs/features/triggers/DESIGN.md section 6.5 describes it. It
// imports only @sous-run/connector, so it never learns sous's internals.

/** The connector's name, as its deliveries give it in `source`. */
export const name = "github";

export { connector } from "./connector.js";
