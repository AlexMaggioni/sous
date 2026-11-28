// The run's MCP endpoint: one HTTP server on 127.0.0.1 that serves each session's tools on a path
// and a token of its own. The worker opens it, and the steps module reaches it only through
// StepEndpoint in calls.ts.

import type { Server } from "node:http";

/** The run's endpoint, open until close(). */
export interface Endpoint {
  /** The server, listening on 127.0.0.1 on a port the system picked. */
  readonly server: Server;
}
