// The entry of @sous-run/engine. It exports what a caller outside the package needs: the server,
// which the CLI starts with `sous serve`.

export { serve } from "./server.js";
export type { ServeOptions, Served, ServerFile } from "./server.js";
export { homePaths, VERSION } from "./home.js";
export type { HomePaths } from "./home.js";
