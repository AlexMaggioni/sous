// The entry of @sous-run/engine. It exports what a caller outside the package needs: the server,
// which the CLI starts with `sous serve`. Until the CLI exists the dev command, dist/dev.js, runs
// the engine and starts the server.

export { serve } from "./server.js";
export type { ServeOptions, Served, ServerFile } from "./server.js";
export { homePaths, VERSION } from "./home.js";
export type { HomePaths } from "./home.js";
