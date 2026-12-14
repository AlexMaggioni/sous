// defineConnector, design section 6.3. A connector written with it is one file that calls it. This
// file reads the program's arguments, stdin and environment, and writes its answer. answer.ts does
// the rest, as a pure function.

import { Console } from "node:console";
import { answerCall, sentenceOf, type ConnectorDefinition } from "./answer.js";

/**
 * Runs the connector program: reads the verb from process.argv[2] and the request from stdin,
 * answers with answerCall, writes the answer as one line of JSON on stdout, and exits with its
 * code. Every method of console writes to stderr from the call on, so stdout holds the answer
 * alone. The program writes one answer at most, and always one:
 *
 * - A verb whose promise never settles, so node runs out of work, answers
 *   `{ "error": "The connector's <verb> ended without an answer." }` and exits with 1.
 * - An error thrown later, from a timer or a rejection nobody handles, answers its sentence and
 *   exits with 1. Once the answer is written, such an error writes its message and stack to
 *   stderr instead, and the program exits with the code of the answer it wrote.
 */
export function defineConnector(definition: ConnectorDefinition): void {
  Object.assign(console, new Console({ stdout: process.stderr, stderr: process.stderr }));
  const verb = process.argv[2] ?? "";
  let written = false;
  const write = (line: string, code: number) => {
    if (written) return;
    written = true;
    // The exit waits for stdout to take the answer. A function that left a timer or a socket open
    // then holds the program no longer.
    process.stdout.write(`${line}\n`, () => process.exit(code));
  };
  const fail = (sentence: string) => write(JSON.stringify({ error: sentence }), 1);
  const thrown = (error: unknown) => {
    if (!written) return fail(sentenceOf(error));
    const trace = error instanceof Error && error.stack ? error.stack : sentenceOf(error);
    process.stderr.write(`The connector's ${verb} failed after its answer was written: ${trace}\n`);
  };
  process.once("beforeExit", () => fail(`The connector's ${verb} ended without an answer.`));
  process.on("uncaughtException", thrown);
  process.on("unhandledRejection", thrown);
  void answerLine(definition).then(({ line, code }) => write(line, code));
}

/** The answer of the call as one line of JSON, and the exit code. */
async function answerLine(definition: ConnectorDefinition): Promise<{ line: string; code: number }> {
  try {
    // describe reads no request, so a person can run it in a terminal with nothing on stdin.
    const stdin = process.argv[2] === "describe" ? "{}" : await readStdin();
    const output = await answerCall(definition, { argv: process.argv, stdin, env: process.env });
    return { line: JSON.stringify(output.answer), code: output.code };
  } catch (error) {
    // Reading stdin failed, or the answer does not turn into JSON, such as a raw with a loop.
    return { line: JSON.stringify({ error: `The connector could not answer: ${sentenceOf(error)}` }), code: 1 };
  }
}

/** The whole of stdin, as text. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
