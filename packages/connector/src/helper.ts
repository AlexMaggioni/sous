// defineConnector, design section 6.3. A connector written with it is one file that calls it. This
// file reads the program's arguments, stdin and environment, and writes its answer. answer.ts does
// the rest, as a pure function.

import { answerCall, type ConnectorDefinition } from "./answer.js";

/**
 * Runs the connector program: reads the verb from process.argv[2] and the request from stdin,
 * answers with answerCall, writes the answer as one line of JSON on stdout, and exits with its
 * code. console.log writes to stderr from the call on, so stdout holds the answer alone.
 */
export function defineConnector(definition: ConnectorDefinition): void {
  console.log = console.error;
  void run(definition);
}

async function run(definition: ConnectorDefinition): Promise<void> {
  // describe reads no request, so a person can run it in a terminal with nothing on stdin.
  let line: string;
  let code: number;
  try {
    const stdin = process.argv[2] === "describe" ? "{}" : await readStdin();
    const output = await answerCall(definition, { argv: process.argv, stdin, env: process.env });
    line = JSON.stringify(output.answer);
    code = output.code;
  } catch (error) {
    // Reading stdin failed, or the answer does not turn into JSON, such as a raw with a loop.
    line = JSON.stringify({ error: `The connector could not answer: ${error instanceof Error ? error.message : String(error)}` });
    code = 1;
  }
  // The exit waits for stdout to take the answer. A function that left a timer or a socket open
  // then holds the program no longer.
  process.stdout.write(`${line}\n`, () => process.exit(code));
}

/** The whole of stdin, as text. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
