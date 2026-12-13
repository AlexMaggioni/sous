// defineConnector, design section 6.3. A connector written with it is one file that calls it. This
// file reads the program's arguments, stdin and environment, and writes its answer. answer.ts does
// the rest, as a pure function.

import { type ConnectorDefinition } from "./answer.js";

/**
 * Runs the connector program: reads the verb from process.argv[2] and the request from stdin,
 * answers with answerCall, writes the answer as one line of JSON on stdout, and exits with its
 * code. While the verb's function runs, console.log writes to stderr, so stdout holds the answer
 * alone.
 */
export function defineConnector(definition: ConnectorDefinition): void {
  void definition;
  throw new Error("The connector helper is not built yet.");
}
